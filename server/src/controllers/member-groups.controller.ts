import type { Request, Response } from 'express'
import { z } from 'zod'
import * as memberGroupsService from '../services/member-groups.service'
import {
  memberGroupInputSchema,
  memberGroupMembersSchema,
  memberGroupVisibilitySchema,
} from '../validators/member-groups.validator'
import { sendApiError } from '../errors/sendApiError'

/**
 * Groupes de membres. Erreurs en forme étiquetée `{ error: { code, message } }`.
 * Un identifiant de route mal formé est traité comme inconnu (404).
 */

function parseGroupId(req: Request): string {
  const parsed = z.uuid().safeParse(req.params.id)
  if (!parsed.success) throw memberGroupsService.memberGroupNotFound()
  return parsed.data
}

/** GET /api/admin/member-groups */
export const listMemberGroups = async (_req: Request, res: Response): Promise<void> => {
  try {
    const [groups, visibleToMembers] = await Promise.all([
      memberGroupsService.list(),
      memberGroupsService.getVisibleToMembers(),
    ])
    res.json({ data: { groups, visibleToMembers } })
  } catch (error) {
    sendApiError(res, error, { log: 'MemberGroups', fallback: 'Erreur lors de la récupération des groupes' })
  }
}

/** POST /api/admin/member-groups */
export const createMemberGroup = async (req: Request, res: Response): Promise<void> => {
  try {
    const { name } = memberGroupInputSchema.parse(req.body)
    res.status(201).json({ data: await memberGroupsService.create(name) })
  } catch (error) {
    sendApiError(res, error, { log: 'MemberGroups', fallback: 'Erreur lors de la création du groupe' })
  }
}

/** PUT /api/admin/member-groups/:id */
export const renameMemberGroup = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = parseGroupId(req)
    const { name } = memberGroupInputSchema.parse(req.body)
    res.json({ data: await memberGroupsService.rename(id, name) })
  } catch (error) {
    sendApiError(res, error, { log: 'MemberGroups', fallback: 'Erreur lors de la modification du groupe' })
  }
}

/** DELETE /api/admin/member-groups/:id */
export const deleteMemberGroup = async (req: Request, res: Response): Promise<void> => {
  try {
    await memberGroupsService.remove(parseGroupId(req))
    res.status(204).end()
  } catch (error) {
    sendApiError(res, error, { log: 'MemberGroups', fallback: 'Erreur lors de la suppression du groupe' })
  }
}

/** POST /api/admin/member-groups/:id/members */
export const addMemberGroupMembers = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = parseGroupId(req)
    const { userIds } = memberGroupMembersSchema.parse(req.body)
    res.json({ data: { changed: await memberGroupsService.addMembers(id, userIds) } })
  } catch (error) {
    sendApiError(res, error, { log: 'MemberGroups', fallback: "Erreur lors de l'ajout au groupe" })
  }
}

/** POST /api/admin/member-groups/:id/members/remove */
export const removeMemberGroupMembers = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = parseGroupId(req)
    const { userIds } = memberGroupMembersSchema.parse(req.body)
    res.json({ data: { changed: await memberGroupsService.removeMembers(id, userIds) } })
  } catch (error) {
    sendApiError(res, error, { log: 'MemberGroups', fallback: 'Erreur lors du retrait du groupe' })
  }
}

/** PUT /api/admin/member-groups/visibility */
export const updateMemberGroupsVisibility = async (req: Request, res: Response): Promise<void> => {
  try {
    const { visibleToMembers } = memberGroupVisibilitySchema.parse(req.body)
    await memberGroupsService.setVisibleToMembers(visibleToMembers)
    res.json({ data: { visibleToMembers } })
  } catch (error) {
    sendApiError(res, error, { log: 'MemberGroups', fallback: "Erreur lors de l'enregistrement du réglage" })
  }
}
