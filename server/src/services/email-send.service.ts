import {
  renderEmail,
  TemplateNotFoundError,
  renderSmtpTestEmail,
  renderSetupAdminEmail,
  renderFeedbackAcknowledgementEmail,
  renderEventCancellationEmail,
  type TemplateKey,
} from './render-email.service';
import { type SlotDiff } from '../utils/slot-diff'
import { formatSlotEmailDate, formatSlotEmailDuration, formatSlotEmailTime } from '../utils/slotEmailFormat'
import { formatOrgLongDateTime } from '../utils/orgTimezone'
import { escapeUserText } from '../utils/escapeHtml'
import { emailNameVariables } from '../utils/nameUtils'
import { frontendBaseUrl, memberEventUrl } from '../utils/frontendUrl'
import {
  substituteSubjectVariables,
  type VariablesPayload,
} from './mjml-compile.service'
import { getSubjectOverrides, type SubjectOverrides } from '../db/email-templates.db'
import { normalizeSubject } from '../lib/email-subject'
import {
  getTransporter,
  getFromAddress,
  withAdminCtx,
  sendMailWithFallback,
  sendSmtpTest,
  sendProviderTest,
  type SmtpTestParams,
  type ProviderTestParams,
} from './email-transport.service'

// ---------------------------------------------------------------------------
// Structured logging helper (AC5)
// ---------------------------------------------------------------------------

interface LogRenderEmailFailureParams {
  /** `'setup_admin'`, `'feedback_acknowledgement'`, `'event_cancellation'` : e-mails hors système de templates DB. */
  templateKey: TemplateKey | 'setup_admin' | 'feedback_acknowledgement' | 'event_cancellation'
  eventId?: string
  slotId?: string
  error: unknown
  recipient?: string
}

function redactEmail(email: string): string {
  const atIdx = email.indexOf('@')
  if (atIdx === -1) return '***'
  const domain = email.slice(atIdx)
  const local = email.slice(0, atIdx)
  if (local.length <= 2) return `***${domain}`
  return `${local.slice(0, 2)}***${domain}`
}

function logRenderEmailFailure({ templateKey, eventId, slotId, error, recipient }: LogRenderEmailFailureParams): void {
  const errorName = error instanceof Error ? error.constructor.name : 'Unknown'
  const errorMessage = error instanceof Error ? error.message : String(error)
  console.error('[EmailService] renderEmail failed:', {
    templateKey,
    ...(eventId && { eventId }),
    ...(slotId && { slotId }),
    errorName,
    errorMessage,
    ...(recipient && { recipient: redactEmail(recipient) }),
  })
}

/**
 * Registre des objets d'USINE, en forme SOURCE — avec leurs jetons, jamais
 * interpolés. Switch exhaustif sans `default` : ajouter une clé de modèle sans
 * son objet est une erreur de compilation.
 *
 * POURQUOI LA FORME SOURCE ET NON LA CHAÎNE FINIE. Un objet d'usine est le
 * point de départ que l'administrateur retouche : le popover d'édition
 * pré-remplit son champ avec cette chaîne. Livrée déjà interpolée, elle
 * arriverait avec le nom d'événement de démonstration figé dedans, et le
 * premier enregistrement le graverait dans la base pour tous les événements.
 * Une seule représentation, donc — la source à jetons — interpolée aux
 * extrémités, exactement comme une personnalisation.
 *
 * C'est la SEULE source des valeurs d'usine : elles ne sont pas dupliquées en
 * base (cf. migration 044). `resolveSubject` s'y replie chaque fois qu'aucune
 * personnalisation ne s'applique.
 *
 * `isAdmin` ne concerne que `magic_link_login`, seul modèle à deux objets —
 * c'est un drapeau HORS interpolation, jamais un jeton.
 */
export function factorySubjectTemplate(templateKey: TemplateKey, isAdmin: boolean): string {
  switch (templateKey) {
    case 'invitation':
      return 'Inscription participation - {{event_name}}'
    case 'reservation_confirmation':
      return 'Confirmation de réservation - {{event_name}}'
    case 'cancellation_confirmation':
      return 'Créneau annulé - {{event_name}}'
    case 'unregistration_confirmation':
      return 'Réservation annulée - {{event_name}}'
    case 'attendance_absent':
      return 'Absence enregistrée - {{event_name}}'
    case 'attendance_restored':
      return 'Présence rétablie - {{event_name}}'
    case 'attendance_recorded':
      return 'Participation enregistrée - {{event_name}}'
    case 'hour_entry_rejected':
      return "Déclaration d'heures refusée - {{slot_date}}"
    case 'hour_entry_restored':
      return "Déclaration d'heures validée - {{slot_date}}"
    case 'slot_modification':
      return 'Créneau modifié - {{event_name}}'
    case 'magic_link_login':
      return isAdmin ? "Votre lien de connexion à l'administration" : 'Votre lien de connexion'
    case 'account_created':
      return 'Bienvenue — votre compte a été créé'
    case 'role_promoted':
      return "Vous avez maintenant accès à l'administration"
    case 'role_demoted':
      return 'Mise à jour de votre accès'
  }
}

/**
 * Borne de l'objet RÉELLEMENT ENVOYÉ, distincte de `MAX_SUBJECT_LENGTH` qui ne
 * borne que la forme SOURCE. Un objet de 252 caractères fait de 18
 * `{{event_name}}` (200 caractères chacun au plus) produirait ~3 600 caractères
 * d'en-tête, replié par Nodemailer mais tronqué ou rejeté par certains MTA.
 * Coupe en POINTS DE CODE : `slice` sur unités UTF-16 casserait un emoji en
 * deux moitiés de paire de substitution.
 */
const MAX_SENT_SUBJECT_LENGTH = 512

function capSubject(subject: string): string {
  const points = [...subject]
  return points.length <= MAX_SENT_SUBJECT_LENGTH
    ? subject
    : points.slice(0, MAX_SENT_SUBJECT_LENGTH).join('')
}

