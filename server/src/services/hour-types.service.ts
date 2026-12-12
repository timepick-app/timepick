import { ERROR_CODES, type HourTypeColor, type HourTypeInput, type HourTypeUsage } from '@timepick/shared'
import type { PoolClient } from 'pg'
import { query, withTransaction } from '../db'
import { ConflictError } from '../errors/ConflictError'
import { NotFoundError } from '../errors/NotFoundError'
import { ValidationError } from '../errors/ValidationError'

/**
 * Types d'heures (AD-1). Seul service à écrire `hour_types` et à réaffecter le
 * type des événements, des créneaux et des heures déclarées lors d'une suppression.
 *
 * Invariants : au moins un type ; exactement un type par défaut (contrainte
 * d'exclusion + `default_hour_type_id()` en DEFAULT de `events.hour_type_id`).
 */

/** Ligne DB (snake_case) ; le middleware global produit le wire `HourType`. */
export interface HourTypeRow {
  id: string
  name: string
  code: string
  color: HourTypeColor
  is_default: boolean
}

/** Ligne de la liste admin : le type et ses volumes (wire `AdminHourType`). */
export interface AdminHourTypeRow extends HourTypeRow {
  usage: HourTypeUsage
}

const COLUMNS = 'id, name, code, color, is_default'

/** Volumes d'un type `t`. */
const USAGE_SQL = `
  (SELECT COUNT(*)::int FROM events e WHERE e.hour_type_id = t.id) AS events,
  (SELECT COUNT(*)::int FROM slots s WHERE s.hour_type_id = t.id) AS slots,
  (SELECT COUNT(*)::int FROM hour_entries he WHERE he.hour_type_id = t.id) AS entries
`

export const hourTypeNotFound = (): NotFoundError =>
  new NotFoundError(
    "Ce type d'heures n'existe plus : il a peut-être été supprimé par un autre administrateur. Vérifiez la liste des types avant de réessayer.",
    ERROR_CODES.HOUR_TYPE_NOT_FOUND,
  )

/**
 * Clé étrangère vers un type inexistant à l'écriture d'un événement ou d'un
 * créneau : l'appelant la traduit en `hourTypeNotFound()` (404). La contrainte
 * fait foi, sans lecture préalable susceptible de course.
 */
export function isUnknownHourType(error: unknown): boolean {
  const pgError = error as { code?: string; constraint?: string }
  return (
    pgError.code === '23503' &&
    (pgError.constraint === 'fk_events_hour_type' || pgError.constraint === 'fk_slots_hour_type')
  )
}

const nameTaken = (): ConflictError =>
  new ConflictError("Ce nom est déjà utilisé par un autre type d'heures.", ERROR_CODES.HOUR_TYPE_NAME_TAKEN)

const codeTaken = (): ConflictError =>
  new ConflictError("Ce code court est déjà utilisé par un autre type d'heures.", ERROR_CODES.HOUR_TYPE_CODE_TAKEN)

/** Violation d'un index unique : nom ⇒ `HOUR_TYPE_NAME_TAKEN`, code ⇒ `HOUR_TYPE_CODE_TAKEN`. */
function uniqueViolation(error: unknown): ConflictError | null {
  const pgError = error as { code?: string; constraint?: string }
  if (pgError.code !== '23505') return null
  if (pgError.constraint === 'idx_hour_types_name_unique') return nameTaken()
  if (pgError.constraint === 'idx_hour_types_code_unique') return codeTaken()
  return null
}

/** Tous les types et leurs volumes, dans l'ordre `position, created_at`. */
export async function list(): Promise<AdminHourTypeRow[]> {
  const result = await query<HourTypeRow & HourTypeUsage>(
    `SELECT ${COLUMNS}, ${USAGE_SQL}
       FROM hour_types t
      ORDER BY position, created_at`,
  )
  return result.rows.map(({ events, slots, entries, ...type }) => ({ ...type, usage: { events, slots, entries } }))
}

/** Tous les types, sans volumes, dans l'ordre `position, created_at` (AD-5). */
export async function listTypes(): Promise<HourTypeRow[]> {
  const result = await query<HourTypeRow>(`SELECT ${COLUMNS} FROM hour_types ORDER BY position, created_at`)
  return result.rows
}

export async function create(input: HourTypeInput): Promise<HourTypeRow> {
  try {
    const result = await query<HourTypeRow>(
      `INSERT INTO hour_types (name, code, color, position)
       VALUES ($1, $2, $3, (SELECT COALESCE(MAX(position), -1) + 1 FROM hour_types))
       RETURNING ${COLUMNS}`,
      [input.name, input.code, input.color],
    )
    return result.rows[0]
  } catch (error) {
    throw uniqueViolation(error) ?? error
  }
}

