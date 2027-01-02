import { useQuery, useMutation, useQueryClient, keepPreviousData } from '@tanstack/react-query'
import api from '../services/api'
import { toast } from 'sonner'
import type { EventDeletionNotice } from '@timepick/shared'
import type { User } from '@/types/user'
import { userFacingErrorMessage } from '@/lib/userFacingErrorMessage'
import { invalidateReclassifiedHours } from '@/hooks/useHours'

import type { Event, CreateEventInput, UpdateEventInput } from '@/types/event'
import { counted } from '@/lib/counted'
export type { Event, CreateEventInput, UpdateEventInput }

/**
 * useEvents Hook
 * Gestion des événements avec React Query pour TimePick
 * Fournit les opérations CRUD et l'état de chargement
 */
export const useEvents = () => {
  // React Query pour la liste des événements
  const {
    data: events = [],
    isLoading,
    isLoadingError,
    refetch
  } = useQuery<Event[]>({
    queryKey: ['events'],
    queryFn: async () => {
      const { data } = await api.get('/admin/events')
      return data.data
    }
  })

  return {
    events,
    isLoading,
    // Relecture ratée : la liste déjà lue reste affichée, sans erreur. Sinon phrase
    // fixe, affichée telle quelle : jamais le texte technique d'axios.
    error: isLoadingError ? "Les événements n'ont pas pu être chargés. Rien n'a été modifié : rechargez la page." : null,
    refetch,
  }
}

/**
 * useEventDetails Hook
 * Récupère les détails d'un événement par ID
 */
export const useEventDetails = (eventId: string) => {
  return useQuery({
    queryKey: ['event', eventId],
    queryFn: async () => {
      const { data } = await api.get(`/admin/events/${eventId}`)
      return data.data as Event
    },
    enabled: !!eventId
  })
}

/**
 * useUpdateEvent Hook
 * Met à jour un événement existant
 * Invalide le cache des événements après succès
 */
export interface UseUpdateEventOptions {
  /** Callback appelé après succès de la mutation (avec l'événement mis à jour) */
  onSuccess?: (updatedEvent: Event) => void
  /** Callback appelé après échec de la mutation */
  onError?: (error: Error) => void
}

/**
 * useUpdateEvent Hook
 * Met à jour un événement existant
 * Invalide le cache des événements après succès
 */
export const useUpdateEvent = (options?: UseUpdateEventOptions) => {
  const queryClient = useQueryClient()

  const updateEventMutation = useMutation({
    mutationFn: async ({ eventId, data }: { eventId: string; data: UpdateEventInput }) => {
      const { data: responseData } = await api.put(`/admin/events/${eventId}`, data)
      return responseData.data as Event
    },
    onSuccess: (updatedEvent, { data }) => {
      // Type changé : les réservations des créneaux qui le suivent changent de type.
      if (data.hourTypeId !== undefined) invalidateReclassifiedHours(queryClient)
      // Invalider la liste des événements
      queryClient.invalidateQueries({ queryKey: ['events'] })
      // Invalider les détails de l'événement pour que EventFormPage reçoive les nouvelles valeurs
      queryClient.invalidateQueries({ queryKey: ['event', updatedEvent.id] })
      // L'éligibilité aux invitations dépend de la date de fin de l'événement
      // (`end` dépassée → envoi bloqué). Sans cette invalidation, seul l'écoulement
      // du `staleTime` corrigeait l'état du bouton, ce qui faisait dépendre une
      // correction d'une borne de cache au lieu de la mutation qui la cause.
      queryClient.invalidateQueries({ queryKey: ['invitation-eligibility', updatedEvent.id] })
      // Also invalidate ALL public-event queries so the public calendar picks up the change immediately
      queryClient.invalidateQueries({
        predicate: (query) => {
          // Invalidate any query that starts with ['public-event']
          return Array.isArray(query.queryKey) && query.queryKey[0] === 'public-event'
        }
      })
      toast.success('Événement mis à jour avec succès')
      // Callback personnalisé après succès
      options?.onSuccess?.(updatedEvent)
    },
    onError: (err) => {
      const errorMsg = userFacingErrorMessage(
        err,
        "La mise à jour a échoué. Vos modifications sont toujours à l'écran, réessayez."
      )
      toast.error(errorMsg)
      // Callback personnalisé après erreur
      options?.onError?.(new Error(errorMsg))
    }
  })

  return {
    updateEvent: (eventId: string, data: UpdateEventInput) =>
      updateEventMutation.mutateAsync({ eventId, data }),
    isUpdating: updateEventMutation.isPending
  }
}