/**
 * Surcharges chargées une fois pour un lot d'envois. `null` = lecture
 * impossible ou modèle absent : la résolution retombe sur l'usine.
 */
export type LoadedSubjectOverrides = SubjectOverrides | null

/**
 * Lecture des surcharges, isolée de la résolution pour que les envois EN MASSE
 * la fassent UNE fois plutôt qu'une fois par destinataire : les variables
 * changent à chaque destinataire, pas les surcharges.
 *
 * L'échec de lecture retombe sur l'usine : l'objet ne doit jamais être ce qui
 * fait perdre un e-mail que le rendu a déjà produit.
 */
export async function loadSubjectOverrides(
  templateKey: TemplateKey,
  eventId?: string,
): Promise<LoadedSubjectOverrides> {
  try {
    return await getSubjectOverrides(templateKey, eventId)
  } catch (error) {
    console.error('[EmailService] subject override read failed:', {
      templateKey,
      errorMessage: error instanceof Error ? error.message : String(error),
    })
    return null
  }
}

/**
 * Objet réellement envoyé, à partir de surcharges DÉJÀ lues. Cascade, dans cet
 * ordre : `events.invitation_subject` → `email_templates.subject` → usine.
 *
 * DEUX REPLIS, pas un. L'absence de personnalisation retombe sur l'usine, et
 * une personnalisation qui s'INTERPOLE EN VIDE aussi — cas réel : un objet
 * réduit à `{{user_last_name}}` pour un destinataire mononyme. Un e-mail sans
 * objet est donc impossible, quoi que contienne la base.
 */
export function resolveSubjectFrom(
  overrides: LoadedSubjectOverrides,
  params: { templateKey: TemplateKey; vars: VariablesPayload },
): string {
  const isAdmin = params.vars.is_admin === 'true'
  const factory = normalizeSubject(
    substituteSubjectVariables(factorySubjectTemplate(params.templateKey, isAdmin), params.vars),
  )
  if (!overrides) return capSubject(factory)

  // magic_link_login est le seul modèle à deux objets d'usine, choisis sur le
  // drapeau hors-interpolation `is_admin` : sa personnalisation se dédouble de
  // la même façon plutôt que d'introduire des conditions dans le moteur.
  const templateOverride =
    params.templateKey === 'magic_link_login' && isAdmin
      ? overrides.subjectAdmin
      : overrides.subject

  // Seule l'invitation a un niveau événement (events.invitation_mjml et son
  // pendant objet). Les autres modèles ne sont pas rattachés à un événement.
  const override =
    params.templateKey === 'invitation'
      ? overrides.eventSubject ?? templateOverride
      : templateOverride
  if (override === null) return capSubject(factory)

  const interpolated = normalizeSubject(substituteSubjectVariables(override, params.vars))
  return capSubject(interpolated.length > 0 ? interpolated : factory)
}

/** Chemin unitaire : une lecture, une résolution. */
export async function resolveSubject(params: {
  templateKey: TemplateKey
  eventId?: string
  vars: VariablesPayload
}): Promise<string> {
  const overrides = await loadSubjectOverrides(params.templateKey, params.eventId)
  return resolveSubjectFrom(overrides, params)
}

/**
 * Envoie un email de magic link aux administrateurs
 * @param email - Email de l'admin
 * @param link - Lien de connexion magique
 * @param ttlMinutes - Durée de validité en minutes (obsolète, conservé pour compatibilité)
 * @param expirationDate - Date d'expiration absolue (optionnel, calculé depuis ttlMinutes si non fourni)
 * @returns true si envoyé, false sinon
 */
export const sendAdminMagicLinkEmail = async (
  email: string,
  link: string,
  ttlMinutes: number = 1440,
  expirationDate: Date | undefined,
  isAdmin: true,
  firstName?: string | null,
  lastName?: string | null,
): Promise<boolean> => {
  const exp = expirationDate || new Date(Date.now() + ttlMinutes * 60 * 1000)
  const formattedExpiration = formatOrgLongDateTime(exp)
  const linkWithCtx = isAdmin ? withAdminCtx(link) : link

  // Une seule charge de variables pour le corps ET l'objet : un objet
  // personnalisé interpole les mêmes jetons que le corps, avec les mêmes
  // valeurs. Deux charges divergeraient au premier jeton ajouté.
  const vars: VariablesPayload = {
    ...emailNameVariables(firstName, lastName),
    magic_link: linkWithCtx,
    expiration_date: formattedExpiration,
    is_admin: 'true',
  }

  let html: string
  let text: string
  try {
    const rendered = await renderEmail({ templateKey: 'magic_link_login', variables: vars })
    html = rendered.html
    text = rendered.text
  } catch (err) {
    logRenderEmailFailure({ templateKey: 'magic_link_login', error: err, recipient: email })
    return false
  }

  const transporter = await getTransporter()
  if (!transporter) {
    console.error('[EmailService] No SMTP transport — admin magic link not sent to', email)
    return false
  }

  const from = await getFromAddress()
  const sent = await sendMailWithFallback(transporter, {
    from,
    to: email,
    subject: await resolveSubject({ templateKey: 'magic_link_login', vars }),
    text,
    html,
  })
  if (sent && process.env.NODE_ENV !== 'production') console.log('[EmailService] Admin magic link sent to %s', email)
  return sent
}

/**
 * Email de setup du premier administrateur (wizard d'installation). Corps
 * dédié — cf. renderSetupAdminEmail. Son sujet est inline : hors du registre
 * `factorySubject` et hors cascade, réservé aux TemplateKey test-sendables.
 */
