import {
  ERROR_CODES,
  SHARING_PURPOSES,
  SHARING_VERSIONS,
  type SharingPurpose,
  type SharingTransmission,
} from '@timepick/shared'
import { readSentryEnv } from '../config/sentry'
import type { PoolClient } from '../db/pool'
import { ADVISORY_LOCKS } from '../db/advisory-locks'
import { withTransaction } from '../db'
import { ConflictError } from '../errors/ConflictError'
import type { ParsedSharingAnswers } from '../validators/sharing.validator'
import { listUnerasableFeedbackIds } from './feedback-erasure.service'
import { disableWithdrawn, inBackground, readTransmission, sweepMailbox } from './feedback-forward.service'

/** Accord de l'administrateur : « Aider à améliorer TimePick ». */

interface AnswerRow {
  purpose: SharingPurpose
  granted: boolean
  version: number
  answered_at: Date
  answered_by: { first_name: string; last_name: string | null } | null
}

/** En snake_case : `snakeToCamelMiddleware` la convertit à la réponse (contrat `SharingSettings`). */
interface SharingSettingsRow {
  choices: Array<{
    purpose: SharingPurpose
    current_version: number
    answer: Omit<AnswerRow, 'purpose'> | null
    transmission: SharingTransmission
  }>
  errors_to_operator: boolean
  unerasable_feedback_ids: string[]
}

async function readAnswers(client: PoolClient): Promise<Map<SharingPurpose, Omit<AnswerRow, 'purpose'>>> {
  const { rows } = await client.query<AnswerRow>(
    `SELECT DISTINCT ON (c.purpose) c.purpose, c.granted, c.version, c.answered_at,
            CASE WHEN u.id IS NOT NULL
                 THEN json_build_object('first_name', u.first_name, 'last_name', u.last_name) END AS answered_by
       FROM sharing_consents c
       LEFT JOIN users u ON u.id = c.answered_by
      ORDER BY c.purpose, c.id DESC`,
  )
  return new Map(rows.map(({ purpose, ...answer }) => [purpose, answer]))
}

export async function getSharingSettings(): Promise<SharingSettingsRow> {
  const errorsToOperator = readSentryEnv().dsn !== undefined
  const choices = await withTransaction(async (client) => {
    const answers = await readAnswers(client)
    const rows: SharingSettingsRow['choices'] = []
    for (const purpose of SHARING_PURPOSES) {
      if (purpose === 'errors' && errorsToOperator) continue
      rows.push({
        purpose,
        current_version: SHARING_VERSIONS[purpose],
        answer: answers.get(purpose) ?? null,
        transmission: await readTransmission(client, purpose),
      })
    }
    return rows
  })
  return { choices, errors_to_operator: errorsToOperator, unerasable_feedback_ids: await listUnerasableFeedbackIds() }
}

/**
 * Enregistre les choix présentés, et eux seuls. Un refus arrête les envois dans
 * la même transaction ; un accord lance l'inscription sans l'attendre.
 */
export async function answerSharing(adminId: string, input: ParsedSharingAnswers): Promise<SharingSettingsRow> {
  const answers = SHARING_PURPOSES.flatMap((purpose) => {
    const answer = input.answers[purpose]
    return answer ? [{ purpose, ...answer }] : []
  })
  if (answers.some(({ purpose, version }) => version !== SHARING_VERSIONS[purpose])) {
    throw new ConflictError(
      "Le texte a changé depuis son affichage : votre choix n'a pas été enregistré. Rechargez la page pour lire la nouvelle version.",
      ERROR_CODES.SHARING_VERSION_OUTDATED,
    )
  }
  await withTransaction(async (client) => {
    await client.query('SELECT pg_advisory_xact_lock($1)', [ADVISORY_LOCKS.SHARING_CONSENT])
    if (input.origin === 'screen') {
      const existing = await readAnswers(client)
      if (answers.some(({ purpose, version }) => (existing.get(purpose)?.version ?? 0) >= version)) {
        throw new ConflictError(
          "Un autre administrateur vient de répondre : sa réponse est gardée. Vous pouvez la modifier dans Paramètres › Organisation.",
          ERROR_CODES.SHARING_ALREADY_ANSWERED,
        )
      }
    }
    for (const { purpose, version, granted } of answers) {
      await client.query(
        'INSERT INTO sharing_consents (purpose, version, granted, answered_by) VALUES ($1, $2, $3, $4)',
        [purpose, version, granted, adminId],
      )
    }
    await disableWithdrawn(client)
  })
  if (answers.some(({ granted }) => granted)) inBackground(sweepMailbox())
  return getSharingSettings()
}
