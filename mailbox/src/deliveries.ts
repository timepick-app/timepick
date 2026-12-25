import type { Pool } from 'pg'
import { LOCKS, withTransaction } from './db'
import { HttpError, rateLimited } from './errors'
import type { Installation } from './installations'
import type { Payload } from './payload'

/**
 * Dépôt, lecture et effacement des retours. `messages` porte le contenu ;
 * `deliveries` n'en garde que le numéro, pour rendre la même réponse à un envoi
 * rejoué et refuser le renvoi d'un retour effacé.
 */

const INSTALLATION_HOURLY_CAP = 30
const GLOBAL_HOURLY_CAP = 200
/** Messages gardés à la fois : une installation ne remplit pas la boîte des autres. */
const INSTALLATION_STORED_CAP = 300
const GLOBAL_STORED_CAP = 3000

/** Durée de conservation annoncée aux membres. */
export const RETENTION = `interval '12 months'`

/** JSONB refuse le caractère nul et les demi-caractères, que laisse une coupe au milieu d'un émoji. */
const storable = (context: Payload['context']) =>
  JSON.stringify(context, (_key, value: unknown) =>
    typeof value === 'string' ? value.replaceAll('\0', '').toWellFormed() : value,
  )

/** Range un retour et renvoie son numéro ; rejoué, renvoie le même numéro, même une fois traité. */
export async function deliver(
  pool: Pool,
  installation: Installation,
  feedbackId: string,
  payload: Payload,
): Promise<number> {
  return withTransaction(pool, async (client) => {
    const key = [installation.id, feedbackId]
    // Un seul dépôt à la fois : deux envois simultanés ne dépassent pas un plafond et ne rangent qu'un message.
    await client.query('SELECT pg_advisory_xact_lock($1)', [LOCKS.quotas])
    const existing = await client.query<{ number: number | null; erased_at: Date | null }>(
      'SELECT number, erased_at FROM deliveries WHERE installation_id = $1 AND feedback_id = $2',
      key,
    )
    if (existing.rows[0]?.erased_at) throw new HttpError(410, 'ERASED', 'Ce retour a été effacé')
    if (existing.rows[0]) return existing.rows[0].number!

    const { rows } = await client.query<{
      own: number
      own_wait: string | null
      total: number
      total_wait: string | null
      own_stored: number
      stored: number
    }>(
      `SELECT count(*) FILTER (WHERE installation_id = $1)::int AS own,
              extract(epoch FROM min(created_at) FILTER (WHERE installation_id = $1) + interval '1 hour' - now()) AS own_wait,
              count(*)::int AS total,
              extract(epoch FROM min(created_at) + interval '1 hour' - now()) AS total_wait,
              (SELECT count(*)::int FROM messages WHERE installation_id = $1) AS own_stored,
              (SELECT count(*)::int FROM messages) AS stored
         FROM deliveries WHERE created_at > now() - interval '1 hour' AND number IS NOT NULL`,
      [installation.id],
    )
    const { own, own_wait, total, total_wait, own_stored, stored } = rows[0]
    if (own >= INSTALLATION_HOURLY_CAP) throw rateLimited('Trop de retours pour cette installation', Number(own_wait))
    if (total >= GLOBAL_HOURLY_CAP) throw rateLimited('Trop de retours en ce moment', Number(total_wait))
    if (own_stored >= INSTALLATION_STORED_CAP || stored >= GLOBAL_STORED_CAP) {
      throw rateLimited('Trop de retours en attente de lecture', 3600)
    }

    const inserted = await client.query<{ number: number }>(
      `INSERT INTO deliveries (installation_id, feedback_id, number, delivered_at)
       VALUES ($1, $2, nextval('delivery_number'), now()) RETURNING number`,
      key,
    )
    await client.query(
      `INSERT INTO messages (installation_id, feedback_id, type, message, received_at, context)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [...key, payload.type, payload.message, payload.receivedAt, storable(payload.context)],
    )
    return inserted.rows[0].number
  })
}

/** Efface la copie d'un retour, et refuse tout dépôt futur, même s'il est encore inconnu. */
export async function erase(pool: Pool, installation: Installation, feedbackId: string): Promise<void> {
  await withTransaction(pool, async (client) => {
    const key = [installation.id, feedbackId]
    await client.query('SELECT pg_advisory_xact_lock($1)', [LOCKS.quotas])
    await client.query(
      `INSERT INTO deliveries AS d (installation_id, feedback_id, erased_at) VALUES ($1, $2, now())
       ON CONFLICT (installation_id, feedback_id) DO UPDATE SET erased_at = COALESCE(d.erased_at, now())`,
      key,
    )
    await client.query('DELETE FROM messages WHERE installation_id = $1 AND feedback_id = $2', key)
  })
}

export interface StoredMessage {
  number: number
  label: string
  type: Payload['type']
  message: string
  received_at: Date
  context: Payload['context']
}

const STORED = `SELECT d.number, i.label, m.type, m.message, m.received_at, m.context
  FROM messages m JOIN deliveries d USING (installation_id, feedback_id) JOIN installations i ON i.id = m.installation_id`

export async function listMessages(pool: Pool, limit: number): Promise<{ total: number; messages: StoredMessage[] }> {
  const { rows } = await pool.query<StoredMessage & { total: number }>(
    `SELECT *, count(*) OVER ()::int AS total FROM (${STORED}) s ORDER BY number DESC LIMIT $1`,
    [limit],
  )
  return { total: rows[0]?.total ?? 0, messages: rows }
}

export async function findMessage(pool: Pool, number: number): Promise<StoredMessage | null> {
  const { rows } = await pool.query<StoredMessage>(`${STORED} WHERE d.number = $1`, [number])
  return rows[0] ?? null
}

/** Retour traité : son contenu est effacé, l'installation continue d'en voir le numéro. */
export async function discardMessage(pool: Pool, number: number): Promise<void> {
  await pool.query(
    `DELETE FROM messages m USING deliveries d
      WHERE d.installation_id = m.installation_id AND d.feedback_id = m.feedback_id AND d.number = $1`,
    [number],
  )
}

/** Fin de conservation : le message et la trace du dépôt. */
export async function purgeExpired(pool: Pool): Promise<void> {
  await pool.query(`DELETE FROM deliveries WHERE created_at < now() - ${RETENTION}`)
  await pool.query('DELETE FROM sessions WHERE expires_at < now()')
}