export const sendSetupAdminEmail = async (
  email: string,
  link: string,
  expirationDate: Date,
  firstName?: string,
  lastName?: string,
): Promise<boolean> => {
  const formattedExpiration = formatOrgLongDateTime(expirationDate)
  const linkWithCtx = withAdminCtx(link)

  let html: string
  let text: string
  try {
    const rendered = await renderSetupAdminEmail({
      ...emailNameVariables(firstName, lastName),
      magic_link: linkWithCtx,
      expiration_date: formattedExpiration,
    })
    html = rendered.html
    text = rendered.text
  } catch (err) {
    logRenderEmailFailure({ templateKey: 'setup_admin', error: err, recipient: email })
    return false
  }

  const transporter = await getTransporter()
  if (!transporter) {
    console.error('[EmailService] No SMTP transport — setup admin email not sent to', email)
    return false
  }

  const from = await getFromAddress()
  const sent = await sendMailWithFallback(transporter, {
    from,
    to: email,
    subject: 'Bienvenue sur TimePick — configurez votre espace',
    text,
    html,
  })
  if (sent && process.env.NODE_ENV !== 'production') console.log('[EmailService] Setup admin email sent to %s', email)
  return sent
}

/**
 * Envoie un email de magic link aux utilisateurs
 * @param email - Email de l'utilisateur
 * @param link - Lien de connexion magique
 * @param ttlMinutes - Durée de validité en minutes (obsolète, conservé pour compatibilité)
 * @param expirationDate - Date d'expiration absolue (optionnel, calculé depuis ttlMinutes si non fourni)
 * @returns true si envoyé, false sinon
 */
export const sendUserMagicLinkEmail = async (
  email: string,
  link: string,
  ttlMinutes: number = 30,
  expirationDate?: Date,
  firstName?: string | null,
  lastName?: string | null,
): Promise<boolean> => {
  const exp = expirationDate || new Date(Date.now() + ttlMinutes * 60 * 1000)
  const formattedExpiration = formatOrgLongDateTime(exp)

  const vars: VariablesPayload = {
    ...emailNameVariables(firstName, lastName),
    magic_link: link,
    expiration_date: formattedExpiration,
    is_admin: 'false',
  }

  let html: string
  let text: string
  try {
    const rendered = await renderEmail({ templateKey: 'magic_link_login', variables: vars })
    html = rendered.html
    text = rendered.text
  } catch (err) {
    logRenderEmailFailure({ templateKey: 'magic_link_login', error: err, recipient: email })
    return false
  }

  const transporter = await getTransporter()
  if (!transporter) {
    console.error('[EmailService] No SMTP transport — user magic link not sent to', email)
    return false
  }

  const from = await getFromAddress()
  const sent = await sendMailWithFallback(transporter, {
    from,
    to: email,
    subject: await resolveSubject({ templateKey: 'magic_link_login', vars }),
    text,
    html,
  })
  if (sent && process.env.NODE_ENV !== 'production') console.log('[EmailService] User magic link sent to %s', email)
  return sent
}

/**
 * Envoie un email de bienvenue lors de la création d'un profil membre.
 * Utilise le modèle système 'account_created' (brandé, éditable).
 */
export const sendWelcomeInvitation = async (
  email: string,
  firstName: string | null | undefined,
  lastName: string | null | undefined,
  isAdmin: boolean
): Promise<boolean> => {
  const appUrl = frontendBaseUrl()
  const loginUrl = isAdmin ? withAdminCtx(`${appUrl}/login`) : `${appUrl}/login`

  const vars: VariablesPayload = {
    ...emailNameVariables(firstName, lastName),
    login_url: loginUrl,
  }

  let html: string
  let text: string
  try {
    const rendered = await renderEmail({ templateKey: 'account_created', variables: vars })
    html = rendered.html
    text = rendered.text
  } catch (err) {
    logRenderEmailFailure({ templateKey: 'account_created', error: err, recipient: email })
    return false
  }

  const transporter = await getTransporter()
  if (!transporter) {
    console.error('[EmailService] No SMTP transport — welcome invitation not sent to', email)
    return false
  }

  const from = await getFromAddress()
  const sent = await sendMailWithFallback(transporter, {
    from,
    to: email,
    subject: await resolveSubject({ templateKey: 'account_created', vars }),
    text,
    html,
  })
  if (sent && process.env.NODE_ENV !== 'production') console.log('[EmailService] Welcome invitation sent to %s', email)
  return sent
}

/**
 * Notifie un membre d'un changement de rôle (promotion Membre → Administrateur
 * ou rétrogradation Administrateur → Membre) émis depuis la modale admin.
 * Utilise les modèles système 'role_promoted' / 'role_demoted' (brandés,
 * éditables). Calqué sur sendWelcomeInvitation. Rédactionnel distinct de
 * l'email de bienvenue ; aucun lien/token d'activation (passwordless).
 */
export const sendRoleChangedEmail = async (
  email: string,
  firstName: string | null | undefined,
  lastName: string | null | undefined,
  direction: 'promoted' | 'demoted',
  magicLink?: string
): Promise<boolean> => {
  const appUrl = frontendBaseUrl()
  const templateKey = direction === 'promoted' ? 'role_promoted' : 'role_demoted'
  // Promotion : lien auto-login (magic-link admin, TTL existant) si fourni, sinon
  // repli sur /login — avec ctx=admin dans les deux cas (cf. withAdminCtx).
  // Rétrogradation : /login nu (l'ex-admin redevient membre, pas de token). Le
  // bouton d'usine mène à {{member_space_url}} ; login_url reste fourni pour une
  // accroche ou une signature personnalisée qui l'aurait déjà employé.
  const loginUrl = direction === 'promoted'
    ? withAdminCtx(magicLink ?? `${appUrl}/login`)
    : `${appUrl}/login`

  const vars: VariablesPayload = {
    ...emailNameVariables(firstName, lastName),
    login_url: loginUrl,
  }

  let html: string
  let text: string
  try {
    const rendered = await renderEmail({ templateKey, variables: vars })
    html = rendered.html
    text = rendered.text
  } catch (err) {
    logRenderEmailFailure({ templateKey, error: err, recipient: email })
    return false
  }

  const transporter = await getTransporter()
  if (!transporter) {
    console.error('[EmailService] No SMTP transport — role change notification not sent to', email)
    return false
  }

  const from = await getFromAddress()
  const sent = await sendMailWithFallback(transporter, {
    from,
    to: email,
    subject: await resolveSubject({ templateKey, vars }),
    text,
    html,
  })
  if (sent && process.env.NODE_ENV !== 'production') console.log('[EmailService] Role change notification (%s) sent to %s', direction, email)
  return sent
}

