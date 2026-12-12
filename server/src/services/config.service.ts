import { query } from '../db'

/**
 * Type pour la configuration de polling
 */
export interface PollingConfig {
  interval: number
}

/**
 * Configuration par défaut du polling (30 secondes)
 */
const DEFAULT_POLLING_INTERVAL = 30000

/**
 * Type pour la configuration des magic links et des sessions (exposé via l'API)
 */
export interface MagicLinkConfig {
  adminTTL: number    // secondes
  userTTL: number     // secondes
  sessionTTL: number  // secondes - session ADMINISTRATEUR après connexion
  memberSessionTTL: number // secondes - session MEMBRE, glissante (AD-9)
}

/**
 * Valeurs par défaut
 */
const DEFAULT_ADMIN_TTL = 24 * 60 * 60            // 86400 secondes = 24 heures
const DEFAULT_USER_TTL = 7 * 24 * 60 * 60         // 604800 secondes = 7 jours
const DEFAULT_SESSION_TTL = 2 * 60 * 60           // 7200 secondes = 2 heures
// Pas de valeur initiale en base : clé absente = cette valeur (écrite au premier enregistrement).
const DEFAULT_MEMBER_SESSION_TTL = 30 * 24 * 60 * 60 // 2592000 secondes = 30 jours

/**
 * Service de gestion de la configuration application
 * Gère les configurations stockées dans la table app_config
 */
export const configService = {
  /**
   * Récupérer la fréquence de polling configurée
   * @returns La configuration de polling avec l'intervalle en millisecondes
   */
  async getPollingInterval(): Promise<PollingConfig> {
    const result = await query(
      `SELECT value FROM app_config WHERE key = 'polling_interval'`
    )

    // Si pas de config, utiliser la valeur par défaut
    if (result.rows.length === 0) {
      return { interval: DEFAULT_POLLING_INTERVAL }
    }

    // Convertir la valeur TEXT en number
    const interval = parseInt(result.rows[0].value, 10)

    // Si la valeur est invalide, retourner la valeur par défaut
    if (isNaN(interval)) {
      return { interval: DEFAULT_POLLING_INTERVAL }
    }

    return { interval }
  },

  /**
   * Mettre à jour la fréquence de polling
   * @param interval - Nouvel intervalle en millisecondes
   * @returns La configuration mise à jour
   * @note La validation des limites (10s-120s) est faite par le validator Zod dans le controller
   */
  async updatePollingInterval(interval: number): Promise<PollingConfig> {
    // Upsert : insérer ou mettre à jour la valeur
    await query(
      `INSERT INTO app_config (key, value) VALUES ('polling_interval', $1)
       ON CONFLICT (key) DO UPDATE SET value = $1, updated_at = NOW()`,
      [interval.toString()]
    )

    return { interval }
  },

  /**
   * Récupérer la configuration des magic links et des sessions
   */
  async getMagicLinkConfig(): Promise<MagicLinkConfig> {
    const result = await query(
      `SELECT key, value FROM app_config WHERE key IN ('magic_link_admin_ttl', 'magic_link_user_ttl', 'session_ttl', 'member_session_ttl')`
    )

    const config: MagicLinkConfig = {
      adminTTL: DEFAULT_ADMIN_TTL,
      userTTL: DEFAULT_USER_TTL,
      sessionTTL: DEFAULT_SESSION_TTL,
      memberSessionTTL: DEFAULT_MEMBER_SESSION_TTL,
    }

    for (const row of result.rows) {
      const value = parseInt(row.value, 10)
      if (!isNaN(value)) {
        switch (row.key) {
          case 'magic_link_admin_ttl':
            config.adminTTL = value
            break
          case 'magic_link_user_ttl':
            config.userTTL = value
            break
          case 'session_ttl':
            config.sessionTTL = value
            break
          case 'member_session_ttl':
            config.memberSessionTTL = value
            break
        }
      }
    }

    return config
  },

  /**
   * Durée de session selon le rôle (AD-9) : `session_ttl` pour un administrateur,
   * `member_session_ttl` pour un membre. Seule source de la durée d'un jeton de
   * session (connexion par lien, renouvellement, connexion de secours).
   */
  async getSessionTTLFor(role: string): Promise<number> {
    const isAdmin = role === 'admin'
    const result = await query(
      `SELECT value FROM app_config WHERE key = $1`,
      [isAdmin ? 'session_ttl' : 'member_session_ttl']
    )
    const ttl = parseInt(result.rows[0]?.value ?? '', 10)
    if (isNaN(ttl)) return isAdmin ? DEFAULT_SESSION_TTL : DEFAULT_MEMBER_SESSION_TTL
    return ttl
  },

  /**
   * Mettre à jour la configuration des magic links et des sessions
   * @note La validation des limites est faite par le validator Zod dans le controller
   */
  async updateMagicLinkConfig(config: MagicLinkConfig): Promise<MagicLinkConfig> {
    const { adminTTL, userTTL, sessionTTL, memberSessionTTL } = config
    await query(
      `INSERT INTO app_config (key, value) VALUES
        ('magic_link_admin_ttl', $1),
        ('magic_link_user_ttl', $2),
        ('session_ttl', $3),
        ('member_session_ttl', $4)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [adminTTL.toString(), userTTL.toString(), sessionTTL.toString(), memberSessionTTL.toString()]
    )

    return { adminTTL, userTTL, sessionTTL, memberSessionTTL }
  }
}
