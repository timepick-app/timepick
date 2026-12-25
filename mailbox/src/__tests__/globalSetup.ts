import { Client } from 'pg'

const TEST_DB_NAME = 'timepick_mailbox_test'

/** Recrée la base de test et transmet son URL aux tests. Toute autre base est refusée : elle serait détruite. */
export default async function globalSetup(): Promise<void> {
  const url = new URL(
    process.env.MAILBOX_TEST_DATABASE_URL || `postgresql://postgres:postgres@localhost:5432/${TEST_DB_NAME}`,
  )
  if (url.pathname !== `/${TEST_DB_NAME}`) throw new Error(`MAILBOX_TEST_DATABASE_URL doit viser la base ${TEST_DB_NAME}`)
  process.env.MAILBOX_TEST_DATABASE_URL = url.toString()

  const maintenance = new URL(url)
  maintenance.pathname = '/postgres'
  const client = new Client({ connectionString: maintenance.toString() })
  await client.connect()
  try {
    await client.query(`DROP DATABASE IF EXISTS ${TEST_DB_NAME} WITH (FORCE)`)
    await client.query(`CREATE DATABASE ${TEST_DB_NAME}`)
  } finally {
    await client.end()
  }
}