/**
 * Envoi une invitation à un événement de participation
 * @param email - Email du destinataire
 * @param eventData - Données de l'événement (id requis pour résolution du template via renderEmail)
 * @param magicLink - Lien magic link de connexion
 * @param expirationDate - Date d'expiration du lien (optionnel)
 * @param subjectOverrides - Surcharges d'objet DÉJÀ lues, quand l'appelant boucle
 *   sur les destinataires d'un même événement (`dispatchInvitations`) : elles ne
 *   dépendent pas du destinataire, une lecture par personne serait N fois la
 *   même. Omis ⇒ lecture unitaire, comme avant.
 * @returns true si envoyé, false sinon
 */
export const sendEventInvitation = async (
  email: string,
  eventData: {
    id: string
    name: string
    description?: string | null
  },
  magicLink: string,
  expirationDate?: Date,
  firstName?: string | null,
  lastName?: string | null,
  subjectOverrides?: LoadedSubjectOverrides,
): Promise<boolean> => {
  const formattedExpiration = expirationDate
    ? formatOrgLongDateTime(expirationDate)
    : ''

  const vars: VariablesPayload = {
    ...emailNameVariables(firstName, lastName),
    event_name: eventData.name,
    event_description: eventData.description ?? '',
    magic_link: magicLink,
    expiration_date: formattedExpiration,
  }

  let html: string
  let text: string
  try {
    const rendered = await renderEmail({
      templateKey: 'invitation',
      eventId: eventData.id,
      variables: vars,
    })
    html = rendered.html
    text = rendered.text
  } catch (err) {
    logRenderEmailFailure({ templateKey: 'invitation', eventId: eventData.id, error: err, recipient: email })
    return false
  }

  const transporter = await getTransporter()
  if (!transporter) {
    console.error('[EmailService] No SMTP transport — event invitation not sent to', email)
    return false
  }

  const from = await getFromAddress()
  const sent = await sendMailWithFallback(transporter, {
    from,
    to: email,
    // Seul point d'envoi à passer `eventId` : l'invitation est le seul modèle
    // dont l'objet se surcharge par événement.
    subject: resolveSubjectFrom(
      subjectOverrides !== undefined
        ? subjectOverrides
        : await loadSubjectOverrides('invitation', eventData.id),
      { templateKey: 'invitation', vars },
    ),
    text,
    html,
  })
  if (sent && process.env.NODE_ENV !== 'production') console.log('[EmailService] Event invitation sent to %s', email)
  return sent
}

/**
 * Données pour l'email d'annulation de créneau
 */
export interface SlotCancellationEmailData {
  userEmail: string
  userFirstName: string | null | undefined
  userLastName?: string | null
  eventName: string
  slotDate: string
  slotTime: string
  /** Description du créneau (« Buvette »), facultative. */
  slotDescription: string | null
  /**
   * UUID de l'événement auquel appartient le créneau annulé.
   * Sert à construire `calendar_url` (route `/me/events/:uuid`) afin que le
   * destinataire puisse re-réserver directement depuis l'email.
   */
  eventId: string
  /**
   * Motif d'annulation optionnel saisi par l'admin via la modale de
   * suppression de créneau. Affiché entre les horaires et la ligne d'invitation
   * à reconsulter le calendrier. Absent (undefined / chaîne vide) côté
   * annulation par l'utilisateur lui-même (reservation.service.cancelBooking).
   */
  cancellationReason?: string
}

/**
 * Ligne facultative d'un bloc figé : `<strong>Motif :</strong> {texte échappé}`,
 * ou chaîne vide. Le moteur d'interpolation ne gère pas les blocs conditionnels :
 * le `<mj-text>` du squelette rend alors une cellule vide, visuellement acceptable.
 */
function labelledHtml(label: string, value: string | null | undefined): string {
  const trimmed = value?.trim()
  return trimmed ? `<strong>${label} :</strong> ${escapeUserText(trimmed)}` : ''
}

export const sendSlotCancellationEmail = async (
  data: SlotCancellationEmailData
): Promise<boolean> => {
  const { userEmail, userFirstName, userLastName, eventName, slotDate, slotTime, slotDescription, eventId, cancellationReason } = data

  const vars: VariablesPayload = {
    ...emailNameVariables(userFirstName, userLastName),
    event_name: eventName,
    slot_date: slotDate,
    slot_time: slotTime,
    slot_description: labelledHtml('Description', slotDescription),
    cancellation_reason: labelledHtml('Motif', cancellationReason),
    calendar_url: memberEventUrl(eventId),
  }

  let html: string
  let text: string
  try {
    const rendered = await renderEmail({
      templateKey: 'cancellation_confirmation',
      variables: vars,
    })
    html = rendered.html
    text = rendered.text
  } catch (err) {
    logRenderEmailFailure({ templateKey: 'cancellation_confirmation', error: err, recipient: userEmail })
    return false
  }

  const transporter = await getTransporter()
  if (!transporter) {
    console.error('[EmailService] No SMTP transport — slot cancellation not sent to', userEmail)
    return false
  }

  const from = await getFromAddress()
  const sent = await sendMailWithFallback(transporter, {
    from,
    to: userEmail,
    subject: await resolveSubject({ templateKey: 'cancellation_confirmation', vars }),
    text,
    html,
  })
  if (sent && process.env.NODE_ENV !== 'production') console.log('[EmailService] Slot cancellation email sent to %s', userEmail)
  return sent
}