/** Renommer, changer le code ou la couleur ne change aucun chiffre. */
export async function update(id: string, input: HourTypeInput): Promise<HourTypeRow> {
  try {
    const result = await query<HourTypeRow>(
      `UPDATE hour_types SET name = $2, code = $3, color = $4 WHERE id = $1 RETURNING ${COLUMNS}`,
      [id, input.name, input.code, input.color],
    )
    if (result.rowCount === 0) throw hourTypeNotFound()
    return result.rows[0]
  } catch (error) {
    throw uniqueViolation(error) ?? error
  }
}

/**
 * Désigne le type par défaut en UNE instruction : l'ancien et le nouveau
 * basculent ensemble (contrainte d'exclusion différable vérifiée en fin
 * d'instruction). La garde `EXISTS` empêche un identifiant inconnu de retirer
 * le défaut sans en poser un autre.
 */
export async function setDefault(id: string): Promise<HourTypeRow> {
  const result = await query<HourTypeRow>(
    `UPDATE hour_types
        SET is_default = (id = $1)
      WHERE EXISTS (SELECT 1 FROM hour_types WHERE id = $1)
      RETURNING ${COLUMNS}`,
    [id],
  )
  const designated = result.rows.find((row) => row.id === id)
  if (!designated) throw hourTypeNotFound()
  return designated
}

/** Volumes d'un type ; dans la transaction de suppression quand `client` est fourni. */
export async function getUsage(id: string, client?: PoolClient): Promise<HourTypeUsage> {
  const sql = `SELECT ${USAGE_SQL} FROM hour_types t WHERE t.id = $1`
  const result = client ? await client.query<HourTypeUsage>(sql, [id]) : await query<HourTypeUsage>(sql, [id])
  if (result.rowCount === 0) throw hourTypeNotFound()
  return result.rows[0]
}

/**
 * Supprime un type, en une transaction ouverte par un verrou de table : sans
 * lui, deux suppressions concurrentes des deux derniers types passeraient
 * chacune le contrôle « dernier type ». `SHARE ROW EXCLUSIVE` est
 * auto-exclusif : les suppressions se sérialisent, les lectures passent.
 *
 * Avec un remplaçant : événements, créneaux et heures déclarées lui sont réaffectés, il reçoit le
 * défaut si le type supprimé le portait. Le type par défaut exige un
 * remplaçant même inutilisé : sinon l'instance resterait sans défaut et toute
 * création d'événement violerait `events.hour_type_id NOT NULL`.
 */
export async function remove(id: string, replacementId: string | undefined): Promise<void> {
  if (replacementId === id) {
    throw new ValidationError('Le type de remplacement doit être différent du type supprimé')
  }
  await withTransaction(async (client) => {
    await client.query('LOCK TABLE hour_types IN SHARE ROW EXCLUSIVE MODE')

    const target = await client.query<{ is_default: boolean; total: number }>(
      `SELECT is_default, (SELECT COUNT(*)::int FROM hour_types) AS total FROM hour_types WHERE id = $1`,
      [id],
    )
    if (target.rowCount === 0) throw hourTypeNotFound()
    const { is_default: isDefault, total } = target.rows[0]
    if (total === 1) {
      throw new ConflictError("Il faut au moins un type d'heures : le dernier ne peut pas être supprimé.", ERROR_CODES.HOUR_TYPE_LAST)
    }

    if (replacementId === undefined) {
      if (isDefault) {
        throw new ConflictError(
          "C'est le type par défaut : choisissez le type qui le remplacera avant de le supprimer.",
          ERROR_CODES.HOUR_TYPE_DEFAULT_NEEDS_REPLACEMENT,
        )
      }
      const usage = await getUsage(id, client)
      if (usage.events + usage.slots + usage.entries > 0) {
        throw new ConflictError(
          "Ce type est utilisé : choisissez le type qui le remplacera avant de le supprimer.",
          ERROR_CODES.HOUR_TYPE_IN_USE,
        )
      }
    } else {
      const replacement = await client.query('SELECT 1 FROM hour_types WHERE id = $1', [replacementId])
      if (replacement.rowCount === 0) throw hourTypeNotFound()
      await client.query('UPDATE events SET hour_type_id = $2 WHERE hour_type_id = $1', [id, replacementId])
      await client.query('UPDATE slots SET hour_type_id = $2 WHERE hour_type_id = $1', [id, replacementId])
      await client.query('UPDATE hour_entries SET hour_type_id = $2 WHERE hour_type_id = $1', [id, replacementId])
      // Défaut transféré dans la même instruction que la sortie de l'ancien.
      if (isDefault) {
        await client.query('UPDATE hour_types SET is_default = (id = $1) WHERE id IN ($1, $2)', [replacementId, id])
      }
    }

    await client.query('DELETE FROM hour_types WHERE id = $1', [id])
  })
}
