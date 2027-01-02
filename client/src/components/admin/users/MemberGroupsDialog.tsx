import { useRef, useState, type FormEvent } from 'react'
import { flushSync } from 'react-dom'
import { useIsMutating } from '@tanstack/react-query'
import { MEMBER_GROUP_NAME_FORBIDDEN, MEMBER_GROUP_NAME_MAX, type AdminMemberGroup, type MemberGroup } from '@timepick/shared'
import { Pencil, Tags, Trash2 } from 'lucide-react'
import { Banner, BannerDescription } from '@/components/ui/banner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Typography } from '@/components/ui/typography'
import {
  isMemberGroupNameTaken,
  MEMBER_GROUPS_KEY,
  useDeleteMemberGroup,
  useMemberGroups,
  useSaveMemberGroup,
  useSetMemberGroupsVisibility,
} from '@/hooks/useMemberGroups'
import { userFacingErrorMessage } from '@/lib/userFacingErrorMessage'
import { noPasswordManager } from '@/lib/passwordManagers'
import { cn } from '@/lib/utils'

const NEW_GROUP_FIELD_ID = 'group-name-new'
const deleteButtonId = (groupId: string) => `group-delete-${groupId}`

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** Référence de ligne : amène dans la partie visible de la liste le groupe qui vient d'être créé. */
const scrollIntoView = (row: HTMLLIElement | null) => row?.scrollIntoView({ block: 'nearest' })

const countLabel = (count: number) => (count > 1 ? `${count} membres` : `${count} membre`)

function nameProblem(name: string): string | null {
  if (!name) return 'Renseignez le nom du groupe.'
  if (name.length > MEMBER_GROUP_NAME_MAX) return `Le nom compte au plus ${MEMBER_GROUP_NAME_MAX} caractères.`
  if (MEMBER_GROUP_NAME_FORBIDDEN.test(name)) return 'Le nom ne peut contenir ni virgule ni point-virgule.'
  return null
}

/** Échec d'une action de la fenêtre restée ouverte : dans la fenêtre, jamais en toast (R15). */
function FailureBanner({ error, message }: { error: unknown; message: string }) {
  if (!error) return null
  return (
    <Banner variant="destructive">
      <BannerDescription>{userFacingErrorMessage(error, message)}</BannerDescription>
    </Banner>
  )
}

interface GroupNameFormProps {
  /** Groupe à renommer ; absent : création. */
  group?: AdminMemberGroup
  groups: AdminMemberGroup[]
  onSaved: (saved: MemberGroup) => void
  onCancel?: () => void
}