export interface EventCancellationEmailData {
  email: string
  firstName: string
  eventName: string
  /** Créneaux à venir réservés par ce membre, déjà mis en forme. */
  slots: { date: string; time: string }[]
}

/** Prévient un inscrit que l'événement a été supprimé. false si l'envoi échoue, jamais levé. */
export const sendEventCancellationEmail = async (data: EventCancellationEmailData): Promise<boolean> => {
  let rendered: { html: string; text: string }
  try {
    rendered = await renderEventCancellationEmail(data)
  } catch (err) {
    logRenderEmailFailure({ templateKey: 'event_cancellation', error: err, recipient: data.email })
    return false
  }

  const transporter = await getTransporter()
  if (!transporter) {
    console.error('[EmailService] No SMTP transport — event cancellation not sent to', redactEmail(data.email))
    return false
  }

  return sendMailWithFallback(transporter, {
    from: await getFromAddress(),
    to: data.email,
    subject: capSubject(normalizeSubject(`Événement annulé - ${data.eventName}`)),
    text: rendered.text,
    html: rendered.html,
  })
}

/**
 * Données pour l'email de confirmation de réservation
 */
export interface ReservationEmailData {
  userEmail: string
  userFirstName: string | null | undefined
  userLastName?: string | null
  eventId: string
  eventName: string
  slotDate: string
  slotTime: string
  /** Description du créneau (« Buvette »), facultative : distingue deux créneaux aux mêmes horaires. */
  slotDescription: string | null
  /**
   * Créneau déjà terminé, saisi par un administrateur : durée comptée (« 3h »).
   * L'e-mail est alors `attendance_recorded`, il n'y a plus de réservation à gérer.
   */
  recordedDuration?: string
}

/**
 * Envoie un email de confirmation de réservation à un utilisateur
 * @param data - Données de la réservation (email utilisateur, nom, événement, date, horaire)
 * @returns true si envoyé, false sinon
 */
export const sendReservationEmail = async (
  data: ReservationEmailData
): Promise<boolean> => {
  const { userEmail, userFirstName, userLastName, eventId, eventName, slotDate, slotTime, slotDescription, recordedDuration } = data
  const templateKey: TemplateKey = recordedDuration ? 'attendance_recorded' : 'reservation_confirmation'

  const vars: VariablesPayload = {
    ...(recordedDuration && { slot_duration: recordedDuration }),
    ...emailNameVariables(userFirstName, userLastName),
    event_name: eventName,
    slot_date: slotDate,
    slot_time: slotTime,
    slot_description: labelledHtml('Description', slotDescription),
    calendar_url: memberEventUrl(eventId),
  }

  let html: string
  let text: string
  try {
    const rendered = await renderEmail({ templateKey, variables: vars })
    html = rendered.html
    text = rendered.text
  } catch (err) {
    logRenderEmailFailure({ templateKey, error: err, recipient: userEmail })
    return false
  }

  const transporter = await getTransporter()
  if (!transporter) {
    console.error('[EmailService] No SMTP transport — reservation email not sent to', userEmail)
    return false
  }

  const from = await getFromAddress()
  const sent = await sendMailWithFallback(transporter, {
    from,
    to: userEmail,
    subject: await resolveSubject({ templateKey, vars }),
    text,
    html,
  })
  if (sent && process.env.NODE_ENV !== 'production') console.log('[EmailService] %s email sent to %s', templateKey, userEmail)
  return sent
}

// ---------------------------------------------------------------------------
// sendUnregistrationEmail — confirmation de désinscription volontaire membre
// ---------------------------------------------------------------------------

export interface UnregistrationEmailData {
  userEmail: string
  userFirstName: string | null | undefined
  userLastName?: string | null
  eventName: string
  /** UUID de l'événement — route /me/events/:uuid (utilisé pour le CTA calendrier). */
  eventId: string
  slotDate: string
  slotTime: string
  /** Description du créneau (« Buvette »), facultative. */
  slotDescription: string | null
}

/**
 * Envoie un email de confirmation de désinscription au membre
 * @param data - Données de la désinscription (email utilisateur, nom, événement, date, horaire)
 * @returns true si envoyé, false sinon
 */
export const sendUnregistrationEmail = async (
  data: UnregistrationEmailData
): Promise<boolean> => {
  const { userEmail, userFirstName, userLastName, eventName, eventId, slotDate, slotTime, slotDescription } = data

  const vars: VariablesPayload = {
    ...emailNameVariables(userFirstName, userLastName),
    event_name: eventName,
    slot_date: slotDate,
    slot_time: slotTime,
    slot_description: labelledHtml('Description', slotDescription),
    calendar_url: memberEventUrl(eventId),
  }

  let html: string
  let text: string
  try {
    const rendered = await renderEmail({
      templateKey: 'unregistration_confirmation',
      variables: vars,
    })
    html = rendered.html
    text = rendered.text
  } catch (err) {
    logRenderEmailFailure({ templateKey: 'unregistration_confirmation', error: err, recipient: userEmail })
    return false
  }

  const transporter = await getTransporter()
  if (!transporter) {
    console.error('[EmailService] No SMTP transport — unregistration email not sent to', userEmail)
    return false
  }

  const from = await getFromAddress()
  const sent = await sendMailWithFallback(transporter, {
    from,
    to: userEmail,
    subject: await resolveSubject({ templateKey: 'unregistration_confirmation', vars }),
    text,
    html,
  })
  if (sent && process.env.NODE_ENV !== 'production') console.log('[EmailService] Unregistration confirmation email sent to %s', userEmail)
  return sent
}

// ---------------------------------------------------------------------------
// sendAttendanceEmail — absence marquée ou présence rétablie (heures & présences)
// ---------------------------------------------------------------------------

export interface AttendanceEmailData {
  /** `true` : absence enregistrée (`attendance_absent`) ; `false` : présence rétablie (`attendance_restored`). */
  absent: boolean
  userEmail: string
  userFirstName: string | null | undefined
  userLastName?: string | null
  eventName: string
  /** Déjà formaté en heure de l'organisation, par PostgreSQL (`orgSlotEmailDateSql`). */
  slotDate: string
  /** Déjà formaté en heure de l'organisation, par PostgreSQL (`orgSlotEmailTimeSql`). */
  slotTime: string
}

