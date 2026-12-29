/** Longueur maximale du nom d'un groupe de membres, après élagage. */
export const MEMBER_GROUP_NAME_MAX = 60

/**
 * Caractères refusés dans un nom de groupe : la virgule sépare les groupes dans
 * la colonne `groups` du CSV, le point-virgule sépare les colonnes.
 */
export const MEMBER_GROUP_NAME_FORBIDDEN = /[,;\r\n]/

/** Valeur du filtre `groupId` désignant les membres sans aucun groupe. */
export const MEMBER_GROUP_NONE = 'none'

/** Groupe de membres : étiquette de classement, sans droit ni hiérarchie. */
export interface MemberGroup {
  id: string
  name: string
}

/** Groupe de la liste admin, avec son nombre de membres. */
export interface AdminMemberGroup extends MemberGroup {
  memberCount: number
}

/** Réponse de `GET /api/admin/member-groups`. */
export interface MemberGroupsOverview {
  groups: AdminMemberGroup[]
  /** Les membres voient-ils leurs propres groupes ? */
  visibleToMembers: boolean
}
