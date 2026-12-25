import type { EncryptionKeySource } from '@/services/encryption-key.service'

export type SetupStepItem = 'key' | 'organization' | 'smtp' | 'admin' | 'sharing'

/**
 * Étapes de l'installation, dans l'ordre. `key` n'existe que si le serveur a
 * généré la clé ; `sharing` se répond après le clic du lien d'activation.
 */
export function setupSteps(keySource: EncryptionKeySource | undefined): SetupStepItem[] {
  const steps: SetupStepItem[] = ['organization', 'smtp', 'admin', 'sharing']
  return keySource === 'file' ? ['key', ...steps] : steps
}
