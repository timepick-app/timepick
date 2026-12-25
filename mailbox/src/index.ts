import { createMailer } from './alerts'
import { createApp } from './app'
import { readConfig } from './config'
import { createPool } from './db'
import { startJobs } from './jobs'
import { migrate } from './migrate'

async function main(): Promise<void> {
  const config = readConfig()
  const pool = createPool(config.databaseUrl)
  await migrate(pool)
  const app = createApp({ pool, glitchtipDsn: config.glitchtipDsn, passwordHash: config.passwordHash })
  const stopJobs = startJobs(pool, createMailer(config.mail), config.publicUrl)
  const server = app.listen(config.port, (error) => {
    if (error) throw error
    console.log(`[mailbox] Port ${config.port}`)
  })
  // Premier processus du conteneur : sans écouteur, SIGTERM serait ignoré.
  process.once('SIGTERM', () => {
    // Un envoi en cours doit pouvoir marquer ses retours comme annoncés.
    const jobs = stopJobs()
    server.close(() => void jobs.then(() => pool.end()))
  })
}

main().catch((error: unknown) => {
  console.error('[mailbox] Démarrage refusé :', error instanceof Error ? error.message : error)
  process.exit(1)
})