/**
 * usePublishEvent Hook
 * Publie un événement (is_published = true)
 */
export const usePublishEvent = () => {
  const queryClient = useQueryClient()

  const publishMutation = useMutation({
    mutationFn: async (eventId: string) => {
      const { data } = await api.put(`/admin/events/${eventId}/publish`)
      return data.data as Event
    },
    onSuccess: (updatedEvent) => {
      queryClient.invalidateQueries({ queryKey: ['events'] })
      queryClient.invalidateQueries({ queryKey: ['event', updatedEvent.id] })
      toast.success(`Événement "${updatedEvent.name}" publié avec succès`)
    },
    onError: (err) => {
      toast.error(
        userFacingErrorMessage(
          err,
          "La publication a échoué. L'événement n'a pas été publié, réessayez."
        )
      )
    }
  })

  return {
    publishEvent: (eventId: string) => publishMutation.mutateAsync(eventId),
    isPublishing: publishMutation.isPending
  }
}

/**
 * useUnpublishEvent Hook
 * Dépublie un événement (is_published = false)
 */
export const useUnpublishEvent = () => {
  const queryClient = useQueryClient()

  const unpublishMutation = useMutation({
    mutationFn: async (eventId: string) => {
      const { data } = await api.put(`/admin/events/${eventId}/unpublish`)
      return data.data as Event
    },
    onSuccess: (updatedEvent) => {
      queryClient.invalidateQueries({ queryKey: ['events'] })
      queryClient.invalidateQueries({ queryKey: ['event', updatedEvent.id] })
      toast.success(`Événement "${updatedEvent.name}" dépublié`)
    },
    onError: (err) => {
      toast.error(
        userFacingErrorMessage(
          err,
          "La dépublication a échoué. L'événement reste publié, réessayez."
        )
      )
    }
  })

  return {
    unpublishEvent: (eventId: string) => unpublishMutation.mutate(eventId),
    isUnpublishing: unpublishMutation.isPending
  }
}

/**
 * Type utilisateur — réexporté depuis la source unique (@/types/user)
 */
export type { User }

/**
 * useSetEventUsers Hook
 * Définit les utilisateurs autorisés pour un événement (remplace la sélection)
 */
export const useSetEventUsers = () => {
  const queryClient = useQueryClient()

  const mutation = useMutation({
    mutationFn: async ({ eventId, userIds }: { eventId: string; userIds: string[] }) => {
      const { data } = await api.post(`/admin/events/${eventId}/users`, { userIds })
      return data
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['events', variables.eventId, 'users'] })
      queryClient.invalidateQueries({ queryKey: ['invitationStatus', variables.eventId] })
      toast.success(
        variables.userIds.length > 0
          ? counted(variables.userIds.length, 'invité enregistré', 'invités enregistrés')
          : "L'événement n'a plus aucun invité"
      )
    },
    onError: (err) => {
      toast.error(
        userFacingErrorMessage(
          err,
          'La mise à jour des invités a échoué. Votre sélection est toujours à l\'écran, réessayez.'
        )
      )
    }
  })

  return {
    setEventUsers: (eventId: string, userIds: string[]) =>
      mutation.mutateAsync({ eventId, userIds }),
    isSetting: mutation.isPending
  }
}

/**
 * useRemoveEventUser Hook
 * Retire un utilisateur de la sélection
 */
export const useRemoveEventUser = () => {
  const queryClient = useQueryClient()

  const mutation = useMutation({
    mutationFn: async ({ eventId, userId }: { eventId: string; userId: string }) => {
      const { data } = await api.delete(`/admin/events/${eventId}/users/${userId}`)
      return data
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['events', variables.eventId, 'users'] })
      queryClient.invalidateQueries({ queryKey: ['invitationStatus', variables.eventId] })
      toast.success('Utilisateur retiré')
    },
    onError: (err) => {
      toast.error(
        userFacingErrorMessage(
          err,
          'Le retrait a échoué. La personne est toujours invitée, réessayez.'
        )
      )
    }
  })

  return {
    removeEventUser: (eventId: string, userId: string) =>
      mutation.mutate({ eventId, userId }),
    isRemoving: mutation.isPending
  }
}

