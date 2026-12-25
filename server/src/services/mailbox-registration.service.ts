import { randomUUID } from 'node:crypto'
import { SHARING_PURPOSES, type SharingPurpose } from '@timepick/shared'
import type { PoolClient } from '../db/pool'
import { ADVISORY_LOCKS } from '../db/advisory-locks'
import { query, withTransaction } from '../db'
import { getMailboxUrl } from '../config/mailbox'
import { readSentryEnv } from '../config/sentry'
import { decrypt, encrypt } from './encryption.service'
import { backoffMinutes, putFeedback, registerInstallation } from './mailbox.client'

/**
 * Inscription de l'instance auprès de la boîte aux lettres. Une inscription
 * n'est jamais écrasée : un laissez-passer devenu illisible (clé de
 * chiffrement changée) ressert si la clé revient, et chaque copie s'efface
 * avec le laissez-passer sous lequel elle a été créée.
 */

/** Dernière réponse à un choix ; aucune réponse ⇒ pas d'accord. */
const lastAnswer = (purpose: SharingPurpose) => `COALESCE(
  (SELECT granted FROM sharing_consents WHERE purpose = '${purpose}' ORDER BY id DESC LIMIT 1), false)`

/** Accord en vigueur pour un choix. Le suivi propre à l'exploitant prime sur l'accord donné aux erreurs. */
export const consentTo = (purpose: SharingPurpose) =>
  purpose === 'errors' && readSentryEnv().dsn ? 'false' : lastAnswer(purpose)

/** Un seul des choix suffit pour s'inscrire. */
const anyConsent = () => `(${SHARING_PURPOSES.map(consentTo).join(' OR ')})`

export interface Registration {
  id: string
  label: string
  token: string
  blocked: boolean
  /** Secondes d'attente demandées par la boîte avant le prochain envoi ; 0 : aucune. */
  pausedFor: number
}

interface RegistrationRow {
  id: string
  label: string
  token_encrypted: string
  last_refusal: string | null
  unreadable_since: Date | null
  paused_for: string | null
}

function readToken(encrypted: string): string | null {
  try {
    return decrypt(encrypted)
  } catch {
    return null
  }
}

/**
 * Inscriptions reconnues par la boîte et lisibles avec la clé actuelle, la plus
 * récente d'abord : c'est elle qui sert aux envois, les autres aux effacements.
 */
export async function readRegistrations(client: PoolClient): Promise<Registration[]> {
  const { rows } = await client.query<RegistrationRow>(
    `SELECT id, label, token_encrypted, last_refusal, unreadable_since,
            GREATEST(0, ceil(extract(epoch FROM sends_paused_until - now()))) AS paused_for
       FROM mailbox_registrations
      WHERE label IS NOT NULL AND last_refusal IS DISTINCT FROM 'UNKNOWN_TOKEN'
      ORDER BY id DESC`,
  )
  return rows.flatMap((row) => {
    const token = readToken(row.token_encrypted)
    return token === null
      ? []
      : [{ id: row.id, label: row.label, token, blocked: row.last_refusal === 'INSTALLATION_BLOCKED', pausedFor: Number(row.paused_for ?? 0) }]
  })
}

/** Note depuis quand un laissez-passer est illisible, et l'oublie quand la clé revient. */
async function trackReadability(client: PoolClient): Promise<void> {
  const { rows } = await client.query<RegistrationRow>(
    `SELECT id, token_encrypted, unreadable_since FROM mailbox_registrations WHERE label IS NOT NULL`,
  )
  for (const row of rows) {
    const readable = readToken(row.token_encrypted) !== null
    if (readable !== (row.unreadable_since === null)) {
      await client.query('UPDATE mailbox_registrations SET unreadable_since = $2 WHERE id = $1', [
        row.id,
        readable ? null : new Date(),
      ])
    }
  }
}

/** Sans ce contrôle, chaque essai créerait chez la boîte une inscription impossible à enregistrer. */
function encryptionWorks(): boolean {
  try {
    return decrypt(encrypt('timepick')) === 'timepick'
  } catch {
    return false
  }
}

/** Réserve l'essai d'inscription, ou `null` : pas d'accord, déjà inscrite, ou pas encore l'heure. */
async function claimRegistration(): Promise<{ id: string; attempts: number } | null> {
  return withTransaction(async (client) => {
    await client.query('SELECT pg_advisory_xact_lock($1)', [ADVISORY_LOCKS.MAILBOX_REGISTRATION])
    await trackReadability(client)
    if ((await readRegistrations(client)).length > 0) return null
    // Au plus une nouvelle inscription par 24 h, et 24 h d'attente devant un laissez-passer
    // illisible : une clé mal saisie le temps d'un déploiement ne doit rien coûter.
    const { rows } = await client.query<{ allowed: boolean }>(
      `SELECT ${anyConsent()} AND NOT EXISTS (
         SELECT 1 FROM mailbox_registrations
          WHERE label IS NOT NULL
            AND (registered_at > now() - interval '24 hours'
                 OR (last_refusal IS DISTINCT FROM 'UNKNOWN_TOKEN' AND unreadable_since > now() - interval '24 hours'))
       ) AS allowed`,
    )
    if (!rows[0].allowed) return null
    await client.query('INSERT INTO mailbox_registrations DEFAULT VALUES ON CONFLICT DO NOTHING')
    const claimed = await client.query<{ id: string; attempts: number }>(
      `UPDATE mailbox_registrations SET claimed_at = now()
        WHERE label IS NULL AND next_attempt_at <= now()
          AND (claimed_at IS NULL OR claimed_at < now() - interval '10 minutes')
        RETURNING id, attempts`,
    )
    return claimed.rows[0] ?? null
  })
}

