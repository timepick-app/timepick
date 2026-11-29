import { ERROR_CODES, type ExerciseInput } from '@timepick/shared'
import { query } from '../db'
import { NotFoundError } from '../errors/NotFoundError'
import { exerciseEndedSql } from '../utils/orgTimezone'

/**
 * Exercices (heures & présences, AD-2 / AD-4). Seul service à écrire la table
 * `exercises`.
 *
 * Les `DATE` sortent en `::text` (`YYYY-MM-DD`) et entrent en `$n::date` : le
 * pilote `pg` convertirait sinon une `DATE` en `Date` JavaScript à minuit dans
 * le fuseau du process, ce qui décale la borne d'un jour hors UTC.
 */

/** Ligne DB (snake_case) ; le middleware global produit le wire `Exercise`. */
export interface ExerciseRow {
  id: string
  name: string
  starts_on: string
  ends_on: string
  is_reference: boolean
  is_ended: boolean
}

/**
 * Colonnes d'un exercice ; construites à l'appel, car `is_ended` dépend du
 * fuseau courant. Exportée pour que le test vérifie cette construction.
 */
export const exerciseColumns = (): string => `
  id,
  name,
  starts_on::text AS starts_on,
  ends_on::text AS ends_on,
  is_reference,
  ${exerciseEndedSql('ends_on')} AS is_ended
`

/** Message du code `EXERCISE_NOT_FOUND` pour un identifiant inconnu (affiché tel quel par le client). */
export const exerciseNotFound = (): NotFoundError =>
  new NotFoundError(
    "Cet exercice n'existe plus : il a peut-être été supprimé par un autre administrateur. Vérifiez la liste des exercices avant de réessayer.",
    ERROR_CODES.EXERCISE_NOT_FOUND,
  )

/** Tous les exercices, les plus récents d'abord. */
export async function list(): Promise<ExerciseRow[]> {
  const result = await query<ExerciseRow>(
    `SELECT ${exerciseColumns()}
       FROM exercises
      ORDER BY starts_on DESC, ends_on DESC, name ASC`,
  )
  return result.rows
}

/** Un exercice par identifiant ; lève `EXERCISE_NOT_FOUND` s'il n'existe pas. */
export async function getById(id: string): Promise<ExerciseRow> {
  const result = await query<ExerciseRow>(`SELECT ${exerciseColumns()} FROM exercises WHERE id = $1`, [id])
  if (result.rowCount === 0) throw exerciseNotFound()
  return result.rows[0]
}

/** L'exercice de référence, ou `null` s'il n'y en a aucun (AD-4 : zéro possible). */
export async function findReference(): Promise<ExerciseRow | null> {
  const result = await query<ExerciseRow>(`SELECT ${exerciseColumns()} FROM exercises WHERE is_reference`)
  return result.rows[0] ?? null
}

export async function create(input: ExerciseInput): Promise<ExerciseRow> {
  const result = await query<ExerciseRow>(
    `INSERT INTO exercises (name, starts_on, ends_on)
     VALUES ($1, $2::date, $3::date)
     RETURNING ${exerciseColumns()}`,
    [input.name, input.startsOn, input.endsOn],
  )
  return result.rows[0]
}

export async function update(id: string, input: ExerciseInput): Promise<ExerciseRow> {
  const result = await query<ExerciseRow>(
    `UPDATE exercises
        SET name = $2, starts_on = $3::date, ends_on = $4::date
      WHERE id = $1
      RETURNING ${exerciseColumns()}`,
    [id, input.name, input.startsOn, input.endsOn],
  )
  if (result.rowCount === 0) throw exerciseNotFound()
  return result.rows[0]
}

/**
 * Supprime un exercice. Aucune table ne le référence : réservations et
 * absences sont intactes. Supprimer la référence laisse l'application sans
 * référence — aucune autre n'est désignée automatiquement.
 */
export async function remove(id: string): Promise<void> {
  const result = await query(`DELETE FROM exercises WHERE id = $1`, [id])
  if (result.rowCount === 0) throw exerciseNotFound()
}

/**
 * Désigne l'exercice de référence en UNE instruction (AD-4) : l'ancienne
 * référence et la nouvelle basculent ensemble, aucune fenêtre à zéro ou deux
 * références, et deux admins concurrents se sérialisent sur les verrous de
 * ligne. La garde `EXISTS` empêche un identifiant inconnu d'effacer la
 * référence courante sans en poser une autre.
 */
export async function setReference(id: string): Promise<ExerciseRow> {
  const result = await query<ExerciseRow>(
    `UPDATE exercises
        SET is_reference = (id = $1)
      WHERE EXISTS (SELECT 1 FROM exercises WHERE id = $1)
      RETURNING ${exerciseColumns()}`,
    [id],
  )
  const designated = result.rows.find((row) => row.id === id)
  if (!designated) throw exerciseNotFound()
  return designated
}
