import { ERROR_CODES, MEMBER_GROUP_NONE, type MemberGroup } from '@timepick/shared'
import type { PoolClient } from 'pg'
import { query, withTransaction } from '../db'
import { ConflictError } from '../errors/ConflictError'
import { NotFoundError } from '../errors/NotFoundError'

/**
 * Groupes de membres. Seul service à écrire `member_groups` et
 * `member_group_users`.
 */

/** Ligne de la liste admin (wire `AdminMemberGroup`). */
export interface AdminMemberGroupRow extends MemberGroup {
  member_count: number
}

const VISIBLE_KEY = 'member_groups_visible'

/** Colonne `groups` (`[{ id, name }]`, triée par nom) d'une requête portant sur `users u`. */
export const USER_GROUPS_SQL = `
  (SELECT COALESCE(json_agg(json_build_object('id', g.id, 'name', g.name) ORDER BY lower(g.name)), '[]'::json)
     FROM member_group_users gu
     JOIN member_groups g ON g.id = gu.group_id
    WHERE gu.user_id = u.id) AS groups`

/**
 * Ordre d'une liste de membres (`users u`) : derniers inscrits d'abord, puis par nom.
 * Les membres d'un même import ont la même date : sans critère unique (`u.id`), deux
 * pages successives les rangeraient différemment, et certains n'apparaîtraient sur aucune.
 */
export const USERS_ORDER_SQL = 'u.created_at DESC, lower(u.last_name) NULLS LAST, lower(u.first_name), u.id'

/**
 * Filtre `groupId` d'une liste de membres (`users u`) : un groupe, ou
 * `MEMBER_GROUP_NONE` pour les membres sans groupe. Comparé en texte : un
 * identifiant mal formé ne correspond à personne, sans erreur SQL.
 */
export function groupFilter(groupId: string, paramIndex: number): { sql: string; params: string[] } {
  if (groupId === MEMBER_GROUP_NONE) {
    return { sql: 'NOT EXISTS (SELECT 1 FROM member_group_users gu WHERE gu.user_id = u.id)', params: [] }
  }
  return {
    sql: `EXISTS (SELECT 1 FROM member_group_users gu WHERE gu.user_id = u.id AND gu.group_id::text = $${paramIndex})`,
    params: [groupId],
  }
}

export const memberGroupNotFound = (): NotFoundError =>
  new NotFoundError(
    "Ce groupe n'existe plus : il a peut-être été supprimé par un autre administrateur. Vérifiez la liste des groupes avant de réessayer.",
    ERROR_CODES.MEMBER_GROUP_NOT_FOUND,
  )

function translateWriteError(error: unknown): unknown {
  const pgError = error as { code?: string; constraint?: string }
  if (pgError.code === '23505' && pgError.constraint === 'idx_member_groups_name_unique') {
    return new ConflictError('Ce nom est déjà utilisé par un autre groupe.', ERROR_CODES.MEMBER_GROUP_NAME_TAKEN)
  }
  if (pgError.code === '23503' && pgError.constraint === 'member_group_users_group_id_fkey') {
    return memberGroupNotFound()
  }
  return error
}

export async function list(): Promise<AdminMemberGroupRow[]> {
  const result = await query<AdminMemberGroupRow>(
    `SELECT g.id, g.name, COUNT(gu.user_id)::int AS member_count
       FROM member_groups g
       LEFT JOIN member_group_users gu ON gu.group_id = g.id
      GROUP BY g.id
      ORDER BY lower(g.name)`,
  )
  return result.rows
}

export async function create(name: string): Promise<MemberGroup> {
  try {
    const result = await query<MemberGroup>('INSERT INTO member_groups (name) VALUES ($1) RETURNING id, name', [name])
    return result.rows[0]
  } catch (error) {
    throw translateWriteError(error)
  }
}

export async function rename(id: string, name: string): Promise<MemberGroup> {
  try {
    const result = await query<MemberGroup>(
      'UPDATE member_groups SET name = $2 WHERE id = $1 RETURNING id, name',
      [id, name],
    )
    if (result.rows.length === 0) throw memberGroupNotFound()
    return result.rows[0]
  } catch (error) {
    throw translateWriteError(error)
  }
}

/** Supprime le groupe et ses rattachements (cascade), jamais les membres. */
export async function remove(id: string): Promise<void> {
  const result = await query('DELETE FROM member_groups WHERE id = $1', [id])
  if (result.rowCount === 0) throw memberGroupNotFound()
}

