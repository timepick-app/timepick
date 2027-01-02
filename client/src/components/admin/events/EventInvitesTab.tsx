import { useMemo, useRef, useState } from 'react'
import { Mail, UserPlus, AlertTriangle, Users } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Typography } from '@/components/ui/typography'
import { Skeleton } from '@/components/ui/skeleton'
import { Alert, AlertTitle, AlertDescription } from '@/components/ui/alert'
import { Banner, BannerDescription } from '@/components/ui/banner'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { DataTable, DataTableBulkActions } from '@/components/ui/data-table'
import { EventCancellationNotificationsSection } from '@/components/admin/EventCancellationNotificationsSection'
import { getInvitesColumns, INVITE_STATUS_OPTIONS } from './invitesColumns'
import { AddInvitesDialog } from './AddInvitesDialog'
import { useInvitationStatus } from '@/hooks/useInvitationStatus'
import { useInvitations } from '@/hooks/useInvitations'
import { useInvitationEligibility } from '@/hooks/useInvitationEligibility'
import { useRemoveEventUser } from '@/hooks/useEvents'
import { useFocusReturn } from '@/hooks/useFocusReturn'
import { counted } from '@/lib/counted'

const SEND_DISABLED_REASON_ID = 'send-invitations-disabled-reason'
const NOBODY_LEFT_REASON_ID = 'send-invitations-nobody-left'
const HIDDEN_BY_DEFAULT = { columnVisibility: { role: false, selectedAt: false } }

interface EventInvitesTabProps {
  eventId: string
  isPublished?: boolean
}

/**
 * Onglet « Invités » fusionné (Drawbridge #42/#43/#44).
 * Hub unique du cycle d'invitation : ajouter → envoyer → suivre → relancer →
 * retirer, sur une seule source (useInvitationStatus) et un seul tableau DS.
 * Remplace l'ancien empilement Invités + Emails→Invitations→(Envoyer|Statut).
 */
