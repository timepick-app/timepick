import { useCallback, useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent } from '@/components/ui/sheet'
import type { AuthUser } from '@/hooks/useAuth'
import { useFocusReturn } from '@/hooks/useFocusReturn'
import { userKey } from '@/hooks/useUsers'
import type { ApiCreateUserInput, ApiUpdateUserInput, User, UserWithBookings } from '@/types/user'
import { SHEET_SHELL_CLASS } from './SheetShell'
import { UserForm, type UserFormStatus } from './UserForm'
import { UserProfile } from './UserProfile'

interface UserModalProps {
  /** `view` : la fiche ; `edit` : la même, ouverte sur son formulaire ; `create` : nouveau membre. */
  mode: 'create' | 'view' | 'edit'
  user?: User
  currentUser: AuthUser | null
  onSave: (data: ApiCreateUserInput | ApiUpdateUserInput) => Promise<void>
  onClose: () => void
}

/**
 * Panneau d'un membre. La fiche s'ouvre en lecture ; « Modifier » affiche le
 * formulaire à sa place, et l'enregistrement y ramène. Quitter un formulaire
 * modifié demande confirmation.
 */
export function UserModal({ mode, user: initialUser, currentUser, onSave, onClose }: UserModalProps) {
  const queryClient = useQueryClient()
  const [user, setUser] = useState(initialUser)
  const [justSaved, setJustSaved] = useState(false)
  const [editing, setEditing] = useState(mode !== 'view')
  // Destination demandée, en attente de confirmation : fermer, ou revenir à la fiche.
  const [leaving, setLeaving] = useState<'close' | 'profile' | null>(null)
  const status = useRef<UserFormStatus>({ dirty: false, busy: false })
  const onStatusChange = useCallback((next: UserFormStatus) => {
    status.current = next
  }, [])

  const contentRef = useRef<HTMLDivElement>(null)
  const editRef = useRef<HTMLButtonElement>(null)
  // Sans déclencheur déclaré, Radix ne rend le focus à personne à la fermeture.
  const [opener] = useState(() => document.activeElement)
  const { onCloseAutoFocus: onConfirmCloseAutoFocus } = useFocusReturn(leaving !== null, () => editRef.current)

  // À l'ouverture, Radix place le focus ; ensuite, il suit la vue affichée.
  const shownEditing = useRef(editing)
  useEffect(() => {
    if (shownEditing.current === editing) return
    shownEditing.current = editing
    if (editing) contentRef.current?.querySelector<HTMLElement>('#firstName')?.focus()
    else editRef.current?.focus()
  }, [editing])

  const go = (to: 'close' | 'profile') => {
    setLeaving(null)
    if (to === 'close') onClose()
    else setEditing(false)
  }
  const leave = (to: 'close' | 'profile') => {
    if (status.current.busy) return
    if (status.current.dirty) setLeaving(to)
    else go(to)
  }

  // La fiche a pu être relue depuis l'ouverture : le formulaire part de ce qu'elle montre.
  const startEditing = (shown: User) => {
    setUser(shown)
    setJustSaved(false)
    setEditing(true)
  }

  const handleSaved = (saved?: User) => {
    if (!saved) return onClose()
    // La fiche montre aussitôt ce qui vient d'être enregistré ; elle est ensuite relue.
    setUser(saved)
    setJustSaved(true)
    queryClient.setQueryData<UserWithBookings>(userKey(saved.id), (current) => current && { ...current, ...saved })
    void queryClient.invalidateQueries({ queryKey: userKey(saved.id) })
    setEditing(false)
  }

  return (
    <>
      <Sheet open onOpenChange={(open) => !open && leave('close')}>
        <SheetContent
          ref={contentRef}
          aria-describedby={undefined}
          className={SHEET_SHELL_CLASS}
          onEscapeKeyDown={(event) => {
            // Échap quitte d'abord le formulaire, la fiche ensuite.
            if (!user || !editing) return
            event.preventDefault()
            leave('profile')
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            if (opener instanceof HTMLElement) opener.focus()
          }}
        >
          {user && !editing ? (
            <UserProfile user={user} justSaved={justSaved} editRef={editRef} onEdit={startEditing} onClose={onClose} />
          ) : (
            <UserForm
              user={user}
              currentUser={currentUser}
              onSave={onSave}
              onSaved={handleSaved}
              onLeave={() => leave(user ? 'profile' : 'close')}
              onStatusChange={onStatusChange}
            />
          )}
        </SheetContent>
      </Sheet>

      <AlertDialog open={leaving !== null} onOpenChange={(open) => !open && setLeaving(null)}>
        <AlertDialogContent className="sm:max-w-md" onCloseAutoFocus={onConfirmCloseAutoFocus}>
          <AlertDialogHeader>
            <AlertDialogTitle>Quitter sans enregistrer ?</AlertDialogTitle>
            <AlertDialogDescription>
              {user ? 'Vos modifications de cette fiche seront perdues.' : 'Ce membre ne sera pas créé et votre saisie sera perdue.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="max-sm:[&>button]:flex-1">
            <AlertDialogCancel>Continuer la saisie</AlertDialogCancel>
            <Button variant="outline-destructive" onClick={() => leaving && go(leaving)}>
              Quitter sans enregistrer
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
