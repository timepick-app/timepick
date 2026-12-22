import jwt from 'jsonwebtoken'
import type { FeedbackForwardingConfig } from '../config/feedbackForwarding'

/**
 * Client minimal de l'API GitHub pour une GitHub App, sans Octokit (ESM
 * seulement, serveur compilé en CommonJS) : `fetch` natif, délai borné sur
 * chaque appel. Le jeton et la clé n'apparaissent jamais dans une erreur.
 */

const API = 'https://api.github.com'
const TIMEOUT_MS = 10_000
/** Jeton renouvelé avant son expiration (une heure chez GitHub). */
const TOKEN_REFRESH_MARGIN_MS = 5 * 60_000
/** Longueur gardée du corps d'une réponse en erreur, pour le journal et `forward_error`. */
const ERROR_BODY_MAX = 200
/** Pages de 100 issues lues au plus pour retrouver un marqueur. */
const MARKER_SEARCH_MAX_PAGES = 10

export class GitHubApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

/** Le dépôt de retours n'est pas privé : rien n'y est écrit. */
export class FeedbackRepoNotPrivateError extends Error {}

interface IssueSummary {
  number: number
  body: string | null
}

export interface GitHubAppClient {
  createIssue(issue: { title: string; body: string; labels: string[] }): Promise<number>
  /** Issue dont le corps COMMENCE par `marker`, mise à jour depuis `since` ; `null` sinon. */
  findIssueByMarker(marker: string, since: Date): Promise<number | null>
}

export function createGitHubAppClient(config: FeedbackForwardingConfig): GitHubAppClient {
  const repoPath = `/repos/${config.owner}/${config.repo}`
  let installationId: number | undefined
  let cached: { token: string; expiresAt: number } | undefined

  async function call<T>(method: string, path: string, auth: string, body?: unknown): Promise<T> {
    const response = await fetch(`${API}${path}`, {
      method,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${auth}`,
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'timepick-feedback',
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!response.ok) {
      const detail = (await response.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, ERROR_BODY_MAX)
      throw new GitHubApiError(response.status, `GitHub ${method} ${path.split('?')[0]} → ${response.status} ${detail}`.trim())
    }
    return (await response.json()) as T
  }

  /** JWT de l'App : `iat` reculé d'une minute (décalage d'horloge), validité 9 minutes (plafond GitHub : 10). */
  function appJwt(): string {
    const now = Math.floor(Date.now() / 1000)
    return jwt.sign({ iat: now - 60, exp: now + 9 * 60, iss: config.appId }, config.privateKey, { algorithm: 'RS256' })
  }

  /**
   * 401 (jeton ou clé révoqués) ou 404 (App réinstallée, installation
   * disparue) : jeton et installation oubliés, la tentative suivante les
   * redemande au lieu d'échouer jusqu'au redémarrage.
   */
  async function withFreshCredentials<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run()
    } catch (error) {
      if (error instanceof GitHubApiError && (error.status === 401 || error.status === 404)) {
        cached = undefined
        installationId = undefined
      }
      throw error
    }
  }

  /**
   * Jeton d'installation réduit au seul dépôt de retours et aux issues. À chaque
   * renouvellement, le dépôt est relu : s'il n'est plus privé, rien n'est écrit.
   */
  async function installationToken(): Promise<string> {
    if (cached && cached.expiresAt - TOKEN_REFRESH_MARGIN_MS > Date.now()) return cached.token
    cached = undefined
    if (installationId === undefined) {
      installationId = (await call<{ id: number }>('GET', `${repoPath}/installation`, appJwt())).id
    }
    const created = await call<{ token: string; expires_at: string }>(
      'POST',
      `/app/installations/${installationId}/access_tokens`,
      appJwt(),
      { repositories: [config.repo], permissions: { issues: 'write', metadata: 'read' } },
    )
    const repository = await call<{ private: boolean }>('GET', repoPath, created.token)
    if (repository.private !== true) {
      throw new FeedbackRepoNotPrivateError(
        `Le dépôt de retours ${config.owner}/${config.repo} n'est pas privé : transfert refusé`,
      )
    }
    cached = { token: created.token, expiresAt: Date.parse(created.expires_at) }
    return created.token
  }

  return {
    createIssue: (issue) =>
      withFreshCredentials(async () => {
        const created = await call<{ number: number }>('POST', `${repoPath}/issues`, await installationToken(), issue)
        return created.number
      }),

    findIssueByMarker: (marker, since) => withFreshCredentials(async () => {
      const token = await installationToken()
      // Pas de filtre de label : un label absent ou retiré ferait recréer l'issue ;
      // le dépôt ne contient que des retours.
      for (let page = 1; page <= MARKER_SEARCH_MAX_PAGES; page++) {
        const issues = await call<IssueSummary[]>(
          'GET',
          `${repoPath}/issues?state=all&since=${encodeURIComponent(since.toISOString())}&per_page=100&page=${page}`,
          token,
        )
        const found = issues.find((issue) => issue.body?.startsWith(marker))
        if (found) return found.number
        if (issues.length < 100) return null
      }
      // Recherche incomplète : conclure à l'absence créerait un doublon.
      throw new Error(`Marqueur non trouvé dans les ${MARKER_SEARCH_MAX_PAGES * 100} dernières issues : recréation refusée`)
    }),
  }
}
