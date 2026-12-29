import { useState } from 'react'
import { Tag } from 'lucide-react'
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
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useChangeMemberGroupMembers, useMemberGroups } from '@/hooks/useMemberGroups'
import { userFacingErrorMessage } from '@/lib/userFacingErrorMessage'

/** Action groupée : ajouter la sélection à un groupe, ou l'en retirer. La sélection reste, pour enchaîner. */
export function BulkGroupDialog({ userIds }: { userIds: string[] }) {
  const { data } = useMemberGroups()
  const { mutate: change, isPending, isPaused, error, reset } = useChangeMemberGroupMembers()
  const [open, setOpen] = useState(false)
  const [groupId, setGroupId] = useState('')
  const groups = data?.groups ?? []
  if (groups.length === 0) return null

  const group = groups.find((g) => g.id === groupId)
  const apply = (action: 'add' | 'remove') => {
    if (group) change({ group, userIds, action }, { onSuccess: () => setOpen(false) })
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (isPending && !isPaused) return
        setOpen(next)
        setGroupId('')
        reset()
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          <Tag className="h-4 w-4" />
          Modifier les groupes
        </Button>
      </DialogTrigger>
      <DialogContent className="grid-cols-1 sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Modifier les groupes</DialogTitle>
          <DialogDescription>
            Ajoutez {userIds.length > 1 ? `les ${userIds.length} membres sélectionnés` : 'le membre sélectionné'} à un
            groupe, ou retirez-{userIds.length > 1 ? 'les' : 'le'} d'un groupe. {userIds.length > 1 ? 'Leurs' : 'Ses'} autres groupes ne changent pas.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="bulk-group">Groupe</Label>
          <Select value={groupId} onValueChange={setGroupId}>
            <SelectTrigger id="bulk-group">
              <SelectValue placeholder="Choisir un groupe" />
            </SelectTrigger>
            <SelectContent className="max-w-[--radix-select-content-available-width]">
              {groups.map((g) => (
                <SelectItem key={g.id} value={g.id} className="[overflow-wrap:anywhere]">
                  {g.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {!group && (
          <p id="bulk-group-reason" className="text-right text-xs text-muted-foreground">
            Choisissez un groupe pour continuer.
          </p>
        )}
        {error && (
          <Banner variant="destructive">
            <BannerDescription>
              {userFacingErrorMessage(
                error,
                "La modification du groupe a échoué. Votre sélection est toujours là, réessayez.",
              )}
            </BannerDescription>
          </Banner>
        )}
        <DialogFooter className="max-sm:[&>button]:flex-1">
          <Button
            variant="outline"
            onClick={() => apply('remove')}
            disabled={!group || isPending}
            aria-describedby={group ? undefined : 'bulk-group-reason'}
          >
            Retirer du groupe
          </Button>
          <Button
            onClick={() => apply('add')}
            disabled={!group || isPending}
            aria-describedby={group ? undefined : 'bulk-group-reason'}
          >
            Ajouter au groupe
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
