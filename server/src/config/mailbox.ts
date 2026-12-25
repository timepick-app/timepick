/** Boîte aux lettres de l'équipe TimePick. */
const MAILBOX = 'https://retours.timepick.app'

/**
 * Adresse de la boîte aux lettres, ou `null` : rien n'est transmis. Fixe en
 * production ; ailleurs, seulement `MAILBOX_URL` (boîte simulée), pour qu'une
 * base de développement ou un test n'écrive jamais chez l'équipe TimePick.
 */
export function getMailboxUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  if (env.NODE_ENV === 'production') return MAILBOX
  return env.MAILBOX_URL?.trim().replace(/\/+$/, '') || null
}