export function EventInvitesTab({ eventId, isPublished }: EventInvitesTabProps) {
  const { users, isLoading, error, refetch } = useInvitationStatus(eventId)
  const { sendInvitations, isSending, resendInvitation, isResending } = useInvitations(eventId)
  const { data: eligibility, isLoading: isCheckingEligibility } = useInvitationEligibility(eventId)
  const { removeEventUser, isRemoving } = useRemoveEventUser()

  const [addOpen, setAddOpen] = useState(false)
  const [confirmSendOpen, setConfirmSendOpen] = useState(false)
  const [skipBooked, setSkipBooked] = useState(false)
  const addRef = useRef<HTMLButtonElement>(null)
  const { onCloseAutoFocus, remember } = useFocusReturn(confirmSendOpen, () => addRef.current)
  const [removeTarget, setRemoveTarget] = useState<string[] | null>(null)

  const counts = useMemo(() => {
    const c = { total: users.length, pending: 0, sent: 0, clicked: 0, failed: 0 }
    for (const u of users) c[u.invitationStatus] += 1
    return c
  }, [users])

  const pending = useMemo(() => users.filter((u) => u.invitationStatus === 'pending'), [users])
  const unbooked = pending.filter((u) => u.bookingCount === 0)
  const bookedCount = pending.length - unbooked.length
  const recipients = skipBooked ? unbooked : pending
  const nobodyLeft = recipients.length === 0
  const currentIds = useMemo(() => users.map((u) => u.id), [users])

  const isMutating = isSending || isResending || isRemoving

  const showNotPublished = isPublished === false
  const sendDisabledReason =
    eligibility && !eligibility.canSend
      ? eligibility.errorMessage || "Impossible d'envoyer des invitations"
      : null

  const columns = useMemo(
    () =>
      getInvitesColumns({
        onResend: resendInvitation,
        onRemove: (userId) => setRemoveTarget([userId]),
        isMutating,
      }),
    [resendInvitation, isMutating]
  )

  const toolbarActions = (
    <>
      <Button
        size="sm"
        onClick={(e) => {
          setSkipBooked(false)
          remember(e.currentTarget)
          setConfirmSendOpen(true)
        }}
        disabled={
          pending.length === 0 || isSending || isCheckingEligibility || !!sendDisabledReason
        }
        aria-describedby={sendDisabledReason ? SEND_DISABLED_REASON_ID : undefined}
        aria-label={`Envoyer une invitation aux ${pending.length} invités en attente`}
      >
        <Mail className="h-4 w-4" aria-hidden="true" />
        Envoyer ({pending.length})
      </Button>
      <Button ref={addRef} variant="outline" size="sm" onClick={() => setAddOpen(true)} aria-label="Ajouter des invités">
        <UserPlus className="h-4 w-4" aria-hidden="true" />
        Ajouter
      </Button>
    </>
  )

  return (
    <div className="space-y-4">
      <EventCancellationNotificationsSection eventId={eventId} />

      {/* Sans créneau à venir, l'envoi est bloqué et son motif est dit plus bas (R11) :
          la bannière ne parle que de la publication, sans promettre un envoi impossible. */}
      {showNotPublished && (
        <Alert variant="warning">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Événement non publié</AlertTitle>
          <AlertDescription>
            {sendDisabledReason
              ? "Les invités ne pourront pas accéder à l'événement tant qu'il n'est pas publié."
              : "Vous pouvez envoyer les invitations en avance, mais les invités ne pourront pas accéder à l'événement tant qu'il n'est pas publié."}
          </AlertDescription>
        </Alert>
      )}

      <div className="space-y-1">
        <Typography variant="h3" as="h2">
          Invités &amp; invitations
        </Typography>
        {/* Liste non chargée : nombres inconnus, des zéros contrediraient l'encadré d'erreur. */}
        {!error && (
          <p className="text-sm text-muted-foreground">
            {counts.total} invité{counts.total > 1 ? 's' : ''} · {counts.pending} en attente ·{' '}
            {counts.sent} envoyée{counts.sent > 1 ? 's' : ''} · {counts.clicked} cliquée
            {counts.clicked > 1 ? 's' : ''} ·{' '}
            <span className={counts.failed > 0 ? 'font-medium text-destructive' : ''}>
              {counts.failed} échec{counts.failed > 1 ? 's' : ''}
            </span>
          </p>
        )}
      </div>

      {sendDisabledReason && (
        <p id={SEND_DISABLED_REASON_ID} className="text-xs text-muted-foreground">
          {sendDisabledReason}. Aucune invitation ne peut partir tant que ce n'est pas corrigé.
        </p>
      )}

      {isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      ) : error ? (
        <Banner variant="destructive">
          <BannerDescription className="space-y-2">
            <p>{error}</p>
            <Button variant="outline-destructive" size="sm" onClick={() => refetch()}>
              Réessayer
            </Button>
          </BannerDescription>
        </Banner>
      ) : users.length === 0 ? (
        <div className="rounded-lg border border-dashed p-8 text-center">
          <Users className="mx-auto h-10 w-10 text-muted-foreground" aria-hidden="true" />
          <p className="mt-3 text-sm text-muted-foreground">
            Aucun invité pour le moment. Ajoutez des invités pour commencer.
          </p>
          <Button className="mt-4" onClick={() => setAddOpen(true)}>
            <UserPlus className="h-4 w-4" aria-hidden="true" />
            Ajouter des invités
          </Button>
        </div>
      ) : (
        <DataTable
          columns={columns}
          data={users}
          getRowId={(u) => u.id}
          // La page est plafonnée à 896 px : au-delà, statut et actions sortiraient du tableau.
          initialState={HIDDEN_BY_DEFAULT}
          searchPlaceholder="Rechercher par nom ou e-mail…"
          facetedFilters={[
            { columnId: 'invitationStatus', title: 'Statut', options: INVITE_STATUS_OPTIONS },
          ]}
          toolbarActions={toolbarActions}
          emptyMessage="Aucun invité avec ce statut."
          renderBulkActions={(table) => {
            const selected = table.getFilteredSelectedRowModel().rows
            const ids = selected.map((r) => r.original.id)
            return (
              <DataTableBulkActions table={table} entityName="invité">
                <Button
                  variant="outline-destructive"
                  size="sm"
                  disabled={isMutating}
                  onClick={() => setRemoveTarget(ids)}
                >
                  Retirer ({ids.length})
                </Button>
                <Button
                  size="sm"
                  disabled={isMutating || !!sendDisabledReason}
                  aria-describedby={sendDisabledReason ? SEND_DISABLED_REASON_ID : undefined}
                  onClick={() => {
                    sendInvitations({ userIds: ids })
                    table.resetRowSelection()
                  }}
                >
                  <Mail className="h-4 w-4" aria-hidden="true" />
                  Envoyer ({ids.length})
                </Button>
              </DataTableBulkActions>
            )
          }}
        />
      )}

      <AddInvitesDialog
        eventId={eventId}
        open={addOpen}
        onOpenChange={setAddOpen}
        currentSelectedIds={currentIds}
      />

      <Dialog open={confirmSendOpen} onOpenChange={setConfirmSendOpen}>
        <DialogContent position="bottom-on-phone" onCloseAutoFocus={onCloseAutoFocus}>
          <DialogHeader className="text-left">
            <DialogTitle>Envoyer les invitations</DialogTitle>
            <DialogDescription aria-live="polite" aria-atomic="true">
              {nobodyLeft ? (
                <span id={NOBODY_LEFT_REASON_ID}>
                  Aucune invitation à envoyer :{' '}
                  {bookedCount > 0
                    ? 'tous les membres en attente sont déjà inscrits.'
                    : "plus aucun membre n'est en attente."}
                </span>
              ) : (
                <>
                  Vous êtes sur le point d'envoyer {recipients.length} invitation
                  {recipients.length > 1 ? 's' : ''} par <span className="whitespace-nowrap">e-mail</span>.
                </>
              )}
              {bookedCount > 0 && !nobodyLeft && (
                <span className="mt-2 block">
                  {counted(pending.length, 'membre')} en attente,{' '}
                  {bookedCount < pending.length && `dont ${bookedCount} `}
                  {bookedCount === pending.length && bookedCount > 1 && 'tous '}
                  déjà inscrit{bookedCount > 1 ? 's' : ''} à un créneau.
                </span>
              )}
              {showNotPublished && (
                <span className="mt-2 block text-amber-600">Attention : l&apos;événement n&apos;est pas encore publié.</span>
              )}
            </DialogDescription>
          </DialogHeader>
          {bookedCount > 0 && (
            <div className="flex items-center gap-2">
              <Checkbox
                id="send-skip-booked"
                checked={skipBooked}
                onCheckedChange={(value) => setSkipBooked(value === true)}
              />
              <label htmlFor="send-skip-booked" className="cursor-pointer py-1 text-sm">
                Ne pas envoyer aux membres déjà inscrits
              </label>
            </div>
          )}
          {sendDisabledReason && (
            <p id={`${SEND_DISABLED_REASON_ID}-dialog`} className="text-xs text-muted-foreground">
              {sendDisabledReason}. Aucune invitation ne peut partir tant que ce n'est pas corrigé.
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmSendOpen(false)} disabled={isSending}>
              Annuler
            </Button>
            <Button
              onClick={() => {
                sendInvitations({ userIds: recipients.map((u) => u.id) })
                // « Envoyer » se désactive pendant l'envoi et ne peut pas reprendre le focus.
                remember(addRef.current)
                setConfirmSendOpen(false)
              }}
              disabled={isSending || nobodyLeft || !!sendDisabledReason}
              aria-describedby={
                sendDisabledReason
                  ? `${SEND_DISABLED_REASON_ID}-dialog`
                  : nobodyLeft
                    ? NOBODY_LEFT_REASON_ID
                    : undefined
              }
            >
              {isSending ? 'Envoi en cours...' : "Confirmer l'envoi"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={removeTarget !== null} onOpenChange={(open) => !open && setRemoveTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Retirer {removeTarget?.length ?? 0} invité{(removeTarget?.length ?? 0) > 1 ? 's' : ''} ?
            </AlertDialogTitle>
            <AlertDialogDescription>
              {(removeTarget?.length ?? 0) > 1 ? 'Ces personnes' : 'Cette personne'} n'auront plus
              accès à l'événement. Vous pourrez les ré-ajouter ensuite.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annuler</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                removeTarget?.forEach((id) => removeEventUser(eventId, id))
                setRemoveTarget(null)
              }}
            >
              Retirer
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