/**
 * Informe le membre d'une absence enregistrée à son nom, ou de son annulation.
 * Le bouton mène à son espace membre (`member_space_url`, posé au rendu), où
 * se lit son total d'heures : jamais le contexte administrateur, même si
 * l'inscrit est un administrateur (ce sont ses heures de membre qui changent).
 *
 * @returns true si envoyé, false sinon (échec journalisé, jamais levé pour un
 *   rendu ou un transport en échec).
 */
export const sendAttendanceEmail = async (data: AttendanceEmailData): Promise<boolean> => {
  const { absent, userEmail, userFirstName, userLastName, eventName, slotDate, slotTime } = data
  const templateKey: TemplateKey = absent ? 'attendance_absent' : 'attendance_restored'

  const vars: VariablesPayload = {
    ...emailNameVariables(userFirstName, userLastName),
    event_name: eventName,
    slot_date: slotDate,
    slot_time: slotTime,
    // Plus employé par le bouton d'usine ({{member_space_url}}), mais proposé
    // jusqu'à 29.10 : une accroche ou une signature personnalisée peut le contenir.
    login_url: `${frontendBaseUrl()}/login`,
  }

  let html: string
  let text: string
  try {
    const rendered = await renderEmail({ templateKey, variables: vars })
    html = rendered.html
    text = rendered.text
  } catch (err) {
    logRenderEmailFailure({ templateKey, error: err, recipient: userEmail })
    return false
  }

  const transporter = await getTransporter()
  if (!transporter) {
    console.error('[EmailService] No SMTP transport — attendance email not sent to', redactEmail(userEmail))
    return false
  }

  const from = await getFromAddress()
  const sent = await sendMailWithFallback(transporter, {
    from,
    to: userEmail,
    subject: await resolveSubject({ templateKey, vars }),
    text,
    html,
  })
  if (sent && process.env.NODE_ENV !== 'production') console.log('[EmailService] %s email sent to %s', templateKey, userEmail)
  return sent
}

// ---------------------------------------------------------------------------
// sendHourEntryReviewEmail — heure déclarée refusée par un administrateur, ou
// validée après un refus
// ---------------------------------------------------------------------------

export interface HourEntryReviewEmailData {
  userEmail: string
  userFirstName: string
  userLastName: string | null
  startTime: Date
  endTime: Date
  /** `null` quand l'organisation n'a qu'un type d'heures : il n'est nommé nulle part. */
  hourTypeName: string | null
  /** Motif du refus, texte brut à plusieurs lignes ; `null` : l'heure refusée est maintenant validée. */
  reason: string | null
}

/**
 * Informe le membre du refus d'une heure déclarée, avec le motif, ou de sa
 * validation après un refus. Jamais le nom de l'administrateur (AD-8), ni
 * l'événement : une déclaration peut n'en avoir aucun.
 *
 * @returns true si envoyé, false sinon (échec journalisé, jamais levé pour un
 *   rendu ou un transport en échec).
 */
export const sendHourEntryReviewEmail = async (data: HourEntryReviewEmailData): Promise<boolean> => {
  const { userEmail, userFirstName, userLastName, startTime, endTime, hourTypeName, reason } = data
  const templateKey: TemplateKey = reason === null ? 'hour_entry_restored' : 'hour_entry_rejected'

  const vars: VariablesPayload = {
    ...emailNameVariables(userFirstName, userLastName),
    slot_date: formatSlotEmailDate(startTime, endTime),
    slot_time: formatSlotEmailTime(startTime, endTime),
    slot_duration: formatSlotEmailDuration(startTime, endTime),
    hour_type_name: labelledHtml('Type', hourTypeName),
    ...(reason !== null && { rejection_reason: labelledHtml('Motif', reason) }),
  }

  let html: string
  let text: string
  try {
    const rendered = await renderEmail({ templateKey, variables: vars })
    html = rendered.html
    text = rendered.text
  } catch (err) {
    logRenderEmailFailure({ templateKey, error: err, recipient: userEmail })
    return false
  }

  const transporter = await getTransporter()
  if (!transporter) {
    console.error('[EmailService] No SMTP transport — hour entry review not sent to', redactEmail(userEmail))
    return false
  }

  return sendMailWithFallback(transporter, {
    from: await getFromAddress(),
    to: userEmail,
    subject: await resolveSubject({ templateKey, vars }),
    text,
    html,
  })
}

// ---------------------------------------------------------------------------
// sendFeedbackAcknowledgementEmail — accusé de réception d'un signalement
// ---------------------------------------------------------------------------

export interface FeedbackAcknowledgementEmailData {
  userEmail: string
  userFirstName: string
  /** Libellé du type, tel que l'utilisateur l'a choisi dans la fenêtre. */
  typeLabel: string
  message: string
  /** Copie transmise à l'équipe TimePick : l'e-mail le dit. */
  forwarded: boolean
}

/**
 * Envoie à l'auteur d'un signalement la copie de son message.
 *
 * @returns true si envoyé, false sinon (échec journalisé, jamais levé : le
 *   signalement est déjà enregistré, l'échec de l'e-mail ne le défait pas).
 */
export const sendFeedbackAcknowledgementEmail = async (data: FeedbackAcknowledgementEmailData): Promise<boolean> => {
  let rendered: { html: string; text: string }
  try {
    rendered = await renderFeedbackAcknowledgementEmail({
      firstName: data.userFirstName,
      typeLabel: data.typeLabel,
      message: data.message,
      forwarded: data.forwarded,
    })
  } catch (err) {
    logRenderEmailFailure({ templateKey: 'feedback_acknowledgement', error: err, recipient: data.userEmail })
    return false
  }

  const transporter = await getTransporter()
  if (!transporter) {
    console.error('[EmailService] No SMTP transport — feedback acknowledgement not sent to', redactEmail(data.userEmail))
    return false
  }

  return sendMailWithFallback(transporter, {
    from: await getFromAddress(),
    to: data.userEmail,
    subject: 'Nous avons bien reçu votre message',
    text: rendered.text,
    html: rendered.html,
  })
}

