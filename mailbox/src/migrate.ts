import fs from 'node:fs'
import path from 'node:path'
import type { Pool } from 'pg'
import { LOCKS, withTransaction } from './db'

const DIR = path.join(__dirname, 'migrations')

/**
 * Applique les migrations manquantes, toutes dans une transaction. Le verrou
 * fait attendre un second conteneur démarré pendant un déploiement.
 */
export async function migrate(pool: Pool): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock($1)', [LOCKS.migrations])
    await client.query(
      `CREATE TABLE IF NOT EXISTS schema_migrations (
         version TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
       )`,
    )
    const { rows } = await client.query<{ version: string }>('SELECT version FROM schema_migrations')
    const applied = new Set(rows.map((row) => row.version))
    for (const file of fs.readdirSync(DIR).filter((name) => name.endsWith('.sql')).sort()) {
      if (applied.has(file)) continue
      await client.query(fs.readFileSync(path.join(DIR, file), 'utf8'))
      await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [file])
      console.log(`[migrate] ${file}`)
    }
  })
}
