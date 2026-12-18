/**
 * Épuration des événements d'erreur avant envoi (SDK Sentry, client et serveur).
 *
 * Aucune dépendance au SDK : les fonctions travaillent sur la forme structurelle
 * des événements. Le lien magique est `/login?token=…` et
 * `/admin/users/validate-email?email=…` porte l'adresse d'un tiers : aucune
 * query string ni fragment ne doit quitter l'instance.
 */

/** Retire la query string et le fragment d'une URL absolue ou relative. */
export function stripQueryString(url: string): string {
  const cut = url.search(/[?#]/)
  return cut === -1 ? url : url.slice(0, cut)
}

const EMAIL_RE = /[^\s@<>"'()[\]\\,;:]+@[^\s@<>"'()[\]\\,;:]+\.[^\s@<>"'()[\]\\,;:]+/g

/** Masque les adresses e-mail d'un texte libre (message d'erreur). */
export function redactEmails(text: string): string {
  return text.replace(EMAIL_RE, '[email]')
}

interface ScrubbableBreadcrumb {
  message?: string
  data?: Record<string, unknown>
}

interface ScrubbableEvent {
  message?: string
  request?: { url?: string; query_string?: unknown; headers?: unknown; cookies?: unknown; data?: unknown }
  exception?: { values?: Array<{ value?: string }> }
  breadcrumbs?: ScrubbableBreadcrumb[]
}

const URL_KEYS = ['url', 'from', 'to'] as const

/** Retire la query string des clés `url`/`from`/`to` des données d'un breadcrumb. */
export function scrubBreadcrumb<T extends ScrubbableBreadcrumb>(breadcrumb: T): T {
  const data = breadcrumb.data
  if (data) {
    for (const key of URL_KEYS) {
      const value = data[key]
      if (typeof value === 'string') data[key] = stripQueryString(value)
    }
  }
  return breadcrumb
}

/**
 * Retire la query string de `request.url` (et `query_string`, les en-têtes,
 * cookies et corps éventuels), épure les breadcrumbs et masque les e-mails des
 * messages d'erreur.
 */
export function scrubEvent<T extends ScrubbableEvent>(event: T): T {
  const request = event.request
  if (request) {
    if (typeof request.url === 'string') request.url = stripQueryString(request.url)
    delete request.query_string
    delete request.headers
    delete request.cookies
    delete request.data
  }
  if (event.message) event.message = redactEmails(event.message)
  for (const value of event.exception?.values ?? []) {
    if (value.value) value.value = redactEmails(value.value)
  }
  for (const breadcrumb of event.breadcrumbs ?? []) {
    scrubBreadcrumb(breadcrumb)
    if (breadcrumb.message) breadcrumb.message = redactEmails(breadcrumb.message)
  }
  return event
}