/** Ajoute des membres ; ceux déjà présents ou supprimés entre-temps sont ignorés. Retourne le nombre d'ajouts. */
export async function addMembers(id: string, userIds: string[]): Promise<number> {
  return withTransaction(async (client) => {
    const group = await client.query('SELECT 1 FROM member_groups WHERE id = $1 FOR SHARE', [id])
    if (group.rows.length === 0) throw memberGroupNotFound()
    const result = await client.query(
      `INSERT INTO member_group_users (group_id, user_id)
       SELECT $1, u.id FROM users u WHERE u.id = ANY($2::uuid[])
       ON CONFLICT DO NOTHING`,
      [id, userIds],
    )
    return result.rowCount ?? 0
  })
}

/** Retire des membres du groupe. Retourne le nombre de retraits ; un groupe inconnu est refusé, comme à l'ajout. */
export async function removeMembers(id: string, userIds: string[]): Promise<number> {
  const result = await query(
    'DELETE FROM member_group_users WHERE group_id = $1 AND user_id = ANY($2::uuid[])',
    [id, userIds],
  )
  if (!result.rowCount) {
    const group = await query('SELECT 1 FROM member_groups WHERE id = $1', [id])
    if (group.rows.length === 0) throw memberGroupNotFound()
  }
  return result.rowCount ?? 0
}

/** Remplace les groupes d'un membre, dans la transaction de l'appelant. */
export async function setUserGroups(client: PoolClient, userId: string, groupIds: string[]): Promise<void> {
  await setGroupsOfUsers(client, new Map([[userId, groupIds]]))
}

/** Comme `setUserGroups`, pour plusieurs membres en deux requêtes. */
export async function setGroupsOfUsers(client: PoolClient, groupIdsByUser: Map<string, string[]>): Promise<void> {
  const linkUserIds: string[] = []
  const linkGroupIds: string[] = []
  for (const [userId, groupIds] of groupIdsByUser) {
    for (const groupId of groupIds) {
      linkUserIds.push(userId)
      linkGroupIds.push(groupId)
    }
  }
  try {
    await client.query(
      `DELETE FROM member_group_users gu
        WHERE gu.user_id = ANY($1::uuid[])
          AND (gu.user_id, gu.group_id) NOT IN (SELECT * FROM unnest($2::uuid[], $3::uuid[]))`,
      [[...groupIdsByUser.keys()], linkUserIds, linkGroupIds],
    )
    await client.query(
      `INSERT INTO member_group_users (user_id, group_id)
       SELECT * FROM unnest($1::uuid[], $2::uuid[])
       ON CONFLICT DO NOTHING`,
      [linkUserIds, linkGroupIds],
    )
  } catch (error) {
    throw translateWriteError(error)
  }
}

/** Clé de comparaison d'un nom de groupe : casse et espaces de bord ignorés. */
export const groupNameKey = (name: string): string => name.trim().toLowerCase()

const idsByKey = (groups: MemberGroup[]): Map<string, string> =>
  new Map(groups.map((group) => [groupNameKey(group.name), group.id]))

/** Noms enregistrés de tous les groupes, par clé de nom. */
export async function groupNamesByKey(): Promise<Map<string, string>> {
  const { rows } = await query<{ name: string }>('SELECT name FROM member_groups')
  return new Map(rows.map(({ name }) => [groupNameKey(name), name]))
}

/** Identifiants par clé de nom, suppressions et renommages retenus jusqu'à la fin de la transaction. */
export async function lockGroupIdsByKey(client: PoolClient): Promise<Map<string, string>> {
  return idsByKey((await client.query<MemberGroup>('SELECT id, name FROM member_groups FOR SHARE')).rows)
}

/** Crée les groupes nommés qui n'existent pas encore, dans la transaction de l'appelant. */
export async function createMissing(client: PoolClient, names: string[]): Promise<void> {
  await client.query(
    'INSERT INTO member_groups (name) SELECT unnest($1::text[]) ON CONFLICT DO NOTHING',
    [names],
  )
}

export async function getVisibleToMembers(): Promise<boolean> {
  const { rows } = await query<{ value: string }>('SELECT value FROM app_config WHERE key = $1', [VISIBLE_KEY])
  return rows[0]?.value === 'true'
}

export async function setVisibleToMembers(visible: boolean): Promise<void> {
  await query(
    `INSERT INTO app_config (key, value) VALUES ($1, $2)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [VISIBLE_KEY, String(visible)],
  )
}

/**
 * Groupes qu'un membre peut voir : les siens si le réglage est actif, sinon
 * `undefined`. Le réglage est appliqué ici, dans la requête, jamais à l'écran.
 */
export async function getVisibleGroupsOf(userId: string): Promise<MemberGroup[] | undefined> {
  if (!(await getVisibleToMembers())) return undefined
  const { rows } = await query<MemberGroup>(
    `SELECT g.id, g.name
       FROM member_group_users gu
       JOIN member_groups g ON g.id = gu.group_id
      WHERE gu.user_id = $1
      ORDER BY lower(g.name)`,
    [userId],
  )
  return rows
}
