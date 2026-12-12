/**
 * Point unique d'autorisation sur les heures d'un membre (AD-7). Toute route
 * qui lit ou écrit les heures d'un membre résout la cible puis appelle cette
 * fonction ; un refus se traduit par un 404 (jamais 403 : on ne révèle pas
 * l'existence d'une donnée d'un autre). Restreindre un administrateur à ses
 * commissions se fera ici, nulle part ailleurs.
 */
export interface HoursActor {
  userId: string
  role: string
}

export function canManageHoursOf(actor: HoursActor, targetUserId: string): boolean {
  return actor.role === 'admin' || actor.userId === targetUserId
}