/**
 * Type pour un événement public avec autorisation
 */
export interface PublicEvent extends Event {
  slots: unknown[]
  canReserve: boolean
}

/**
 * usePublicEvent Hook
 * Récupère un événement public par UUID avec vérification d'autorisation
 * GET /api/public/events/:uuid
 *
 * Features:
 * - Polling automatique pour détecter les changements de opensAt
 * - Cache React Query avec invalidation automatique
 *
 * @param uuid - UUID public de l'événement
 * @param pollingInterval - Intervalle de polling en ms (optionnel, utilise la config par défaut)
 */
export const usePublicEvent = (uuid: string, pollingInterval?: number) => {
  // Utiliser l'intervalle passé en paramètre, ou l'intervalle par défaut de l'env
  const DEFAULT_POLLING_INTERVAL = 30000
  const ENV_POLLING_INTERVAL = import.meta.env.VITE_POLLING_INTERVAL
    ? Number(import.meta.env.VITE_POLLING_INTERVAL)
    : DEFAULT_POLLING_INTERVAL
  const interval = pollingInterval ?? ENV_POLLING_INTERVAL

  return useQuery<PublicEvent>({
    queryKey: ['public-event', uuid],
    queryFn: async () => {
      const { data } = await api.get(`/public/events/${uuid}`)
      return data.data as PublicEvent
    },
    enabled: !!uuid,
    retry: false, // Ne pas réessayer si 404/403
    // Ajouter le polling pour détecter les changements de opensAt
    refetchInterval: interval > 0 && !!uuid ? interval : false,
    staleTime: 10000, // 10 secondes - les données sont considérées fraîches
    gcTime: 5 * 60 * 1000, // 5 minutes - conserver les données stale plus longtemps
    placeholderData: keepPreviousData, // garde les données de l'événement précédent pendant le chargement du nouveau (navigation event→event) → pas de skeleton/flash
  })
}

/** Supprimer prévient les inscrits un par un : l'envoi peut dépasser le délai par défaut. */
const DELETE_EVENTS_TIMEOUT_MS = 180_000

/**
 * Inscrits non prévenus d'une suppression. Rien n'est conservé côté serveur
 * pour un renvoi : le message reste affiché jusqu'à ce que l'administrateur le
 * ferme, le temps de noter les adresses.
 */
function warnUnnotifiedMembers({ failedRecipients }: EventDeletionNotice): void {
  if (failedRecipients.length === 0) return
  toast.warning(
    `E-mail d'annulation non envoyé, à prévenir vous-même : ${failedRecipients.join(', ')}`,
    { duration: Infinity },
  )
}

function notifiedSuffix(notified: number): string {
  if (notified === 0) return ''
  return `, ${notified} e-mail${notified > 1 ? 's' : ''} d'annulation envoyé${notified > 1 ? 's' : ''}`
}

/**
 * useDeleteEvent Hook
 * Supprime un événement (suppression en cascade des créneaux et réservations)
 * API: DELETE /api/admin/events/:id
 */
export const useDeleteEvent = () => {
  const queryClient = useQueryClient()

  const deleteMutation = useMutation({
    mutationFn: async (eventId: string) => {
      const { data } = await api.delete(`/admin/events/${eventId}`, { timeout: DELETE_EVENTS_TIMEOUT_MS })
      return data.data as EventDeletionNotice
    },
    onSuccess: (notice) => {
      queryClient.invalidateQueries({ queryKey: ['events'] })
      toast.success(`Événement supprimé${notifiedSuffix(notice.notified)}`)
      warnUnnotifiedMembers(notice)
    },
    onError: (err) => {
      toast.error(
        userFacingErrorMessage(err, 'La suppression a échoué. Rien n\'a été supprimé, réessayez.')
      )
    }
  })

  return {
    deleteEvent: (eventId: string) => deleteMutation.mutate(eventId),
    isDeleting: deleteMutation.isPending
  }
}

/**
 * useCreateEvent Hook
 * Crée un nouvel événement brouillon via un POST explicite (bouton Créer de la Sheet).
 * Les erreurs sont propagées à l'appelant via mutateAsync pour permettre la
 * gestion différenciée 409 (nom dupliqué) vs autres erreurs dans le composant.
 */
