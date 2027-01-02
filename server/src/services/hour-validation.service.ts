import type { PoolClient } from 'pg'
import type { HourValidationUpdateResult } from '@timepick/shared'
import { query, withTransaction } from '../db'
import { ADVISORY_LOCKS } from '../db/advisory-locks'
import type { HoursActor } from './hoursPolicy'

/**
 * Réglage « les heures déclarées attendent une validation » (Paramètres →
 * Heures). Activé par défaut : seule la valeur `false` le désactive.
 *
 * Toute écriture d'heure prend le verrou partagé `HOUR_ENTRIES_VALIDATION`
 * avant tout autre verrou, puis lit le réglage ; son changement prend le verrou
 * exclusif. Une déclaration ne peut donc pas naître en attente derrière la
 * validation générale qui accompagne la désactivation.
 */

const VALIDATION_KEY = 'hour_entries_validation'

/** Premier verrou d'une écriture d'heure, avant celui du membre. */
export async function lockValidationSetting(client: PoolClient): Promise<void> {
  await client.query('SELECT pg_advisory_xact_lock_shared($1)', [ADVISORY_LOCKS.HOUR_ENTRIES_VALIDATION])
}

export async function isValidationEnabled(client?: PoolClient): Promise<boolean> {
  const sql = 'SELECT value FROM app_config WHERE key = $1'
  const { rows } = client
    ? await client.query<{ value: string }>(sql, [VALIDATION_KEY])
    : await query<{ value: string }>(sql, [VALIDATION_KEY])
  return rows[0]?.value !== 'false'
}

/**
 * Les heures écrites par `actor` attendent une validation : réglage activé et
 * auteur non administrateur (un administrateur valide d'office, pour lui-même
 * comme pour un membre).
 */
export async function needsValidation(actor: HoursActor, client?: PoolClient): Promise<boolean> {
  return actor.role !== 'admin' && (await isValidationEnabled(client))
}

/**
 * Change le réglage. Le désactiver valide toutes les heures en attente dans la
 * même transaction, sans refaire le contrôle de chevauchement (elles
 * resteraient sinon bloquées sans écran pour les traiter) ; les refusées le
 * restent. `validated` : nombre réellement validé, qui peut différer de celui
 * annoncé avant confirmation.
 */
export async function setValidationEnabled(enabled: boolean, adminId: string): Promise<HourValidationUpdateResult> {
  return withTransaction(async (client) => {
    await client.query('SELECT pg_advisory_xact_lock($1)', [ADVISORY_LOCKS.HOUR_ENTRIES_VALIDATION])
    await client.query(
      `INSERT INTO app_config (key, value) VALUES ($1, $2)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [VALIDATION_KEY, String(enabled)],
    )
    if (enabled) return { enabled, validated: 0 }
    const result = await client.query(
      `UPDATE hour_entries
          SET status = 'validated', reviewed_by = $1, reviewed_at = NOW(), rejection_reason = NULL
        WHERE status = 'pending'`,
      [adminId],
    )
    return { enabled, validated: result.rowCount ?? 0 }
  })
}
