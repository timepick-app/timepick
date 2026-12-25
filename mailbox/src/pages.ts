import type { StoredMessage } from './deliveries'
import { html, Html } from './html'
import type { Payload } from './payload'

/** Pages de la boîte. Sans script : la politique de sécurité n'en autorise aucun. */

export const STYLE = `
:root{color-scheme:light;--fg:#09090b;--muted:#71717a;--border:#e4e4e7;--line:#71717a;--accent:#18181b;--danger:#b91c1c}
*{box-sizing:border-box}
body{margin:0;background:#fafafa;color:var(--fg);font:16px/1.5 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:44rem;margin:0 auto;padding:2rem 1rem 4rem}
h1{font-size:1.5rem;line-height:1.25;margin:0}
h2{font-size:1.125rem;margin:2rem 0 .5rem}
p{margin:.5rem 0}
.card>h2:first-child{margin-top:0}
a{color:inherit;text-underline-offset:3px}
.muted{color:var(--muted);font-size:.875rem}
.card{background:#fff;border:1px solid var(--border);border-radius:.5rem;padding:1.5rem;margin-top:1.5rem}
.bar{display:flex;flex-wrap:wrap;gap:.75rem;align-items:center;justify-content:space-between}
.list{list-style:none;margin:1.5rem 0 0;padding:0;background:#fff;border:1px solid var(--border);border-radius:.5rem}
.list li+li{border-top:1px solid var(--border)}
.list a{display:block;padding:.875rem 1rem;text-decoration:none}
.list a:hover{background:#f4f4f5}
.list strong{display:block;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.message{white-space:pre-wrap;overflow-wrap:anywhere;margin:0}
dl{display:grid;grid-template-columns:10rem 1fr;gap:.375rem 1rem;margin:0;font-size:.875rem}
dt{color:var(--muted)}
dd{margin:0;overflow-wrap:anywhere}
.errors{margin:0;padding-left:1.25rem;font-size:.875rem;overflow-wrap:anywhere}
label{display:block;font-size:.875rem;font-weight:500;margin-bottom:.375rem}
input[type=password]{width:100%;height:2.75rem;padding:0 .75rem;font:inherit;border:1px solid var(--line);border-radius:.375rem;background:#fff}
.button{display:inline-flex;align-items:center;justify-content:center;min-height:2.75rem;padding:0 1rem;font-family:inherit;font-size:.875rem;font-weight:500;border:1px solid var(--accent);border-radius:.375rem;background:var(--accent);color:#fafafa;text-decoration:none;cursor:pointer}
.button.outline{background:#fff;color:var(--fg);border-color:var(--border)}
.button.danger{background:var(--danger);border-color:var(--danger)}
.actions{display:flex;flex-wrap:wrap;gap:.5rem;justify-content:flex-end;margin-top:1.5rem}
.error{color:var(--danger);font-size:.875rem}
.back{display:inline-block;padding:.625rem 0;font-size:.875rem}
form{margin:0}
:focus-visible{outline:2px solid var(--line);outline-offset:2px}
@media (max-width:40rem){dl{grid-template-columns:1fr;gap:0}dd{margin-bottom:.5rem}.actions{flex-direction:column-reverse}.actions .button{width:100%}.card{padding:1rem}}
`

const TYPES: Record<Payload['type'], string> = { bug: 'Problème', idea: 'Idée' }

const dateFormat = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Europe/Paris' })
const date = (value: Date | string) => dateFormat.format(new Date(value))

function layout(title: string, body: Html): string {
  return html`<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} - Retours TimePick</title>
<link rel="stylesheet" href="/style.css">
</head>
<body><main>${body}</main></body>
</html>`.value
}

const notice = (error?: string) => (error ? html`<p class="error" role="alert">${error}</p>` : '')

export function loginPage(next: string, error?: string): string {
  return layout(
    'Connexion',
    html`<h1>Retours TimePick</h1>
<form class="card" method="post" action="/login">
<input type="hidden" name="next" value="${next}">
<label for="password">Mot de passe</label>
<input id="password" name="password" type="password" autocomplete="current-password" required autofocus>
${notice(error)}
<div class="actions"><button class="button">Se connecter</button></div>
</form>
<p class="muted"><a class="back" href="/confidentialite">Information sur les données</a></p>`,
  )
}

export function listPage({ total, messages }: { total: number; messages: StoredMessage[] }): string {
  const count = total === 0 ? 'Aucun retour à traiter' : `${total} ${total > 1 ? 'retours' : 'retour'} à traiter`
  return layout(
    count,
    html`<div class="bar"><h1>${count}</h1>
<form method="post" action="/logout"><button class="button outline">Se déconnecter</button></form></div>
${total > messages.length ? html`<p class="muted">Les ${messages.length} plus récents sont affichés.</p>` : ''}
${
  messages.length === 0
    ? html`<p class="card">Les nouveaux problèmes et idées apparaîtront ici. Un e-mail vous prévient à leur arrivée.</p>`
    : html`<ul class="list">${messages.map(
        (row) => html`<li><a href="/messages/${row.number}"><strong>${row.message.slice(0, 200)}</strong>
<span class="muted">${TYPES[row.type]} n° ${row.number}, ${row.label}, ${date(row.received_at)}</span></a></li>`,
      )}</ul>`
}`,
  )
}

function recentError(error: Payload['context']['recentErrors'][number]): Html {
  const what =
    error.kind === 'api'
      ? `${error.method} ${error.url} : ${error.status ?? 'sans réponse'}${error.code ? ` (${error.code})` : ''}`
      : error.message
  return html`<li>${what} <span class="muted">${date(error.at)}</span></li>`
}

