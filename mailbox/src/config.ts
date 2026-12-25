import { isPasswordHash } from './auth'
import { parseDsn } from './glitchtip'

/** Réglage manquant ou invalide : nomme la variable, sans jamais citer sa valeur. */
export class ConfigError extends Error {}

export interface MailConfig {
  smtpUrl: string
  from: string
  to: string
}

export interface Config {
  databaseUrl: string
  port: number
  /** Adresse publique du service, sans barre finale : lien des alertes. */
  publicUrl: string
  /** Hachage du mot de passe de la page de lecture. */
  passwordHash: string
  mail: MailConfig
  /** Projet GlitchTip commun ; `null` : les erreurs sont refusées, les retours continuent. */
  glitchtipDsn: string | null
}

const REQUIRED = ['DATABASE_URL', 'PUBLIC_URL', 'ADMIN_PASSWORD_HASH', 'SMTP_URL', 'ALERT_FROM', 'ALERT_TO'] as const

const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+$/

export function readConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const missing = REQUIRED.filter((name) => !env[name]?.trim())
  if (missing.length > 0) throw new ConfigError(`Variables manquantes : ${missing.join(', ')}`)
  const value = (name: (typeof REQUIRED)[number]) => env[name]!.trim()

  // Le cookie de session exige HTTPS, sauf sur `localhost`.
  if (!/^(https:\/\/[^/?#\s]+|http:\/\/localhost(:\d+)?)$/.test(value('PUBLIC_URL'))) {
    throw new ConfigError('PUBLIC_URL invalide : forme attendue « https://<hôte> »')
  }
  if (!isPasswordHash(value('ADMIN_PASSWORD_HASH'))) {
    throw new ConfigError('ADMIN_PASSWORD_HASH invalide : valeur donnée par la commande « password » attendue')
  }
  if (!/^smtps?:\/\/\S+$/.test(value('SMTP_URL')) || !URL.canParse(value('SMTP_URL'))) {
    throw new ConfigError('SMTP_URL invalide : forme attendue « smtps://<utilisateur>:<mot de passe>@<hôte>:<port> »')
  }
  for (const name of ['ALERT_FROM', 'ALERT_TO'] as const) {
    if (!EMAIL.test(value(name))) throw new ConfigError(`${name} invalide : une adresse e-mail attendue`)
  }

  const port = Number(env.PORT?.trim() || 3000)
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new ConfigError('PORT invalide')

  const glitchtipDsn = env.GLITCHTIP_DSN?.trim() || null
  if (glitchtipDsn && !parseDsn(glitchtipDsn)) {
    throw new ConfigError('GLITCHTIP_DSN invalide : forme attendue « https://<clé>@<hôte>/<projet> »')
  }

  return {
    databaseUrl: value('DATABASE_URL'),
    port,
    publicUrl: value('PUBLIC_URL'),
    passwordHash: value('ADMIN_PASSWORD_HASH'),
    mail: { smtpUrl: value('SMTP_URL'), from: value('ALERT_FROM'), to: value('ALERT_TO') },
    glitchtipDsn,
  }
}
