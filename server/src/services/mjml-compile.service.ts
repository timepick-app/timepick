import mjml2html from 'mjml'
import DOMPurify from 'isomorphic-dompurify'
import { escapeUserText } from '../utils/escapeHtml'

export interface MjmlError {
  line: number
  message: string
  tagName?: string
}

export interface MjmlCompileResult {
  html: string
  errors: MjmlError[]
}

// `data-part-kind` is a write-path policy marker (enforced by Zod on shell-part
// upserts); MJML 5.x rejects custom data-* attributes on mj-section even in
// soft mode, and the marker has no rendering role, so strip it before compile.
// Shared with scripts/verify-mjml-strict.ts so the verifier validates the same
// MJML actually compiled (otherwise it false-fails on the policy marker).
export const DATA_PART_KIND_RE = /\s+data-part-kind="(?:header|body|footer)"/g

export async function compileMjml(source: string): Promise<MjmlCompileResult> {
  const cleaned = source.replace(DATA_PART_KIND_RE, '')
  const result = await mjml2html(cleaned, { validationLevel: 'soft' })
  return {
    html: result.html,
    errors: (result.errors ?? []).map((e) => ({
      line: e.line,
      message: e.message,
      tagName: e.tagName,
    })),
  }
}

const SAFE_URI = /^(https?:\/\/|\/uploads\/)/i