export function messagePage(row: StoredMessage): string {
  const { context } = row
  const facts: [string, string | null | undefined][] = [
    ['Page', context.path],
    ['Événement', context.eventId],
    ['Version', context.appVersion],
    ['Rôle', context.role === 'admin' ? 'Administrateur' : 'Membre'],
    ['Navigateur', context.userAgent],
    ['Écran', `${context.viewport.width} × ${context.viewport.height}`],
    ['Langue', context.language],
    ['Fuseau', context.timeZone],
    ['Heure sur l’appareil', date(context.clientTime)],
    ['Numéro de suivi', context.sentryEventId],
  ]
  return layout(
    `${TYPES[row.type]} n° ${row.number}`,
    html`<a class="back" href="/">Tous les retours</a>
<h1>${TYPES[row.type]} n° ${row.number}</h1>
<p class="muted">Installation ${row.label}, reçu le ${date(row.received_at)}</p>
<div class="card"><p class="message">${row.message}</p></div>
<h2>Informations techniques</h2>
<dl>${facts.filter(([, value]) => value).map(([term, value]) => html`<dt>${term}</dt><dd>${value!}</dd>`)}</dl>
${context.recentErrors.length > 0 ? html`<h2>Dernières erreurs</h2><ul class="errors">${context.recentErrors.map(recentError)}</ul>` : ''}
<div class="actions"><a class="button" href="/messages/${row.number}/traite">Traité</a></div>`,
  )
}

export function confirmPage(row: StoredMessage): string {
  return layout(
    `Effacer le retour n° ${row.number}`,
    html`<h1>Effacer le retour n° ${row.number} ?</h1>
<p>Le message et ses informations techniques sont effacés définitivement de cette boîte. Notez avant ce que vous voulez garder, avec vos propres mots.</p>
<div class="card"><p class="message">${row.message}</p></div>
<form class="actions" method="post" action="/messages/${row.number}/traite">
<a class="button outline" href="/messages/${row.number}">Annuler</a>
<button class="button danger">Effacer le message</button>
</form>`,
  )
}

export function gonePage(): string {
  return layout(
    'Retour introuvable',
    html`<h1>Ce retour n'est plus là</h1>
<p>Il a été traité, ou effacé à la demande de l'installation.</p>
<p><a class="back" href="/">Tous les retours</a></p>`,
  )
}

export function errorPage(message: string): string {
  return layout('Erreur', html`<h1>${message}</h1>
<p><a class="back" href="/">Tous les retours</a></p>`)
}

/** Information publique (RGPD, articles 13 et 14) : auteurs des messages et personnes citées. */
export function privacyPage(): string {
  return layout(
    'Information sur les données',
    html`<h1>Vos données dans les retours envoyés à l'équipe TimePick</h1>
<p>TimePick est une application que des organisations (associations, écoles) utilisent pour organiser leurs créneaux de participation. Avec l'accord de l'organisation, les problèmes et les idées écrits par ses membres, ainsi que les erreurs techniques de l'application, sont transmis à la personne qui développe TimePick. Cette page s'adresse aux membres, et aux personnes citées dans un message.</p>
<h2>Qui est responsable</h2>
<p>Jensen Siu, mainteneur de TimePick, est responsable de l'usage des messages et des erreurs reçus. Contact : <a href="mailto:contact@timepick.app">contact@timepick.app</a>. L'organisation reste responsable de son application et des données de ses membres.</p>
<h2>Ce qui est reçu</h2>
<p>Pour un problème ou une idée : le message tel qu'il a été écrit, y compris les noms qu'il contient, et des informations techniques (page et événement consultés, version, navigateur, taille de l'écran, langue, fuseau et heure, rôle, dernières erreurs et leur numéro de suivi). Le nom et l'e-mail de l'auteur ne sont pas joints. L'organisation d'où vient le message est connue.</p>
<p>Pour une erreur technique : le message d'erreur, l'emplacement dans le code, la page concernée, la version et le navigateur. Les adresses e-mail y sont masquées ; un nom peut parfois y rester.</p>
<h2>Pourquoi</h2>
<p>Corriger et améliorer TimePick. La base légale est l'intérêt légitime du mainteneur à corriger et à améliorer l'application. Aucune décision n'est prise sur les personnes, et rien n'est vendu ni utilisé pour de la publicité.</p>
<h2>Où, et combien de temps</h2>
<p>Les données sont gardées sur un serveur loué à Oracle, situé à Marseille (France). Seul le mainteneur les lit. Un e-mail lui annonce l'arrivée d'un message, sans son contenu.</p>
<p>Un message est effacé dès qu'il a été traité, et au plus tard 12 mois après sa réception. Son effacement est aussi demandé automatiquement si le compte de son auteur est supprimé dans l'application. Une erreur technique est effacée au bout de 30 jours.</p>
<h2>Vos droits</h2>
<p>Vous pouvez demander l'accès aux données qui vous concernent, leur correction, leur effacement ou la limitation de leur usage, en écrivant à <a href="mailto:contact@timepick.app">contact@timepick.app</a>. Les messages arrivent sans le nom de leur auteur : indiquez l'organisation et ce qui permet de retrouver le message. La réponse vous parvient sous un mois.</p>
<div class="card"><h2>Droit d'opposition</h2>
<p>Vous pouvez vous opposer à tout moment à l'usage de vos données, pour des raisons tenant à votre situation particulière, à la même adresse.</p></div>
<p>Si vous estimez que vos droits ne sont pas respectés, vous pouvez saisir la CNIL (<a href="https://www.cnil.fr">cnil.fr</a>).</p>`,
  )
}
