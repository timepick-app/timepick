import nodemailer from 'nodemailer'
import type { Pool } from 'pg'
import type { MailConfig } from './config'
import type { Payload } from './payload'

/** Alerte par e-mail : nombre et provenance des nouveaux retours, jamais leur contenu. */

const TIMEOUT_MS = 20_000
const LOCAL_SMTP = /^smtp:\/\/(localhost|127\.0\.0\.1)(:|$)/

export interface Mail {
  subject: string
  text: string
}
export type SendMail = (mail: Mail) => Promise<void>

export function createMailer({ smtpUrl, from, to }: MailConfig): SendMail {
  const transport = nodemailer.createTransport({
    url: smtpUrl,
    // Sans chiffrement, aucun envoi ; exception pour un serveur d'essai local.
    requireTLS: !LOCAL_SMTP.test(smtpUrl),
    connectionTimeout: TIMEOUT_MS,
    greetingTimeout: TIMEOUT_MS,
    socketTimeout: TIMEOUT_MS,
  })
  return async (mail) => {
    await transport.sendMail({ from, to, ...mail })
  }
}

interface NewMessages {
  label: string
  type: Payload['type']
  count: number
}

const NAMES = { bug: ['nouveau problème', 'nouveaux problèmes'], idea: ['nouvelle idée', 'nouvelles idées'] } as const

export function buildAlert(rows: NewMessages[], publicUrl: string): Mail {
  const lines = rows.map(({ label, type, count }) => `${count} ${NAMES[type][count > 1 ? 1 : 0]}, installation ${label}`)
  const total = rows.reduce((sum, { count }) => sum + count, 0)
  return {
    subject: `TimePick : ${rows.length === 1 ? lines[0] : `${total} nouveaux retours`}`,
    text: `${lines.join('\n')}\n\nLire : ${publicUrl}/\n`,
  }
}

/**
 * Envoie au plus une alerte par quart d'heure, pour tous les retours arrivés
 * depuis la précédente. L'essai est réservé avant l'envoi et les retours sont
 * marqués après : aucune transaction n'attend le serveur d'e-mail, et une
 * alerte non partie est refaite un quart d'heure plus tard.
 */
export async function sendDueAlert(pool: Pool, send: SendMail, publicUrl: string): Promise<boolean> {
  const { rows } = await pool.query<{ installation_id: string; feedback_id: string; label: string; type: Payload['type'] }>(
    `WITH turn AS (
       UPDATE settings SET last_alert_at = now()
        WHERE COALESCE(last_alert_at < now() - interval '15 minutes', true)
          AND EXISTS (SELECT 1 FROM messages WHERE alerted_at IS NULL)
       RETURNING id
     )
     SELECT m.installation_id, m.feedback_id, i.label, m.type
       FROM turn, messages m JOIN installations i ON i.id = m.installation_id
      WHERE m.alerted_at IS NULL ORDER BY i.label, m.type`,
  )
  if (rows.length === 0) return false
  const groups = new Map<string, NewMessages>()
  for (const { label, type } of rows) {
    const key = `${label} ${type}`
    const group = groups.get(key) ?? { label, type, count: 0 }
    group.count += 1
    groups.set(key, group)
  }
  await send(buildAlert([...groups.values()], publicUrl))
  await pool.query(
    `UPDATE messages SET alerted_at = now()
      WHERE (installation_id, feedback_id) IN (SELECT * FROM unnest($1::uuid[], $2::uuid[]))`,
    [rows.map((row) => row.installation_id), rows.map((row) => row.feedback_id)],
  )
  return true
}

/** Une alerte due depuis plus d'une heure : les e-mails ne partent plus. */
export async function alertsAreLate(pool: Pool): Promise<boolean> {
  const { rows } = await pool.query<{ late: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM messages WHERE alerted_at IS NULL AND created_at < now() - interval '1 hour') AS late`,
  )
  return rows[0].late
}