// Strip `data:` URIs from src/href ahead of DOMPurify. ALLOWED_URI_REGEXP alone
// is not enough: DOMPurify v3's hard-coded DATA_URI_TAGS (img/audio/video/source/
// image/track) allows `data:` on <img src> regardless of the regex, and the
// allowlist has no public override (only ADD_DATA_URI_TAGS exists). Doing this
// pre-pass keeps the call thread-safe — no `addHook` / `removeAllHooks` mutation
// of the DOMPurify singleton (per F5 trade-off).
function stripDataUris(html: string): string {
  // Quoted attributes: src="data:..." / src='data:...'
  let out = html.replace(
    /\s(src|href|xlink:href)\s*=\s*(['"])\s*data:[\s\S]*?\2/gi,
    ' $1=""'
  )
  // F2 fix: also match UNQUOTED attributes (src=data:...) — DOMPurify v3's
  // hard-coded DATA_URI_TAGS allows data: on <img src> regardless of
  // ALLOWED_URI_REGEXP, so we have to neutralize them before sanitize runs.
  out = out.replace(
    /\s(src|href|xlink:href)\s*=\s*data:[^\s>"'`]*/gi,
    ' $1=""'
  )
  return out
}

export function sanitizeEmailHtml(html: string): string {
  return DOMPurify.sanitize(stripDataUris(html), {
    ALLOWED_TAGS: [
      'html', 'head', 'body', 'meta', 'title', 'style',
      'table', 'tbody', 'thead', 'tr', 'td', 'th',
      'div', 'span', 'p', 'a', 'img',
      'strong', 'em', 'b', 'i', 'u', 'br', 'hr',
      'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
      'ul', 'ol', 'li', 'center',
    ],
    ALLOWED_ATTR: [
      'href', 'src', 'alt', 'title', 'width', 'height',
      'style', 'class', 'colspan', 'rowspan',
      'align', 'valign', 'bgcolor', 'border',
      'cellpadding', 'cellspacing', 'target', 'rel',
    ],
    ALLOWED_URI_REGEXP: SAFE_URI,
    ADD_ATTR: ['target'],
    // ALLOWED_URI_REGEXP is applied to *every* attribute value unless the
    // attribute name is in DOMPurify's URI_SAFE_ATTRIBUTES list. The default
    // list (alt, class, id, name, role, style, title, value, xmlns, …) does
    // NOT include the email-table presentational attrs we need, so values
    // like `align="center"` or `cellpadding="0"` get rejected against the
    // https://-only regex and stripped. ADD_URI_SAFE_ATTR opts these into
    // the URI-safe bypass without weakening the URI regex for href/src,
    // which still go through the URI/data: protocol checks (lines ~1116 of
    // dompurify/dist/purify.cjs.js).
    ADD_URI_SAFE_ATTR: [
      'align', 'valign', 'bgcolor', 'border',
      'cellpadding', 'cellspacing',
      'width', 'height', 'colspan', 'rowspan',
      'target', 'rel',
    ],
    FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'input'],
    // KEEP_CONTENT defaults to true. Setting it to false caused DOMPurify v3
    // to strip text nodes inside allowed tags whenever the input was a full
    // <html>/<head>/<body> document (which mjml2html always produces),
    // resulting in emails with visible structure but no text content.
    // FORBID_TAGS already drops the dangerous wrappers; their inner content
    // becomes plain text, which cannot execute.
    KEEP_CONTENT: true,
  })
}

// Clés réellement interpolées comme placeholders {{...}} dans le HTML compilé.
// Source UNIQUE : la regex VAR_RE en dérive — impossible de désynchroniser le
// type et le moteur d'interpolation (un champ ajouté au type sans l'être à la
// regex resterait littéral dans l'email).
const SUBSTITUTABLE_KEYS = [
  'event_name',
  'event_description',
  'magic_link',
  'expiration_date',
  'slot_date',
  'slot_time',
  'user_first_name',
  'user_last_name',
  'user_full_name',
  // Motif d'annulation pré-formaté côté service (HTML `<strong>Motif :</strong> …`
  // ou ''). Le moteur ne gère pas les blocs conditionnels : un
  // {{cancellation_reason}} vide laisse un <td> vide (perte ~8px, négligeable).
  'cancellation_reason',
  // Description du créneau, même pré-format (`<strong>Description :</strong> …` ou '').
  'slot_description',
  // Durée (« 3h »), pour attendance_recorded, hour_entry_rejected et hour_entry_restored.
  'slot_duration',
  // Type d'une heure déclarée, même pré-format (`<strong>Type :</strong> …`), ou ''
  // quand l'organisation n'a qu'un type : il n'est alors nommé nulle part.
  'hour_type_name',
  // Motif du refus d'une heure déclarée, même pré-format, toujours présent.
  'rejection_reason',
  'login_url',
  // Bloc(s) HTML email-safe pré-assemblés côté service (slot_modification) :
  // horaire ancien→nouveau et/ou nouvelle description, selon le diff réel.
  'changes_blocks',
  // URL ABSOLUE du calendrier public (CTA « Gérer ma réservation »).
  'calendar_url',
  // URL ABSOLUE de l'espace membre (`${APP_URL}/me`, lien « Mon espace ») :
  // fournie à tout rendu par renderEmailWithBrand.
  'member_space_url',
] as const

type SubstitutableKey = (typeof SUBSTITUTABLE_KEYS)[number]

const VAR_RE = new RegExp(`\\{\\{(${SUBSTITUTABLE_KEYS.join('|')})\\}\\}`, 'g')

export type VariablesPayload = Partial<Record<SubstitutableKey, string>> & {
  // E4.S1 : drapeaux passés par les send-functions, consommés HORS interpolation
  // (jamais des placeholders {{...}}). Les templates DB peuvent ne pas tous les
  // référencer — substituteVariables ignore silencieusement les clés absentes.
  is_admin?: string
}

/**
 * Valeurs saisies en texte simple : échappées à l'insertion dans le corps. Les
 * autres sont du HTML (`event_description` nettoyée à l'écriture, lignes
 * pré-assemblées et échappées par le service) ou produites par le serveur
 * (dates, URL). L'objet, qui n'est pas du HTML, n'échappe rien.
 */
const PLAIN_TEXT_KEYS: ReadonlySet<SubstitutableKey> = new Set([
  'event_name',
  'user_first_name',
  'user_last_name',
  'user_full_name',
])

export function substituteVariables(html: string, vars: VariablesPayload): string {
  // F16 fix : replacer fonction pour que des valeurs contenant `$1`/`$&`/`$'`
  // soient insérées littéralement (sinon un event_name « Pay $50 » corromprait
  // la sortie).
  return html.replace(VAR_RE, (_match, key: SubstitutableKey) => {
    const value = vars[key] ?? ''
    return PLAIN_TEXT_KEYS.has(key) ? escapeUserText(value) : value
  })
}

// Sous-ensemble de SUBSTITUTABLE_KEYS admissible dans un OBJET d'e-mail. Les
// clés écartées le sont par nature, pas par prudence :
//   * `event_description` : longueur non maîtrisée (décision produit) ;
//   * `cancellation_reason`, `slot_description`, `hour_type_name`, `rejection_reason` et
//     `changes_blocks` : HTML pré-assemblé, illisible dans une ligne d'objet ;
//   * `magic_link`, `login_url`, `calendar_url`, `member_space_url` : des URL ;
//   * `expiration_date` : appartient au CORPS, pas à l'objet (décision produit
//     2026-08-02) — la retirer d'ici fait échouer la compilation partout où
//     elle subsiste, libellé compris.
// Même dérivation que VAR_RE — la regex descend de la liste, donc les deux ne
// peuvent pas se désynchroniser.
export const SUBJECT_SUBSTITUTABLE_KEYS = [
  'event_name',
  'slot_date',
  'slot_time',
  'user_first_name',
  'user_last_name',
  'user_full_name',
] as const satisfies readonly SubstitutableKey[]

export type SubjectSubstitutableKey = (typeof SUBJECT_SUBSTITUTABLE_KEYS)[number]

const SUBJECT_VAR_RE = new RegExp(
  `\\{\\{(${SUBJECT_SUBSTITUTABLE_KEYS.join('|')})\\}\\}`,
  'g',
)

/**
 * Interpolation restreinte pour la ligne d'objet. Motif SANS tolérance
 * d'espaces, comme VAR_RE : `{{ event_name }}` reste littéral des deux côtés.
 */
export function substituteSubjectVariables(subject: string, vars: VariablesPayload): string {
  // F16 : remplaçant fonction, pour la même raison que substituteVariables —
  // une valeur contenant `$1` / `$&` / `$'` doit être insérée littéralement.
  return subject.replace(SUBJECT_VAR_RE, (_match, key: SubjectSubstitutableKey) => vars[key] ?? '')
}
