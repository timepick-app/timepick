import { createHash, randomBytes } from 'node:crypto'
import type { Pool } from 'pg'
import { LOCKS, withTransaction } from './db'
import { HttpError, rateLimited } from './errors'

/** Inscriptions acceptées sur 24 h, toutes adresses confondues. */
const DAILY_REGISTRATIONS_CAP = 50

export interface Installation {
  id: string
  label: string
  blocked: boolean
  /** Projet GlitchTip propre à l'installation ; `null` : projet commun. */
  glitchtipDsn: string | null
}

const hashToken = (token: string) => createHash('sha256').update(token).digest()

/** Inscrit une installation. Le laissez-passer n'est communiqué qu'ici : seul son hachage est gardé. */
export async function register(pool: Pool): Promise<{ label: string; token: string }> {
  return withTransaction(pool, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock($1)', [LOCKS.registrations])
    const { rows } = await client.query<{ open: boolean; count: number; wait: string | null }>(
      `SELECT (SELECT registrations_open FROM settings) AS open,
              count(*)::int AS count,
              extract(epoch FROM min(created_at) + interval '24 hours' - now()) AS wait
         FROM installations WHERE created_at > now() - interval '24 hours'`,
    )
    if (!rows[0].open) throw new HttpError(403, 'REGISTRATION_CLOSED', 'Les inscriptions sont arrêtées')
    if (rows[0].count >= DAILY_REGISTRATIONS_CAP) {
      throw rateLimited("Trop d'inscriptions aujourd'hui", Number(rows[0].wait))
    }
    const token = randomBytes(32).toString('base64url')
    for (;;) {
      const inserted = await client.query<{ label: string }>(
        `INSERT INTO installations (label, token_hash) VALUES ($1, $2)
         ON CONFLICT (label) DO NOTHING RETURNING label`,
        [`inst-${randomBytes(3).toString('hex')}`, hashToken(token)],
      )
      if (inserted.rows.length > 0) return { label: inserted.rows[0].label, token }
    }
  })
}

export async function findByToken(pool: Pool, token: string): Promise<Installation | null> {
  const { rows } = await pool.query<Installation>(
    `SELECT id, label, blocked_at IS NOT NULL AS blocked, glitchtip_dsn AS "glitchtipDsn"
       FROM installations WHERE token_hash = $1`,
    [hashToken(token)],
  )
  return rows[0] ?? null
}
