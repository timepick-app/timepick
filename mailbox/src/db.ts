import { Pool, type PoolClient } from 'pg'

export function createPool(connectionString: string): Pool {
  const pool = new Pool({ connectionString, max: 10, connectionTimeoutMillis: 5000 })
  // Sans écouteur, une connexion inactive coupée par PostgreSQL arrêterait le processus.
  pool.on('error', (error) => {
    console.error('[db] Connexion inactive perdue :', error.message)
  })
  return pool
}

export async function withTransaction<T>(pool: Pool, run: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect()
  let broken: Error | undefined
  try {
    await client.query('BEGIN')
    const result = await run(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK').catch((rollbackError: Error) => {
      broken = rollbackError
    })
    throw error
  } finally {
    client.release(broken)
  }
}

/** Clés des verrous consultatifs PostgreSQL de ce service. */
export const LOCKS = { migrations: 1, registrations: 2, quotas: 3, errorQuotas: 4 } as const
