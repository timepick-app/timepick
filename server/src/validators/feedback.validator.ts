import { z } from 'zod'
import { FEEDBACK_MESSAGE_MAX, FEEDBACK_RECENT_ERRORS_MAX, FEEDBACK_STATUSES, FEEDBACK_TYPES } from '@timepick/shared'

/** Borne des chaînes libres du contexte (chemin, URL d'API, user agent). */
const CONTEXT_STRING_MAX = 512
/** Borne du message d'une erreur récente. */
const RECENT_ERROR_MESSAGE_MAX = 300

/**
 * Retire query string et fragment : le lien magique (`/login?token=…`) et
 * certaines routes d'admin (`?email=…`) y portent des secrets ou des données
 * personnelles. Le client les retire déjà ; le serveur ne s'y fie pas, et
 * nettoie plutôt que refuser pour ne jamais faire perdre son message à
 * l'utilisateur sur une erreur du client.
 */
const pathLike = z.string().transform((value) => value.replace(/[?#][\s\S]*$/, '').slice(0, CONTEXT_STRING_MAX))

const instant = z.iso.datetime({ offset: true })

const recentErrorSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.enum(['react', 'window', 'unhandledrejection']),
    // Tronqué plutôt que refusé : une erreur longue ne fait pas perdre le signalement.
    message: z.string().transform((value) => value.slice(0, RECENT_ERROR_MESSAGE_MAX)),
    at: instant,
  }),
  z.strictObject({
    kind: z.literal('api'),
    method: z.string().max(10),
    url: pathLike,
    status: z.number().int().min(0).max(999).nullable(),
    code: z.string().max(64).nullable(),
    at: instant,
  }),
])

/**
 * Contexte joint automatiquement par la fenêtre de signalement : liste fermée
 * de clés, chaînes bornées. Le rôle n'en fait pas partie : le serveur le lit
 * dans la session, jamais dans le corps.
 */
const feedbackContextSchema = z.strictObject({
  appVersion: z.string().max(32),
  path: pathLike,
  eventId: z.uuid().nullable().optional(),
  viewport: z.strictObject({
    width: z.number().int().min(0).max(100_000),
    height: z.number().int().min(0).max(100_000),
  }),
  // Tronqué plutôt que refusé : l'utilisateur ne le saisit pas et ne peut pas le corriger.
  userAgent: z.string().transform((value) => value.slice(0, CONTEXT_STRING_MAX)),
  language: z.string().max(35),
  timeZone: z.string().max(64),
  clientTime: instant,
  sentryEventId: z.string().regex(/^[0-9a-f]{32}$/).nullable().optional(),
  recentErrors: z.array(recentErrorSchema).max(FEEDBACK_RECENT_ERRORS_MAX),
})

/**
 * Corps de `POST /api/me/feedback`. `strictObject` : l'auteur (ou toute clé
 * inconnue) ne vient jamais du corps.
 */
export const feedbackInputSchema = z.strictObject({
  type: z.enum(FEEDBACK_TYPES, 'Type de signalement invalide'),
  message: z
    .string()
    // Saut de ligne Windows ramené à `\n` avant le contrôle des caractères.
    .transform((value) => value.replace(/\r\n?/g, '\n'))
    .pipe(
      z
        .string()
        .trim()
        .min(1, 'Le message est vide')
        .max(FEEDBACK_MESSAGE_MAX, `Le message ne peut pas dépasser ${FEEDBACK_MESSAGE_MAX} caractères`)
        // Caractères de contrôle refusés, sauf le saut de ligne et la tabulation.
        .regex(/^(?:[^\p{Cc}]|[\n\t])*$/u, 'Le message contient un caractère non autorisé'),
    ),
  context: feedbackContextSchema,
  /**
   * La fenêtre annonçait la transmission à l'équipe TimePick. Absent ⇒ non
   * annoncée : le message reste dans l'organisation, comme son auteur l'a lu.
   */
  forwardingAnnounced: z.boolean().default(false),
})

export type ParsedFeedbackInput = z.infer<typeof feedbackInputSchema>

/** Corps de `PATCH /api/admin/feedback/:id`. */
export const feedbackStatusSchema = z.strictObject({
  status: z.enum(FEEDBACK_STATUSES, 'Statut invalide'),
})