// ---------------------------------------------------------------------------
// buildPreviewVariables + sendTemplateTestEmail (admin preview / test-send)
// — variables réalistes, jamais les stubs healthcheck.
// ---------------------------------------------------------------------------

/**
 * Variables de DÉMONSTRATION pour l'aperçu admin et l'email de test. Valeurs
 * réalistes (jamais le stub `HEALTHCHECK_STUB_VARIABLES`, réservé au
 * healthcheck de boot). Quand un événement est fourni, son nom/description
 * RÉELS sont superposés ; le reste (lien magique, dates, destinataire) reste
 * démo car intrinsèquement par-destinataire/token. Pure : aucun accès DB — les
 * contrôleurs résolvent l'événement et passent name/description.
 */
export function buildPreviewVariables(overrides?: {
  eventName?: string
  eventDescription?: string
  isAdmin?: boolean
}): VariablesPayload {
  // Créneau de démo dans 7 jours, de 12:00 à 14:00 UTC (13h/14h à Paris selon
  // la saison) : toujours en journée, donc sur un seul jour, quelle que soit
  // l'heure d'ouverture de l'aperçu.
  const inSevenDays = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
  const demoDate = new Date(Date.UTC(inSevenDays.getUTCFullYear(), inSevenDays.getUTCMonth(), inSevenDays.getUTCDate(), 12))
  const demoEnd = new Date(demoDate.getTime() + 2 * 60 * 60 * 1000)
  const base = frontendBaseUrl()
  return {
    ...emailNameVariables('Camille', 'Martin'),
    event_name: overrides?.eventName ?? 'Réunion de présentation',
    event_description:
      overrides?.eventDescription ??
      "Présentation du projet et échanges autour d'un café.",
    is_admin: overrides?.isAdmin ? 'true' : 'false',
    magic_link: overrides?.isAdmin ? withAdminCtx(`${base}/login`) : `${base}/login`,
    login_url: overrides?.isAdmin ? withAdminCtx(`${base}/login`) : `${base}/login`,
    calendar_url: `${base}/me`,
    expiration_date: formatOrgLongDateTime(demoDate),
    slot_date: formatSlotEmailDate(demoDate, demoEnd),
    slot_time: formatSlotEmailTime(demoDate, demoEnd),
    cancellation_reason: 'Indisponibilité de dernière minute',
    slot_description: labelledHtml('Description', 'Accueil des participants'),
    slot_duration: formatSlotEmailDuration(demoDate, demoEnd),
    hour_type_name: labelledHtml('Type', 'Bénévolat'),
    rejection_reason: labelledHtml('Motif', "L'horaire ne correspond pas à la feuille de présence."),
    // changes_blocks volontairement omis : seul slot_modification l'utilise, et
    // ce template est inatteignable via aperçu/test-send (rejeté en validation).
  }
}

export type TestSendResult =
  | { ok: true }
  | { ok: false; reason: 'no_transport' | 'send_failed' | 'template_not_found' }

/**
 * Rend le template demandé avec les variables de démonstration et l'envoie à
 * `to` via le transport configuré. Ne lève jamais pour les modes d'échec
 * attendus : retourne un résultat discriminé que le contrôleur mappe en HTTP.
 */
export const sendTemplateTestEmail = async (params: {
  templateKey: TemplateKey
  eventId?: string
  to: string
  eventName?: string
  eventDescription?: string
  isAdmin?: boolean
}): Promise<TestSendResult> => {
  const vars = buildPreviewVariables({
    eventName: params.eventName,
    eventDescription: params.eventDescription,
    isAdmin: params.isAdmin,
  })
  let rendered: { html: string; text: string }
  try {
    rendered = await renderEmail({
      templateKey: params.templateKey,
      eventId: params.eventId,
      variables: vars,
    })
  } catch (error) {
    if (error instanceof TemplateNotFoundError) {
      return { ok: false, reason: 'template_not_found' }
    }
    throw error
  }

  const transporter = await getTransporter()
  if (!transporter) {
    return { ok: false, reason: 'no_transport' }
  }

  const from = await getFromAddress()
  const sent = await sendMailWithFallback(transporter, {
    from,
    to: params.to,
    subject: `[Test TimePick] ${await resolveSubject({
      templateKey: params.templateKey,
      eventId: params.eventId,
      vars,
    })}`,
    text: rendered.text,
    html: rendered.html,
  })
  return sent ? { ok: true } : { ok: false, reason: 'send_failed' }
}

// ---------------------------------------------------------------------------
// Notification de modification de créneau
// ---------------------------------------------------------------------------

/**
 * Envoie un email de modification de créneau à tous les inscrits.
 * Construit les blocs de changements une seule fois ; rendu per-recipient
 * (user_first_name varie) via Promise.allSettled.
 */