export const useCreateEvent = () => {
  const queryClient = useQueryClient()

  const createMutation = useMutation({
    mutationFn: async (payload: CreateEventInput) => {
      const { data } = await api.post('/admin/events', payload)
      if (!data?.data?.id) throw new Error('Réponse de création invalide')
      return data.data as Event
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['events'] })
    },
  })

  return {
    createEvent: (payload: CreateEventInput) => createMutation.mutateAsync(payload),
    isCreating: createMutation.isPending,
  }
}

/**
 * Type pour la réponse de duplication d'événement
 */
interface DuplicateEventResponse {
  data: Event
}

/**
 * Options pour useDuplicateEvent
 */
interface UseDuplicateEventOptions {
  /** Callback appelé après succès avec l'ID du nouvel événement (ex: pour navigation) */
  onSuccess?: (newEventId: string) => void
}

/**
 * useDuplicateEvent Hook
 * Duplique un événement existant
 * API: POST /api/admin/events/:id/duplicate
 *
 * Story 10-4: Dupliquer un Événement
 *
 * Comportement:
 * - Crée une copie avec le nom suffixé " (copie)"
 * - L'état est forcé à "Brouillon" (isPublished = false)
 * - Les créneaux et utilisateurs ne sont pas copiés
 * - Accepte un callback onSuccess pour la navigation vers l'édition
 *
 * @param options - Options de configuration (callback onSuccess)
 */
export const useDuplicateEvent = (options?: UseDuplicateEventOptions) => {
  const queryClient = useQueryClient()

  const duplicateMutation = useMutation({
    mutationFn: async (eventId: string): Promise<{ newEventId: string }> => {
      const { data } = await api.post<DuplicateEventResponse>(`/admin/events/${eventId}/duplicate`)
      return { newEventId: data.data.id }
    },
    onSuccess: ({ newEventId }) => {
      queryClient.invalidateQueries({ queryKey: ['events'] })
      toast.success('Événement dupliqué avec succès')
      // Appeler le callback onSuccess personnalisé si fourni (pour la navigation)
      options?.onSuccess?.(newEventId)
    },
    onError: (err) => {
      toast.error(
        userFacingErrorMessage(err, 'La duplication a échoué. Aucune copie n\'a été créée, réessayez.')
      )
    }
  })

  return {
    duplicateEvent: (eventId: string) => duplicateMutation.mutate(eventId),
    isDuplicating: duplicateMutation.isPending,
    newEventId: duplicateMutation.data?.newEventId
  }
}

/**
 * Type de retour pour la suppression en masse d'événements.
 */
interface BulkDeleteEventsResult extends EventDeletionNotice {
  deleted: number
  deletedBookings: number
  notFound: number
}

/**
 * useBulkDeleteEvents Hook
 * Suppression en masse d'événements avec confirmation.
 * Invalide les caches événements et statistiques après succès.
 */
export const useBulkDeleteEvents = () => {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (ids: string[]) => {
      const res = await api.post('/admin/events/bulk-delete', { ids }, { timeout: DELETE_EVENTS_TIMEOUT_MS })
      return res.data as BulkDeleteEventsResult
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['events'] })
      queryClient.invalidateQueries({ queryKey: ['stats'] })

      const bookingMsg = data.deletedBookings > 0
        ? ` (${counted(data.deletedBookings, 'réservation supprimée', 'réservations supprimées')})`
        : ''

      if (data.deleted > 0) {
        toast.success(`${counted(data.deleted, 'événement supprimé', 'événements supprimés')}${bookingMsg}${notifiedSuffix(data.notified)}`)
        warnUnnotifiedMembers(data)
      } else {
        toast.error('Aucune suppression effectuée')
      }
    },
    onError: (err) => {
      toast.error(
        userFacingErrorMessage(err, 'La suppression a échoué. Aucun événement n\'a été supprimé, réessayez.')
      )
    },
  })
}

/**
 * Generate the public URL for an event
 * @param eventId - The UUID of the event
 * @returns The full public URL for the event
 */
export function getEventPublicUrl(eventId: string): string {
  const baseUrl = window.location.origin
  return `${baseUrl}/events/${eventId}`
}

// Réexport des hooks de statistiques pour convenience
// useAllEventsStats est utilisé par EventsListPage
export { useAllEventsStats } from './useStats'
