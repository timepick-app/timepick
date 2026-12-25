/**
 * Passage de l'assistant d'installation à l'administration : l'état de
 * navigation dit que la personne arrive du lien d'activation. Il survit au
 * rechargement et ne sert qu'à l'affichage, jamais à un droit.
 */
export const SETUP_HANDOFF_STATE = { fromSetup: true } as const

export function isSetupHandoff(state: unknown): boolean {
  return typeof state === 'object' && state !== null && 'fromSetup' in state && state.fromSetup === true
}

/** Lien d'activation du premier administrateur ? Lu sans vérifier la signature : le serveur vient de le faire. */
export function isBootstrapToken(token: string): boolean {
  try {
    const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    return JSON.parse(atob(payload)).bootstrap === true
  } catch {
    return false
  }
}
