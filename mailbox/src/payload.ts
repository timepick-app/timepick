import { z } from 'zod'

/**
 * Corps de `PUT /v1/feedback/:feedbackId`. Format FIGÉ : des installations de
 * toutes versions l'utilisent. Un nouveau champ passe par une `/v2`, jamais par
 * un ajout ici. D'où l'absence de dépendance aux types de l'application.
 */

/** Sans query string ni fragment (un lien magique y porterait son jeton). */
const pathLike = z.string().transform((value) => value.replace(/[?#][\s\S]*$/, '').slice(0, 512))
const truncated = (max: number) => z.string().transform((value) => value.slice(0, max))
const instant = z.iso.datetime({ offset: true })
/** Seule date rangée en `TIMESTAMPTZ`, qui refuse l'an 0 et un décalage de plus de 15 heures. */
const receivedInstant = instant.regex(/^20.*(?:Z|[+-](?:0\d|1[0-4]):?[0-5]\d)$/)

const recentErrorSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.enum(['react', 'window', 'unhandledrejection']),
    message: truncated(300),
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

export const payloadSchema = z.strictObject({
  type: z.enum(['bug', 'idea']),
  message: z
    .string()
    // Saut de ligne Windows ramené à `\n` avant le contrôle des caractères.
    .transform((value) => value.replace(/\r\n?/g, '\n'))
    .pipe(
      z
        .string()
        .trim()
        .min(1)
        .max(5000)
        // Caractères de contrôle refusés, sauf le saut de ligne et la tabulation.
        .regex(/^(?:[^\p{Cc}]|[\n\t])*$/u),
    ),
  receivedAt: receivedInstant,
  context: z.strictObject({
    role: z.enum(['user', 'admin']),
    appVersion: z.string().max(32),
    path: pathLike,
    eventId: z.uuid().nullable().optional(),
    viewport: z.strictObject({
      width: z.number().int().min(0).max(100_000),
      height: z.number().int().min(0).max(100_000),
    }),
    userAgent: truncated(512),
    language: z.string().max(35),
    timeZone: z.string().max(64),
    clientTime: instant,
    sentryEventId: z.string().regex(/^[0-9a-f]{32}$/).nullable().optional(),
    recentErrors: z.array(recentErrorSchema).max(10),
  }),
})

export type Payload = z.infer<typeof payloadSchema>
