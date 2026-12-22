import { FEEDBACK_FORWARDED_TYPES, type FeedbackType } from '@timepick/shared'
import { query } from '../db'
import { readFeedbackForwardingEnv, type FeedbackForwardingConfig } from '../config/feedbackForwarding'
import { createGitHubAppClient, type GitHubAppClient } from './github-app.client'

/**
 * Transfert des retours (bug, idée) vers le dépôt GitHub privé de l'équipe
 * technique. Hors du chemin de la requête : l'enregistrement et l'accusé de
 * réception ne dépendent jamais de GitHub.
 *
 * Sans doublon ni concurrence : seul le processus qui gagne la réclamation
 * atomique appelle GitHub (requête, balayage, « Réessayer », et deux
 * conteneurs pendant un déploiement progressif). Une tentative qui a pu créer
 * l'issue sans en enregistrer le numéro est rattrapée par le marqueur.
 */

/** Plafond de créations d'issue par heure glissante et par instance (GitHub : 500). */
const HOURLY_CAP = 30
/** Tentatives automatiques ; au-delà, seul « Réessayer » relance. */
const AUTO_ATTEMPTS_MAX = 5
/** Délai avant la première reprise, puis entre deux balayages. */
const SWEEP_FIRST_DELAY_MS = 30_000
const SWEEP_INTERVAL_MS = 5 * 60_000
/** Retours traités par balayage, au plus. */
const SWEEP_BATCH = HOURLY_CAP
/** Longueur gardée de l'erreur (contrainte de la colonne). */
const FORWARD_ERROR_MAX = 500

interface Forwarding {
  config: FeedbackForwardingConfig
  client: GitHubAppClient
}

let memo: { key: string; value: Forwarding | null } | undefined

/**
 * Transfert configuré pour ce processus, ou `null`. Mémorisé tant que les
 * variables ne changent pas (le jeton d'installation vit dans le client).
 * Lève une `FeedbackForwardingConfigError` sur une configuration partielle.
 */
export function getFeedbackForwarding(): Forwarding | null {
  const key = [
    process.env.FEEDBACK_GITHUB_REPO,
    process.env.FEEDBACK_GITHUB_APP_ID,
    process.env.FEEDBACK_GITHUB_PRIVATE_KEY_BASE64,
    process.env.FEEDBACK_INSTANCE_LABEL,
  ].join('\n')
  if (memo?.key !== key) {
    const config = readFeedbackForwardingEnv()
    memo = { key, value: config && { config, client: createGitHubAppClient(config) } }
  }
  return memo.value
}

/** Le retour d'un tel type part-il vers l'équipe technique, dans la configuration actuelle ? */
export function isForwardedType(type: FeedbackType): boolean {
  return getFeedbackForwarding() !== null && FEEDBACK_FORWARDED_TYPES.includes(type)
}

/** Clôture de bloc de code plus longue que toute suite de backticks du texte : rien n'en sort. */
function fenced(text: string, info = ''): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length))
  const fence = '`'.repeat(Math.max(3, longest + 1))
  return `${fence}${info}\n${text}\n${fence}`
}

const markerOf = (id: string) => `<!-- timepick-feedback:${id} -->`

interface ClaimedRow {
  id: string
  type: FeedbackType
  message: string
  context: Record<string, unknown>
  created_at: Date
  forward_attempts: number
}

/**
 * Issue d'un retour : titre neutre (jamais les mots du message), marqueur en
 * première ligne, message et contexte en blocs de code (ni mention, ni
 * référence, ni HTML interprétés). Aucune donnée d'identité : ni nom, ni
 * e-mail, ni identifiant d'utilisateur, ni adresse de l'instance.
 */
export function buildIssue(row: ClaimedRow, instanceLabel: string): { title: string; body: string; labels: string[] } {
  // Tout ce qui vient du navigateur (version comprise) reste dans les blocs de code.
  const body = [
    markerOf(row.id),
    `**Type** : ${row.type} · **Instance** : ${instanceLabel} · **Signalement** : \`${row.id}\``,
    `**Reçu le** : ${row.created_at.toISOString()}`,
    '',
    '### Message',
    '',
    fenced(row.message, 'text'),
    '',
    '### Contexte',
    '',
    fenced(JSON.stringify(row.context, null, 2), 'json'),
  ].join('\n')
  return {
    title: `[${row.type}] Signalement ${instanceLabel} ${row.id.slice(0, 8)}`,
    body,
    labels: ['feedback', row.type, 'triage', instanceLabel],
  }
}

type ForwardOutcome = 'sent' | 'failed' | 'busy' | 'capped'

/**
 * Réclame puis transmet un retour. Un échec de GitHub ne lève pas : il est
 * écrit en base (`failed`, `forward_error`) et journalisé ; seule une base
 * injoignable fait lever. `busy` : un autre processus
 * le transmet, ou il n'est plus à transmettre ; `capped` : plafond horaire.
 */
