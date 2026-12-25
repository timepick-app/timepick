/** Envoi d'un événement à GlitchTip (protocole Sentry, enveloppe à un seul élément). */

const TIMEOUT_MS = 10_000

/** `retryAfter` : secondes d'attente, si GlitchTip limite les envois. */
export class GlitchTipError extends Error {
  constructor(
    message: string,
    public readonly retryAfter?: number,
  ) {
    super(message)
  }
}

interface Dsn {
  endpoint: string
  key: string
}

/** Lit une adresse `https://<clé>@<hôte>/<projet>` ; `null` si elle est invalide. */
export function parseDsn(value: string): Dsn | null {
  if (!URL.canParse(value)) return null
  const url = new URL(value)
  const path = /^(.*)\/(\d+)$/.exec(url.pathname)
  if (url.protocol !== 'https:' || !url.username || url.password || url.search || url.hash || !path) return null
  return { endpoint: `${url.origin}${path[1]}/api/${path[2]}/envelope/`, key: url.username }
}

export async function sendEvent(dsn: string, event: { event_id: string }): Promise<void> {
  const target = parseDsn(dsn)
  if (!target) throw new GlitchTipError('adresse de projet invalide')
  let response: Response
  try {
    response = await fetch(target.endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-sentry-envelope',
        'X-Sentry-Auth': `Sentry sentry_version=7, sentry_client=timepick-mailbox/1.0, sentry_key=${target.key}`,
      },
      body: [{ event_id: event.event_id, sent_at: new Date().toISOString() }, { type: 'event' }, event]
        .map((line) => JSON.stringify(line))
        .join('\n'),
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch (error) {
    throw new GlitchTipError(error instanceof Error ? error.message : 'erreur réseau')
  }
  await response.body?.cancel()
  if (response.ok) return
  const retryAfter = Number(response.headers.get('retry-after'))
  throw new GlitchTipError(`réponse ${response.status}`, response.status === 429 ? retryAfter || 60 : undefined)
}