/** Inscrit l'instance si l'accord est donné et qu'elle ne l'est pas. Faux : boîte injoignable. */
export async function ensureRegistration(): Promise<boolean> {
  if (!getMailboxUrl()) return true
  if (!encryptionWorks()) {
    console.error('[Mailbox] Inscription impossible : clé de chiffrement (ENCRYPTION_KEY) absente ou invalide')
    return true
  }
  const claim = await claimRegistration()
  if (!claim) return true

  const result = await registerInstallation()
  if (result.ok) {
    const { label, token } = result.data
    await withTransaction(async (client) => {
      // Même verrou que la réservation : sans lui, un passage simultané qui n'a pas encore vu
      // cette inscription ne trouverait plus de ligne en attente et en ouvrirait une seconde.
      await client.query('SELECT pg_advisory_xact_lock($1)', [ADVISORY_LOCKS.MAILBOX_REGISTRATION])
      await client.query(
        `UPDATE mailbox_registrations
            SET label = $2, token_encrypted = $3, registered_at = now(), last_refusal = NULL, claimed_at = NULL, attempts = 0
          WHERE id = $1 AND label IS NULL`,
        [claim.id, label, encrypt(token)],
      )
    })
    console.log('[Mailbox] Instance inscrite :', label)
    return true
  }

  console.error('[Mailbox] Inscription refusée :', result.detail)
  const closed = result.code === 'REGISTRATION_CLOSED'
  const limited = result.code === 'RATE_LIMITED'
  const attempts = closed || limited ? claim.attempts : claim.attempts + 1
  const waitSeconds = closed ? 24 * 3600 : limited ? result.retryAfter : backoffMinutes(attempts) * 60
  await query(
    `UPDATE mailbox_registrations
        SET claimed_at = NULL, attempts = $2, next_attempt_at = now() + $3 * interval '1 second',
            last_refusal = $4
      WHERE id = $1 AND label IS NULL`,
    [claim.id, attempts, waitSeconds, closed ? result.code : null],
  )
  return result.code !== 'UNREACHABLE'
}

/** Laissez-passer inconnu (inscription écartée) ou installation bloquée (vérifiée une fois par jour). */
export async function recordRefusal(id: string, refusal: 'UNKNOWN_TOKEN' | 'INSTALLATION_BLOCKED'): Promise<void> {
  console.error('[Mailbox] Transmission arrêtée :', refusal)
  await query(
    `UPDATE mailbox_registrations SET last_refusal = $2, next_attempt_at = now() + interval '24 hours' WHERE id = $1`,
    [id, refusal],
  )
}

/** La boîte demande d'attendre avant tout autre envoi. */
export async function pauseSends(id: string, seconds: number): Promise<void> {
  await query(`UPDATE mailbox_registrations SET sends_paused_until = now() + $2 * interval '1 second' WHERE id = $1`, [
    id,
    seconds,
  ])
}

/**
 * Installation bloquée : ni retour ni erreur ne part plus, donc rien ne
 * révélerait le déblocage. Une fois par jour, un dépôt sans contenu
 * sonde la boîte, qui le refuse sans rien créer. Faux : boîte injoignable.
 */
export async function probeBlockedRegistration(): Promise<boolean> {
  const [current] = await withTransaction(readRegistrations)
  if (!current?.blocked) return true
  const claimed = await query(
    `UPDATE mailbox_registrations SET next_attempt_at = now() + interval '24 hours'
      WHERE id = $1 AND next_attempt_at <= now() AND ${anyConsent()}`,
    [current.id],
  )
  if (claimed.rowCount === 0) return true

  const result = await putFeedback(current.token, randomUUID())
  if (result.ok || result.code === 'INSTALLATION_BLOCKED') return true
  if (result.code === 'INVALID_PAYLOAD') {
    await query('UPDATE mailbox_registrations SET last_refusal = NULL WHERE id = $1', [current.id])
    console.log('[Mailbox] Installation débloquée')
    return true
  }
  if (result.code === 'UNKNOWN_TOKEN') {
    await recordRefusal(current.id, 'UNKNOWN_TOKEN')
    return true
  }
  // Pas de réponse utile : vérification refaite dans l'heure plutôt que le lendemain.
  await query(`UPDATE mailbox_registrations SET next_attempt_at = now() + interval '1 hour' WHERE id = $1`, [current.id])
  return result.code !== 'UNREACHABLE'
}