export async function forwardFeedback(id: string): Promise<ForwardOutcome> {
  const forwarding = getFeedbackForwarding()
  if (!forwarding) return 'busy'

  const claimed = await query<ClaimedRow>(
    `UPDATE feedback
        SET forward_status = 'sending', forward_claimed_at = now(),
            forward_attempts = forward_attempts + 1, forward_error = NULL
      WHERE id = $1
        AND (forward_status IN ('pending', 'failed')
             OR (forward_status = 'sending' AND forward_claimed_at < now() - interval '10 minutes'))
        AND (SELECT count(*) FROM feedback WHERE forward_claimed_at > now() - interval '1 hour') < $2
      RETURNING id, type, message, context, created_at, forward_attempts`,
    [id, HOURLY_CAP],
  )
  if (claimed.rows.length === 0) return (await hourlyCapReached()) ? 'capped' : 'busy'
  const row = claimed.rows[0]

  try {
    // Une tentative précédente a pu créer l'issue sans en enregistrer le numéro.
    const existing =
      row.forward_attempts > 1
        ? await forwarding.client.findIssueByMarker(markerOf(row.id), new Date(row.created_at.getTime() - 60_000))
        : null
    const issueNumber = existing ?? (await forwarding.client.createIssue(buildIssue(row, forwarding.config.instanceLabel)))
    const done = await query(
      `UPDATE feedback SET forward_status = 'sent', github_issue_number = $2
        WHERE id = $1 AND forward_status = 'sending'`,
      [row.id, issueNumber],
    )
    // Réclamation reprise entre-temps par un autre processus : il retrouvera l'issue par son marqueur.
    return done.rowCount === 0 ? 'busy' : 'sent'
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error('[FeedbackForward] Transmission échouée :', { feedbackId: row.id, attempt: row.forward_attempts, error: message })
    await query(
      `UPDATE feedback SET forward_status = 'failed', forward_error = left($2, $3)
        WHERE id = $1 AND forward_status = 'sending'`,
      [row.id, message, FORWARD_ERROR_MAX],
    )
    return 'failed'
  }
}

async function hourlyCapReached(): Promise<boolean> {
  const result = await query<{ count: number }>(
    `SELECT count(*)::int AS count FROM feedback WHERE forward_claimed_at > now() - interval '1 hour'`,
  )
  return result.rows[0].count >= HOURLY_CAP
}

/**
 * Lance la transmission sans l'attendre. `forwardFeedback` écrit lui-même ses
 * échecs ; ce filet couvre une base injoignable, car sous Node 22 un rejet non
 * géré termine le processus.
 */
export function forwardFeedbackInBackground(id: string): void {
  forwardFeedback(id).catch((error: unknown) => {
    console.error('[FeedbackForward] Transmission interrompue :', {
      feedbackId: id,
      error: error instanceof Error ? error.message : String(error),
    })
  })
}

/**
 * Un balayage : retours en attente, échecs dont le délai croissant est écoulé
 * (1, 5, 25, 125 minutes) dans la limite des tentatives automatiques, envois
 * interrompus depuis plus de 10 minutes. Séquentiel ; s'arrête au plafond horaire.
 */
export async function sweepFeedbackForwards(): Promise<void> {
  const due = await query<{ id: string }>(
    `SELECT id FROM feedback
      WHERE forward_status = 'pending'
         OR (forward_status = 'failed' AND forward_attempts < $1
             AND forward_claimed_at < now() - interval '1 minute' * power(5, forward_attempts - 1))
         OR (forward_status = 'sending' AND forward_attempts < $1
             AND forward_claimed_at < now() - interval '10 minutes')
      ORDER BY created_at
      LIMIT $2`,
    [AUTO_ATTEMPTS_MAX, SWEEP_BATCH],
  )
  for (const { id } of due.rows) {
    if ((await forwardFeedback(id)) === 'capped') return
  }
}

/**
 * Balayage périodique, démarré après `app.listen` quand le transfert est
 * configuré : 30 s après le démarrage, puis toutes les 5 minutes. Minuteries
 * `unref` (elles ne retiennent pas le processus) ; jamais deux balayages en
 * même temps dans un processus.
 */
export function startFeedbackForwardSweep(): void {
  if (!getFeedbackForwarding()) return
  let running = false
  const sweep = () => {
    if (running) return
    running = true
    sweepFeedbackForwards()
      .catch((error: unknown) => {
        console.error('[FeedbackForward] Balayage interrompu :', error instanceof Error ? error.message : error)
      })
      .finally(() => {
        running = false
      })
  }
  setTimeout(() => {
    sweep()
    setInterval(sweep, SWEEP_INTERVAL_MS).unref()
  }, SWEEP_FIRST_DELAY_MS).unref()
}