/** Création ou renommage d'un groupe : un champ et son bouton. */
function GroupNameForm({ group, groups, onSaved, onCancel }: GroupNameFormProps) {
  const [name, setName] = useState(group?.name ?? '')
  const { mutate: save, isPending, error, reset } = useSaveMemberGroup()
  const id = group ? `group-name-${group.id}` : NEW_GROUP_FIELD_ID
  const trimmed = name.trim()
  const problem = nameProblem(trimmed)
  // À la création, la ligne d'aide est toujours là : le motif s'y substitue sans décaler le champ.
  const hint =
    problem ?? (group ? null : `${MEMBER_GROUP_NAME_MAX} caractères au plus, sans virgule ni point-virgule.`)
  const isNameRefused = isMemberGroupNameTaken(error)
  // Le refus tombe quand le groupe qui portait ce nom est renommé ou supprimé. Il doit
  // d'abord avoir été vu dans la liste : créé par quelqu'un d'autre, il n'y est pas encore.
  const isListed = groups.some((g) => sameName(g.name, trimmed))
  const [listedRefusal, setListedRefusal] = useState<unknown>(null)
  if (isNameRefused && isListed && listedRefusal !== error) setListedRefusal(error)
  const isTaken = isNameRefused && (isListed || listedRefusal !== error)

  const inputRef = useRef<HTMLInputElement>(null)
  /** Le bouton, désactivé pendant l'enregistrement, a perdu le focus : le rendre au champ. */
  const refocus = () => {
    const active = document.activeElement
    if (active === document.body || inputRef.current?.form?.contains(active)) inputRef.current?.focus()
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (isPending || problem) return
    if (trimmed === group?.name) return onCancel?.()
    save(
      { id: group?.id, name: trimmed },
      {
        onSuccess: (saved) => {
          // Un nom tapé pendant l'enregistrement du précédent est conservé.
          setName((current) => (current.trim() === trimmed ? '' : current))
          if (!group) refocus()
          onSaved(saved)
        },
        onError: refocus,
      },
    )
  }

  return (
    <form onSubmit={submit} className="w-full space-y-1.5" noValidate>
      <Label htmlFor={id} className={group ? 'sr-only' : undefined}>
        {group ? `Nouveau nom du groupe ${group.name}` : 'Nouveau groupe'}
      </Label>
      {hint && (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Input
          ref={inputRef}
          id={id}
          {...noPasswordManager}
          value={name}
          onChange={(event) => {
            setName(event.target.value)
            if (error) reset()
          }}
          placeholder="Ex : Informatique"
          className={cn('min-w-40 flex-1', group && 'max-sm:basis-full')}
          aria-invalid={isTaken || (trimmed !== '' && problem !== null) || undefined}
          aria-describedby={[hint && `${id}-hint`, isTaken && `${id}-error`].filter(Boolean).join(' ') || undefined}
          autoFocus={group !== undefined}
        />
        {group && (
          <Button type="button" variant="outline" onClick={onCancel} disabled={isPending}>
            Annuler
          </Button>
        )}
        <Button
          type="submit"
          disabled={isPending || problem !== null}
          aria-describedby={problem ? `${id}-hint` : undefined}
        >
          {group ? 'Renommer' : 'Ajouter'}
        </Button>
      </div>
      {isTaken ? (
        <p id={`${id}-error`} className="text-xs text-destructive" role="alert">
          {userFacingErrorMessage(error, 'Ce nom est déjà utilisé par un autre groupe.')}
        </p>
      ) : (
        <FailureBanner
          error={isNameRefused ? null : error}
          message="L'enregistrement du groupe a échoué. Votre saisie est toujours à l'écran, réessayez."
        />
      )}
    </form>
  )
}

/** Les membres voient-ils leurs propres groupes ? Prend effet dès la bascule. */
function VisibilitySetting({ visible }: { visible: boolean }) {
  const { mutate: setVisibility, isPending, error } = useSetMemberGroupsVisibility()
  return (
    <div className="space-y-3 border-t pt-4">
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-1">
          <Label htmlFor="member-groups-visible">Montrer à chaque membre ses groupes</Label>
          <p id="member-groups-visible-help" className="text-xs text-muted-foreground">
            Dans « Mon agenda » et « Profil ». Il ne voit que les siens, jamais la liste des groupes.
          </p>
        </div>
        <Switch
          id="member-groups-visible"
          checked={visible}
          onCheckedChange={(checked) => setVisibility(checked)}
          disabled={isPending}
          aria-describedby="member-groups-visible-help"
        />
      </div>
      <FailureBanner error={error} message="Le réglage n'a pas été enregistré. Il est inchangé, réessayez." />
    </div>
  )
}

/** Étape de confirmation, à la place de la liste : pas de seconde fenêtre par-dessus la première. */
function DeleteGroupStep({ group, onClose }: { group: AdminMemberGroup; onClose: (focusId: string) => void }) {
  const { mutate: remove, isPending, error } = useDeleteMemberGroup()
  return (
    <>
      <DialogHeader>
        <DialogTitle className="[overflow-wrap:anywhere]">Supprimer le groupe « {group.name} » ?</DialogTitle>
        <DialogDescription>
          <span id="group-delete-consequence">
            {group.memberCount > 0
              ? `Le classement de ${countLabel(group.memberCount)} est perdu. Les comptes, les invitations et les réservations ne changent pas.`
              : 'Ce groupe ne contient aucun membre.'}
          </span>
        </DialogDescription>
      </DialogHeader>
      <FailureBanner
        error={error}
        message="La suppression du groupe a échoué. Il est toujours enregistré, réessayez."
      />
      <DialogFooter className="max-sm:[&>button]:flex-1">
        <Button
          variant="outline"
          autoFocus
          aria-describedby="group-delete-consequence"
          disabled={isPending}
          onClick={() => onClose(deleteButtonId(group.id))}
        >
          Annuler
        </Button>
        <Button
          variant="outline-destructive"
          disabled={isPending}
          onClick={() => remove(group, { onSuccess: () => onClose(NEW_GROUP_FIELD_ID) })}
        >
          {isPending ? 'Suppression…' : 'Supprimer'}
        </Button>
      </DialogFooter>
    </>
  )
}

/**
 * Bouton « Groupes » de la page Membres et sa fenêtre : créer, renommer et
 * supprimer les groupes, et choisir si chaque membre voit les siens.
 */
export function MemberGroupsDialog() {
  const { data, isLoadingError } = useMemberGroups()
  // Une écriture en cours retient la fenêtre : son échec s'y affiche. Hors ligne, la
  // requête attend le réseau : ne pas enfermer l'administrateur pour autant.
  const isWriting =
    useIsMutating({ mutationKey: MEMBER_GROUPS_KEY, predicate: (mutation) => !mutation.state.isPaused }) > 0
  const [open, setOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  // Ligne qui reprend le focus quand son formulaire de renommage se referme.
  const [lastEditedId, setLastEditedId] = useState<string | null>(null)
  const [createdId, setCreatedId] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<AdminMemberGroup | null>(null)

  const groups = data?.groups ?? []

  const stopEditing = () => {
    setLastEditedId(editingId)
    setEditingId(null)
  }
  const stopDeleting = (focusId: string) => {
    // La liste doit être réaffichée avant de pouvoir y rendre le focus.
    flushSync(() => setDeleting(null))
    document.getElementById(focusId)?.focus()
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (isWriting) return
        setOpen(next)
        setEditingId(null)
        setLastEditedId(null)
        setCreatedId(null)
        setDeleting(null)
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline">
          <Tags />
          Groupes
        </Button>
      </DialogTrigger>
      <DialogContent
        className="max-h-[92dvh] grid-cols-1 overflow-y-auto sm:max-w-lg"
        onEscapeKeyDown={(event) => {
          // Échap quitte d'abord l'étape en cours, la fenêtre ensuite.
          if (!deleting && !editingId) return
          event.preventDefault()
          if (isWriting) return
          if (deleting) stopDeleting(deleteButtonId(deleting.id))
          else stopEditing()
        }}
      >
        {deleting ? (
          <DeleteGroupStep group={deleting} onClose={stopDeleting} />
        ) : (
          <DialogHeader>
            <DialogTitle>Groupes de membres</DialogTitle>
            <DialogDescription>
              Classez les membres (commissions, équipes…) pour les retrouver et les inviter d'un coup. Un membre peut
              avoir plusieurs groupes.
            </DialogDescription>
          </DialogHeader>
        )}

        {/* Masquée, pas démontée, pendant une confirmation : le nom en cours de saisie est conservé. */}
        <div className="space-y-4" hidden={deleting !== null}>
          {isLoadingError ? (
            <Banner variant="destructive">
              <BannerDescription>Les groupes n'ont pas pu être chargés. Rechargez la page.</BannerDescription>
            </Banner>
          ) : !data ? (
            <Typography variant="body-sm" color="muted">
              Chargement…
            </Typography>
          ) : (
            <>
              <GroupNameForm groups={groups} onSaved={(saved) => setCreatedId(saved.id)} />

              {groups.length === 0 ? (
                <Typography variant="body-sm" color="muted">
                  Aucun groupe pour le moment.
                </Typography>
              ) : (
                // 27rem : le reste de la fenêtre. La liste prend la hauteur d'écran qui reste.
                <ul className="max-h-[max(16rem,calc(100dvh-27rem))] divide-y overflow-y-auto rounded-md border">
                  {groups.map((group) => (
                    <li
                      key={group.id}
                      ref={group.id === createdId ? scrollIntoView : undefined}
                      className="flex items-center gap-2 px-3 py-2"
                    >
                      {editingId === group.id ? (
                        <GroupNameForm group={group} groups={groups} onSaved={stopEditing} onCancel={stopEditing} />
                      ) : (
                        <>
                          <span className="min-w-0 flex-1 text-sm font-medium [overflow-wrap:anywhere]">
                            {group.name}
                          </span>
                          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                            {countLabel(group.memberCount)}
                          </span>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Renommer le groupe ${group.name}`}
                            autoFocus={lastEditedId === group.id}
                            onClick={() => setEditingId(group.id)}
                          >
                            <Pencil aria-hidden="true" />
                          </Button>
                          <Button
                            id={deleteButtonId(group.id)}
                            variant="ghost"
                            size="icon-sm"
                            className="text-destructive hover:text-destructive"
                            aria-label={`Supprimer le groupe ${group.name}`}
                            onClick={() => setDeleting(group)}
                          >
                            <Trash2 aria-hidden="true" />
                          </Button>
                        </>
                      )}
                    </li>
                  ))}
                </ul>
              )}

              <VisibilitySetting visible={data.visibleToMembers} />
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
