import { createPrivateKey } from 'node:crypto'

/**
 * Configuration du transfert des retours (bug, idée) vers un dépôt GitHub
 * privé, par une GitHub App. Module pur : aucun effet de bord à l'import.
 *
 * Les quatre variables absentes ⇒ transfert désactivé (défaut : une instance
 * tierce n'envoie rien à personne). Partiellement renseignées ou invalides ⇒
 * erreur au démarrage, qui nomme les variables sans jamais citer leur valeur.
 */
export class FeedbackForwardingConfigError extends Error {}

export interface FeedbackForwardingConfig {
  owner: string
  repo: string
  appId: string
  /** Clé privée PEM de l'App, propre à cette instance. */
  privateKey: string
  /** Libellé opaque de l'instance, porté par le titre et un label de l'issue. */
  instanceLabel: string
}

const VARIABLES = [
  'FEEDBACK_GITHUB_REPO',
  'FEEDBACK_GITHUB_APP_ID',
  'FEEDBACK_GITHUB_PRIVATE_KEY_BASE64',
  'FEEDBACK_INSTANCE_LABEL',
] as const

const REPO = /^([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100})$/
const APP_ID = /^\d{1,12}$/
const LABEL = /^[a-z0-9][a-z0-9-]{0,49}$/

/** Lit et valide la configuration ; `null` ⇒ transfert désactivé. */
export function readFeedbackForwardingEnv(env: NodeJS.ProcessEnv = process.env): FeedbackForwardingConfig | null {
  const values = Object.fromEntries(VARIABLES.map((name) => [name, env[name]?.trim() || undefined])) as Record<
    (typeof VARIABLES)[number],
    string | undefined
  >
  const missing = VARIABLES.filter((name) => !values[name])
  if (missing.length === VARIABLES.length) return null
  if (missing.length > 0) {
    throw new FeedbackForwardingConfigError(
      `Transfert des retours vers GitHub partiellement configuré — variables manquantes : ${missing.join(', ')}`,
    )
  }

  const repoMatch = REPO.exec(values.FEEDBACK_GITHUB_REPO!)
  if (!repoMatch) {
    throw new FeedbackForwardingConfigError('FEEDBACK_GITHUB_REPO invalide : forme attendue « propriétaire/dépôt »')
  }
  if (!APP_ID.test(values.FEEDBACK_GITHUB_APP_ID!)) {
    throw new FeedbackForwardingConfigError("FEEDBACK_GITHUB_APP_ID invalide : identifiant numérique de l'App attendu")
  }
  if (!LABEL.test(values.FEEDBACK_INSTANCE_LABEL!)) {
    throw new FeedbackForwardingConfigError(
      'FEEDBACK_INSTANCE_LABEL invalide : minuscules, chiffres et tirets, 50 caractères au plus',
    )
  }
  const privateKey = Buffer.from(values.FEEDBACK_GITHUB_PRIVATE_KEY_BASE64!, 'base64').toString('utf8')
  try {
    if (!privateKey.includes('PRIVATE KEY')) throw new Error('pem')
    // Le JWT de l'App est signé en RS256 : une clé EC ou ed25519 échouerait à chaque envoi.
    if (createPrivateKey(privateKey).asymmetricKeyType !== 'rsa') throw new Error('rsa')
  } catch {
    throw new FeedbackForwardingConfigError(
      'FEEDBACK_GITHUB_PRIVATE_KEY_BASE64 invalide : clé privée RSA PEM de la GitHub App, encodée en base64 sur une ligne',
    )
  }

  return {
    owner: repoMatch[1],
    repo: repoMatch[2],
    appId: values.FEEDBACK_GITHUB_APP_ID!,
    privateKey,
    instanceLabel: values.FEEDBACK_INSTANCE_LABEL!,
  }
}