export async function sendSlotModificationEmail(
  recipients: Array<{ email: string; firstName: string; lastName?: string | null }>,
  slot: { id: string; eventName: string; eventId: string },
  diff: SlotDiff,
): Promise<{ notified: number; failed: number }> {
  // 1. Assembler changes_blocks une seule fois (indépendant du destinataire)
  const blocks: string[] = []

  if (diff.fields.includes('start_time') || diff.fields.includes('end_time')) {
    const oldDate = formatSlotEmailDate(diff.before.start_time, diff.before.end_time)
    const oldTime = formatSlotEmailTime(diff.before.start_time, diff.before.end_time)
    const newDate = formatSlotEmailDate(diff.after.start_time, diff.after.end_time)
    const newTime = formatSlotEmailTime(diff.after.start_time, diff.after.end_time)
    blocks.push(
      `<p style="margin:0 0 8px 0;font-weight:bold;">Nouvel horaire</p>` +
      `<p style="margin:0 0 4px 0;color:#666666;">Avant : ${oldDate} · ${oldTime}</p>` +
      `<p style="margin:0 0 16px 0;">Après : ${newDate} · ${newTime}</p>`,
    )
  } else {
    // Horaire inchangé : il dit au membre de quel créneau il s'agit.
    const { start_time, end_time } = diff.after
    blocks.push(
      `<p style="margin:0 0 4px 0;"><strong>Date :</strong> ${formatSlotEmailDate(start_time, end_time)}</p>` +
      `<p style="margin:0 0 16px 0;"><strong>Horaires :</strong> ${formatSlotEmailTime(start_time, end_time)}</p>`,
    )
  }

  if (diff.fields.includes('description')) {
    const description = diff.after.description?.trim()
    blocks.push(
      description
        ? `<p style="margin:0 0 8px 0;font-weight:bold;">Nouvelle description</p>` +
          `<p style="margin:0 0 16px 0;">${escapeUserText(description)}</p>`
        : `<p style="margin:0 0 16px 0;font-weight:bold;">La description a été retirée.</p>`,
    )
  }

  const changesBlocks = blocks.join('')

  // 2. URL absolue du calendrier de l'événement (route /me/events/:uuid)
  const calendarUrl = memberEventUrl(slot.eventId)

  // 3. Transport unique — court-circuit si indisponible
  const transporter = await getTransporter()
  if (!transporter) {
    console.error('[EmailService] No SMTP transport — slot modification not sent', { slotId: slot.id, recipients: recipients.length })
    return { notified: 0, failed: recipients.length }
  }
  const from = await getFromAddress()

  // Surcharges lues UNE fois : elles ne dépendent pas du destinataire, alors que
  // les variables si. `slot_modification` n'a aucune surface d'édition (exclu du
  // schéma de param, donc ni GET ni PATCH), donc la lecture ramène toujours
  // NULL — on la fait quand même, une seule fois, pour que ce modèle marche le
  // jour où il gagne un sous-onglet, plutôt qu'un appel oublié à corriger.
  const subjectOverrides = await loadSubjectOverrides('slot_modification')

  // 4. Rendu + envoi parallèle ; rendu par destinataire car user_first_name varie
  const results = await Promise.allSettled(
    recipients.map(async (r) => {
      const vars: VariablesPayload = {
        ...emailNameVariables(r.firstName, r.lastName),
        event_name: slot.eventName,
        changes_blocks: changesBlocks,
        calendar_url: calendarUrl,
      }
      let rendered: { html: string; text: string }
      try {
        rendered = await renderEmail({ templateKey: 'slot_modification', variables: vars })
      } catch (error) {
        logRenderEmailFailure({ templateKey: 'slot_modification', slotId: slot.id, error, recipient: r.email })
        return false
      }
      return sendMailWithFallback(transporter, {
        from,
        to: r.email,
        subject: resolveSubjectFrom(subjectOverrides, { templateKey: 'slot_modification', vars }),
        text: rendered.text,
        html: rendered.html,
      })
    }),
  )

  // 5. Comptage : notified = fulfilled true ; failed = rejected + fulfilled false
  let notified = 0
  let failed = 0
  for (const result of results) {
    if (result.status === 'fulfilled' && result.value === true) {
      notified++
    } else {
      if (result.status === 'rejected') {
        console.error('[EmailService] slot modification recipient rejected:', { slotId: slot.id, reason: result.reason instanceof Error ? result.reason.message : String(result.reason) })
      }
      failed++
    }
  }
  return { notified, failed }
}

// ---------------------------------------------------------------------------
// Email de test SMTP — rend la coque brandée puis délègue au transport ad-hoc
// (le transport reste ad-hoc car il teste une config arbitraire non
// sauvegardée, notamment durant le wizard de setup).
// ---------------------------------------------------------------------------

/**
 * Rend le corps brandé de l'email de test SMTP (via renderSmtpTestEmail),
 * puis l'envoie à `recipient` via le transport ad-hoc sendSmtpTest.
 * @returns { success, message } — ne lève jamais (propage le contrat de sendSmtpTest).
 */
export async function sendBrandedSmtpTest(
  params: SmtpTestParams,
  recipient: string,
): Promise<{ success: boolean; message: string }> {
  let body: { html: string; text: string }
  try {
    body = await renderSmtpTestEmail()
  } catch (err) {
    // Le diagnostic SMTP ne doit JAMAIS 500 sur un échec du pipeline de rendu
    // (row invitation absente, brand corrompue, DB down, MJML invalide) — avant
    // ce diff le corps était statique et indépendant de la DB email. On renvoie
    // { success: false, message } pour honorer le contrat « ne lève jamais ».
    return {
      success: false,
      message: `Erreur de rendu de l'e-mail de test: ${err instanceof Error ? err.message : 'erreur inconnue'}`,
    }
  }
  return sendSmtpTest(params, recipient, body)
}

/**
 * Rend le corps brandé de l'email de test provider (Resend), puis l'envoie à
 * `recipient` via le transport ad-hoc sendProviderTest. Miroir exact de
 * sendBrandedSmtpTest pour le transport HTTP — même contrat « ne lève
 * jamais », même message d'erreur de rendu.
 * @returns { success, message } — ne lève jamais (propage le contrat de sendProviderTest).
 */
export async function sendBrandedProviderTest(
  params: ProviderTestParams,
  recipient: string,
): Promise<{ success: boolean; message: string }> {
  let body: { html: string; text: string }
  try {
    body = await renderSmtpTestEmail()
  } catch (err) {
    return {
      success: false,
      message: `Erreur de rendu de l'e-mail de test: ${err instanceof Error ? err.message : 'erreur inconnue'}`,
    }
  }
  return sendProviderTest(params, recipient, body)
}
