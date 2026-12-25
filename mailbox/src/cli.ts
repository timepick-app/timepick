import type { Pool } from 'pg'
import { generatePassword } from './auth'
import { readConfig } from './config'
import { createPool } from './db'
import { parseDsn } from './glitchtip'

const USAGE = `Commandes :
  list                          installations, état, nombre de retours et d'erreurs
  rename <étiquette> <nom>      change l'étiquette
  block <étiquette>             refuse les dépôts (l'effacement reste possible)
  unblock <étiquette>
  errors-project <étiquette> <adresse|default>
                                projet GlitchTip de l'installation, ou projet commun
  registrations open|close      ouvre ou arrête les nouvelles inscriptions
  password                      nouveau mot de passe de la page de lecture, et son hachage`

const LABEL = /^[a-z0-9][a-z0-9-]{0,49}$/

/** Refus à afficher tel quel. */
export class CliError extends Error {}

async function list(pool: Pool): Promise<string> {
  const settings = await pool.query<{ registrations_open: boolean }>('SELECT registrations_open FROM settings')
  const { rows } = await pool.query<{
    label: string
    blocked: boolean
    created: string
    delivered: number
    last: string | null
    errors: number
    own_project: boolean
  }>(
    `SELECT i.label, i.blocked_at IS NOT NULL AS blocked, to_char(i.created_at, 'YYYY-MM-DD') AS created,
            count(d.delivered_at)::int AS delivered, to_char(max(d.delivered_at), 'YYYY-MM-DD') AS last,
            (SELECT COALESCE(sum(e.count), 0)::int FROM error_counts e
              WHERE e.installation_id = i.id AND e.hour > now() - interval '24 hours') AS errors,
            i.glitchtip_dsn IS NOT NULL AS own_project
       FROM installations i LEFT JOIN deliveries d ON d.installation_id = i.id
      GROUP BY i.id ORDER BY i.created_at`,
  )
  return [
    `Inscriptions ${settings.rows[0].registrations_open ? 'ouvertes' : 'arrêtées'}, ${rows.length} installation(s)`,
    ...rows.map(
      (row) =>
        `${row.label}  ${row.blocked ? 'bloquée' : 'active'}  inscrite le ${row.created}  ` +
        `${row.delivered} retour(s)${row.last ? `, dernier le ${row.last}` : ''}  ` +
        `${row.errors} erreur(s) sur 24 h${row.own_project ? ', projet propre' : ''}`,
    ),
  ].join('\n')
}

async function setBlocked(pool: Pool, label: string, blocked: boolean): Promise<string> {
  const { rowCount } = await pool.query(
    `UPDATE installations SET blocked_at = ${blocked ? 'COALESCE(blocked_at, now())' : 'NULL'} WHERE label = $1`,
    [label],
  )
  if (rowCount === 0) throw new CliError(`Installation inconnue : ${label}`)
  return `${label} : ${blocked ? 'bloquée' : 'débloquée'}`
}

async function setErrorsProject(pool: Pool, label: string, target: string): Promise<string> {
  const dsn = target === 'default' ? null : target
  if (dsn && !parseDsn(dsn)) throw new CliError('Adresse invalide : forme attendue « https://<clé>@<hôte>/<projet> »')
  const { rowCount } = await pool.query('UPDATE installations SET glitchtip_dsn = $2 WHERE label = $1', [label, dsn])
  if (rowCount === 0) throw new CliError(`Installation inconnue : ${label}`)
  return `${label} : erreurs dans ${dsn ? 'son propre projet' : 'le projet commun'}`
}

async function rename(pool: Pool, from: string, to: string): Promise<string> {
  if (!LABEL.test(to)) throw new CliError('Nom invalide : minuscules, chiffres et tirets, 50 caractères au plus')
  const { rowCount } = await pool
    .query('UPDATE installations SET label = $2 WHERE label = $1', [from, to])
    .catch((error: { code?: string }) => {
      if (error.code === '23505') throw new CliError(`Nom déjà pris : ${to}`)
      throw error
    })
  if (rowCount === 0) throw new CliError(`Installation inconnue : ${from}`)
  return `${from} → ${to}`
}

export async function runCli(args: string[], pool: Pool): Promise<string> {
  const [command, first, second] = args
  if (command === 'list' && args.length === 1) return list(pool)
  if (command === 'rename' && args.length === 3) return rename(pool, first, second)
  if ((command === 'block' || command === 'unblock') && args.length === 2) return setBlocked(pool, first, command === 'block')
  if (command === 'errors-project' && args.length === 3) return setErrorsProject(pool, first, second)
  if (command === 'registrations' && args.length === 2 && (first === 'open' || first === 'close')) {
    await pool.query('UPDATE settings SET registrations_open = $1', [first === 'open'])
    return `Inscriptions ${first === 'open' ? 'ouvertes' : 'arrêtées'}`
  }
  throw new CliError(USAGE)
}

async function main(): Promise<void> {
  // Avant la lecture des réglages : sert à en écrire un.
  if (process.argv[2] === 'password') {
    const { password, hash } = await generatePassword()
    console.log(`Mot de passe : ${password}\nADMIN_PASSWORD_HASH=${hash}`)
    return
  }
  const config = readConfig()
  const pool = createPool(config.databaseUrl)
  try {
    console.log(await runCli(process.argv.slice(2), pool))
  } finally {
    await pool.end()
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
