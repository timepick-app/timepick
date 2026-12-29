import { useState, useMemo } from 'react'
import { MEMBER_GROUP_NONE } from '@timepick/shared'
import { useUsers } from '../../hooks/useUsers'
import { useMemberGroups } from '../../hooks/useMemberGroups'
import { MemberGroupSelect } from './users/MemberGroupSelect'
import { Badge } from '../ui/badge'
import { Banner, BannerDescription } from '../ui/banner'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { Typography } from '../ui/typography'
import { Checkbox } from '../ui/checkbox'
import { counted } from '@/lib/counted'
import { formatFullName } from '@/lib/formatFullName'

interface UserMultiSelectProps {
  selectedUserIds: string[]
  onSelectionChange: (userIds: string[]) => void
  disabled?: boolean
}

/**
 * UserMultiSelect Component
 * Composant de sélection multiple d'invités avec recherche et filtre par groupe.
 * « Sélectionner les N affichés » conserve le reste de la sélection : c'est ainsi
 * qu'on invite un groupe entier. « Voir la sélection » permet de la relire.
 * Permet de sélectionner les invités pour un événement
 */
export function UserMultiSelect({ selectedUserIds, onSelectionChange, disabled }: UserMultiSelectProps) {
  // Récupérer tous les utilisateurs (sans pagination pour la sélection)
  const { users, loading, error, refetch } = useUsers({ limit: 1000 })
  const { data: groupsData, isLoadingError: groupsUnavailable } = useMemberGroups()
  const [searchQuery, setSearchQuery] = useState('')
  const [groupId, setGroupId] = useState('')
  // Relecture : personnes cochées à son ouverture. Figées, pour qu'une ligne décochée
  // reste en place et puisse être recochée.
  const [reviewedIds, setReviewedIds] = useState<ReadonlySet<string> | null>(null)
  const toggleReview = () => {
    setReviewedIds(reviewedIds ? null : new Set(selectedUserIds))
    setSearchQuery('')
    setGroupId('')
  }

  // Filtrer les utilisateurs par recherche et par groupe
  const filteredUsers = useMemo(() => {
    if (!users) return []
    const query = searchQuery.toLowerCase()
    return users.filter((u) => {
      if (reviewedIds && !reviewedIds.has(u.id)) return false
      const inGroup =
        groupId === '' ||
        (groupId === MEMBER_GROUP_NONE ? !u.groups?.length : u.groups?.some((group) => group.id === groupId))
      return inGroup && (
        formatFullName(u.firstName, u.lastName).toLowerCase().includes(query) ||
        u.email?.toLowerCase().includes(query)
      )
    })
  }, [users, searchQuery, groupId, reviewedIds])

  // État de sélection pour chaque utilisateur
  const isSelected = (userId: string) => selectedUserIds.includes(userId)

  // Toggle sélection d'un utilisateur
  const toggleUser = (userId: string) => {
    if (isSelected(userId)) {
      onSelectionChange(selectedUserIds.filter((id) => id !== userId))
    } else {
      onSelectionChange([...selectedUserIds, userId])
    }
  }

  // Sélectionner/désélectionner tout
  const toggleSelectAll = () => {
    const visibleIds = filteredUsers.map((u) => u.id)
    if (visibleIds.length > 0 && visibleIds.every((id) => isSelected(id))) {
      // Tout désélectionner
      onSelectionChange(selectedUserIds.filter((id) => !visibleIds.includes(id)))
    } else {
      // Tout sélectionner (sans doublons)
      const newSelection = [...new Set([...selectedUserIds, ...visibleIds])]
      onSelectionChange(newSelection)
    }
  }

  const allVisibleSelected = filteredUsers.length > 0 &&
    filteredUsers.every((u) => isSelected(u.id))

  if (loading) {
    return <div className="p-4 text-center text-gray-500">Chargement...</div>
  }

  if (error && users.length === 0) {
    return (
      <Banner variant="destructive" role="alert">
        <BannerDescription className="space-y-3">
          <p>La liste des membres n'a pas pu être chargée. Vérifiez votre connexion, puis réessayez.</p>
          <Button variant="outline" className="text-foreground" onClick={() => refetch()}>
            Réessayer
          </Button>
        </BannerDescription>
      </Banner>
    )
  }

  return (
    <div className="space-y-4">
      {/* Recherche et actions */}
      <div className="flex flex-wrap gap-2">
        <Input
          type="search"
          placeholder="Rechercher par nom ou email..."
          aria-label="Rechercher un membre par nom ou email"
          autoComplete="off"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          disabled={disabled}
          className="min-w-40 flex-1 max-sm:basis-full"
        />
        <MemberGroupSelect
          groups={groupsData?.groups ?? []}
          unavailable={groupsUnavailable}
          value={groupId}
          onChange={setGroupId}
          disabled={disabled}
          className="max-sm:basis-full sm:w-48 sm:flex-none"
        />
        <Button
          variant="outline"
          className="max-sm:basis-full"
          onClick={toggleSelectAll}
          disabled={disabled || filteredUsers.length === 0}
        >
          {allVisibleSelected ? 'Désélectionner' : 'Sélectionner'}{' '}
          {filteredUsers.length > 1 ? `les ${filteredUsers.length} affichés` : 'la personne affichée'}
        </Button>
      </div>

      <div className="flex min-h-9 flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <Typography variant="body-sm" aria-live="polite">
          <span className="font-medium">
            {counted(selectedUserIds.length, 'personne sélectionnée', 'personnes sélectionnées')}
          </span>{' '}
          sur {users.length}
        </Typography>
        {(reviewedIds || selectedUserIds.length > 0) && (
          <Button variant="link" className="px-0" onClick={toggleReview} disabled={disabled}>
            {reviewedIds ? 'Revenir à la liste complète' : 'Voir la sélection'}
          </Button>
        )}
      </div>

      {/* Liste des invités */}
      <div className="border border-gray-200 rounded-md max-h-64 overflow-y-auto">
        {filteredUsers.length === 0 ? (
          <div className="p-4 text-center text-gray-500">
            {searchQuery || groupId ? 'Aucun invité trouvé' : 'Les invités apparaîtront ici'}
          </div>
        ) : (
          <ul className="divide-y divide-gray-200">
            {filteredUsers.map((user) => (
              <li key={user.id} className="flex items-center px-4 py-2 hover:bg-gray-50">
                <Checkbox
                  id={`user-${user.id}`}
                  checked={isSelected(user.id)}
                  onCheckedChange={() => toggleUser(user.id)}
                  disabled={disabled}
                />
                <label
                  htmlFor={`user-${user.id}`}
                  className={`ml-3 flex-1 cursor-pointer ${disabled ? 'opacity-50' : ''}`}
                >
                  <div className="text-sm font-medium text-gray-900">
                    {formatFullName(user.firstName, user.lastName) || 'Sans nom'}
                  </div>
                  <div className="text-xs text-gray-500">
                    {user.email}
                  </div>
                </label>
                <Badge size="sm" variant={user.role === 'admin' ? 'default' : 'success'} className="ml-2">
                  {user.role === 'admin' ? 'Admin' : 'Membre'}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </div>

    </div>
  )
}
