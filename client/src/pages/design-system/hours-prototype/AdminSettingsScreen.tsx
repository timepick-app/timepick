import { useState, type FormEvent } from 'react'
import { Check } from 'lucide-react'
import { MoreHorizontal, Pencil, Plus, Star, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { formatMinutes } from '@/lib/formatMinutes'
import { formatIsoDay } from '@/lib/datetime'
import { PageHeader } from './PageHeader'
import {
  entriesForMember,
  durationMinutes,
  isCounted,
  nextFreeColor,
  suggestTypeCode,
  type HourType,
  type ProtoState,
  type TypeColor,
} from './model'
import { useHoursStore } from './store'
import { HourTypeDot } from '@/components/hours/HourTypeDot'
import { HOUR_TYPE_COLORS } from '@timepick/shared'
import { CategoryDot, categoryColorLabels, customCodeInk, isHexColor } from '@/components/ui/category-dot'

const LAST_TYPE_REASON = "Il faut au moins un type d'heures."

function plural(count: number, one: string, many: string): string {
  return `${count} ${count > 1 ? many : one}`
}

function typeUsage(state: ProtoState, typeId: string) {
  const events = state.events.filter((e) => e.typeId === typeId).length
  const slots = state.slots.filter((s) => s.typeId === typeId).length
  const declared = state.declarations
    .filter((d) => d.typeId === typeId)
    .reduce((sum, d) => sum + durationMinutes(d.start, d.end), 0)
  const total = state.members
    .flatMap((m) => entriesForMember(state, m.id))
    .filter((e) => isCounted(e) && e.typeId === typeId)
    .reduce((sum, e) => sum + durationMinutes(e.start, e.end), 0)
  const declarations = state.declarations.filter(
    (d) => d.typeId === typeId,
  ).length
  return {
    events,
    slots,
    declared,
    total,
    inUse: events + slots + declarations > 0,
  }
}

type TypeDialog =
  | { kind: 'create' }
  | { kind: 'rename'; type: HourType }
  | { kind: 'delete'; type: HourType }

function TypeNameDialog({
  dialog,
  onClose,
}: {
  dialog: Extract<TypeDialog, { kind: 'create' | 'rename' }>
  onClose: () => void
}) {
  const { state, createType, updateType } = useHoursStore()
  const editing = dialog.kind === 'rename' ? dialog.type : null
  const [name, setName] = useState(editing?.name ?? '')
  const [code, setCode] = useState(editing?.code ?? '')
  const [codeTouched, setCodeTouched] = useState(editing !== null)
  const [color, setColor] = useState<TypeColor>(
    editing?.color ?? nextFreeColor(state.types),
  )
  const [customHex, setCustomHex] = useState<string>(
    editing && isHexColor(editing.color) ? editing.color : '#3366cc',
  )
  const customValid = isHexColor(customHex)
  const customSelected = isHexColor(color)
  const trimmed = name.trim()
  const shownCode = codeTouched
    ? code
    : suggestTypeCode(trimmed, state.types, editing?.id ?? null)
  const finalCode = shownCode.trim()
  const codeTaken = state.types.some(
    (t) =>
      t.id !== editing?.id && t.code.toLowerCase() === finalCode.toLowerCase(),
  )
  const duplicate = state.types.some(
    (t) =>
      t.id !== editing?.id && t.name.toLowerCase() === trimmed.toLowerCase(),
  )
  const reason = !trimmed
    ? "Renseignez le nom du type d'heures."
    : duplicate
      ? 'Ce nom est déjà utilisé par un autre type.'
      : finalCode.length < 1 || finalCode.length > 2
        ? 'Le code court compte 1 ou 2 caractères.'
        : codeTaken
          ? 'Ce code est déjà utilisé par un autre type.'
          : customSelected && !customValid
            ? 'La couleur personnalisée s’écrit #RRGGBB.'
            : null

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (reason) return
    const fields = { name: trimmed, code: finalCode, color }
    if (editing) updateType(editing.id, fields)
    else createType(fields)
    toast.success(editing ? 'Type modifié.' : 'Type ajouté.')
    onClose()
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {editing ? "Modifier le type d'heures" : "Ajouter un type d'heures"}
        </DialogTitle>
        <DialogDescription>
          {editing
            ? 'Modifier le nom, le code ou la couleur ne change aucun chiffre.'
            : 'Les membres pourront ensuite choisir ce type en déclarant leurs heures.'}
        </DialogDescription>
      </DialogHeader>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <div className="space-y-2">
          <Label htmlFor="type-name">Nom</Label>
          <Input
            id="type-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={40}
            autoFocus
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="type-code">Code court</Label>
          <Input
            id="type-code"
            value={shownCode}
            onChange={(e) => {
              setCode(e.target.value)
              setCodeTouched(true)
            }}
            maxLength={2}
            className="w-20"
            aria-describedby="type-code-help"
          />
          <p id="type-code-help" className="text-xs text-muted-foreground">
            1 ou 2 caractères, affichés dans la pastille.
          </p>
        </div>
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium leading-none">Couleur</legend>
          <div className="flex flex-wrap gap-2 pt-1">
            {HOUR_TYPE_COLORS.map((key) => (
              <label
                key={key}
                title={categoryColorLabels[key]}
                className="relative cursor-pointer"
              >
                <input
                  type="radio"
                  name="type-color"
                  value={key}
                  checked={color === key}
                  onChange={() => setColor(key)}
                  aria-label={categoryColorLabels[key]}
                  className="peer sr-only"
                />
                <span className="relative flex size-8 items-center justify-center rounded-full ring-offset-background peer-focus-visible:ring-[3px] peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2 peer-checked:ring-2 peer-checked:ring-foreground peer-checked:ring-offset-2">
                  <CategoryDot color={key} code="" label={categoryColorLabels[key]} decorative className="size-8" />
                  {color === key && (
                    <Check className="absolute size-4 text-category-foreground" aria-hidden="true" />
                  )}
                </span>
              </label>
            ))}
            <label
              title="Personnalisée"
              className="relative cursor-pointer"
            >
              <input
                type="radio"
                name="type-color"
                value="custom"
                checked={customSelected}
                onChange={() => {
                  if (customValid) setColor(customHex as `#${string}`)
                  else setColor('#3366cc')
                }}
                aria-label="Personnalisée"
                className="peer sr-only"
              />
              <span
                style={
                  isHexColor(customHex)
                    ? { backgroundColor: customHex, color: customCodeInk(customHex).color }
                    : undefined
                }
                className="flex size-8 items-center justify-center rounded-full border border-dashed border-foreground/40 ring-offset-background peer-focus-visible:ring-[3px] peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2 peer-checked:ring-2 peer-checked:ring-foreground peer-checked:ring-offset-2"
              >
                {customSelected ? (
                  <Check className="size-4" aria-hidden="true" />
                ) : (
                  <Plus className="size-4" aria-hidden="true" />
                )}
              </span>
            </label>
          </div>
          {customSelected && (
            <div className="flex items-center gap-2 pt-1">
              <input
                type="color"
                aria-label="Choisir la couleur personnalisée"
                value={customValid ? customHex : '#3366cc'}
                onChange={(e) => {
                  setCustomHex(e.target.value)
                  setColor(e.target.value as `#${string}`)
                }}
                className="h-9 w-12 cursor-pointer rounded-md border border-input bg-background p-1"
              />
              <Input
                aria-label="Couleur personnalisée, code hexadécimal"
                value={customHex}
                onChange={(e) => {
                  const v = e.target.value.trim()
                  setCustomHex(v)
                  if (isHexColor(v)) setColor(v)
                }}
                maxLength={7}
                className="w-28 font-mono"
              />
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            Couleur choisie :{' '}
            {isHexColor(color) ? `personnalisée (${color.toLowerCase()})` : categoryColorLabels[color]}.
            {isHexColor(color) && customCodeInk(color).contrast < 4.5
              ? ' Le code sera peu lisible sur cette couleur : préférez une teinte plus claire ou plus foncée.'
              : ''}
          </p>
        </fieldset>
        {reason && (
          <p id="type-name-reason" className="text-xs text-muted-foreground">
            {reason}
          </p>
        )}
        <DialogFooter className="max-sm:[&>button]:flex-1">
          <Button type="button" variant="outline" onClick={onClose}>
            Annuler
          </Button>
          <Button
            type="submit"
            disabled={reason !== null}
            aria-describedby={reason ? 'type-name-reason' : undefined}
          >
            Enregistrer
          </Button>
        </DialogFooter>
      </form>
    </>
  )
}

function TypeDeleteDialog({
  type,
  onClose,
}: {
  type: HourType
  onClose: () => void
}) {
  const { state, deleteType } = useHoursStore()
  const usage = typeUsage(state, type.id)
  const others = state.types.filter((t) => t.id !== type.id)
  const [replacementId, setReplacementId] = useState('')
  const replacement = others.find((t) => t.id === replacementId)
  const needsReplacement = usage.inUse || type.isDefault
  const reason =
    needsReplacement && !replacement
      ? 'Choisissez le type de remplacement.'
      : null

  const confirm = () => {
    if (!replacement) return
    deleteType(type.id, replacement.id)
    toast.success('Type supprimé.')
    onClose()
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Supprimer le type « {type.name} » ?</DialogTitle>
        <DialogDescription>
          {usage.inUse
            ? `${plural(usage.events, 'événement', 'événements')}, ${plural(usage.slots, 'créneau', 'créneaux')} et ${formatMinutes(usage.declared)} déclarées passeront en ${replacement ? replacement.name : 'le type choisi'}.`
            : "Ce type n'est utilisé par aucun événement, créneau ni heure déclarée."}
          {type.isDefault &&
            ` Il est le type par défaut : ${replacement ? `« ${replacement.name} »` : 'le type choisi'} le deviendra.`}
        </DialogDescription>
      </DialogHeader>
      {needsReplacement && (
        <div className="space-y-2">
          <Label htmlFor="type-replacement">Remplacer par</Label>
          <Select value={replacementId} onValueChange={setReplacementId}>
            <SelectTrigger
              id="type-replacement"
              className="w-full text-foreground"
              aria-describedby={reason ? 'type-delete-reason' : undefined}
            >
              <SelectValue placeholder="Choisir un type" />
            </SelectTrigger>
            <SelectContent>
              {others.map((t) => (
                <SelectItem key={t.id} value={t.id}>
                  {t.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {reason && (
        <p id="type-delete-reason" className="text-xs text-muted-foreground">
          {reason}
        </p>
      )}
      <DialogFooter className="max-sm:[&>button]:flex-1">
        <Button variant="outline" onClick={onClose}>
          Annuler
        </Button>
        <Button
          variant="outline-destructive"
          onClick={confirm}
          disabled={reason !== null}
          aria-describedby={reason ? 'type-delete-reason' : undefined}
        >
          Supprimer
        </Button>
      </DialogFooter>
    </>
  )
}

/** Paramètres → Heures : carte Exercices (statique) et carte Types d'heures. */
export function AdminSettingsScreen() {
  const { state, setDefaultType } = useHoursStore()
  const [dialog, setDialog] = useState<TypeDialog | null>(null)
  const isLast = state.types.length === 1

  return (
    <div className="space-y-6">
      <PageHeader title="Paramètres" />
      <h2 className="sr-only">Heures</h2>

      <Card>
        <CardHeader>
          <CardTitle as="h2">Exercices</CardTitle>
          <CardDescription>
            Périodes sur lesquelles les heures réalisées sont comptées (année
            scolaire, trimestre…). Elles peuvent se chevaucher. L'exercice de
            référence est affiché par défaut. Carte inchangée, non interactive
            dans la maquette.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Exercice</TableHead>
                <TableHead>Début</TableHead>
                <TableHead>Fin</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {state.exercises.map((exercise) => (
                <TableRow key={exercise.id}>
                  <TableCell className="font-medium">
                    <span className="flex flex-wrap items-center gap-2">
                      {exercise.name}
                      {exercise.isReference && (
                        <Badge variant="info">Référence</Badge>
                      )}
                    </span>
                  </TableCell>
                  <TableCell className="tabular-nums">
                    {formatIsoDay(exercise.startsOn)}
                  </TableCell>
                  <TableCell className="tabular-nums">
                    {formatIsoDay(exercise.endsOn)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-col gap-4 space-y-0 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-1.5">
            <CardTitle as="h2">Types d'heures</CardTitle>
            <CardDescription>
              Catégories dans lesquelles les heures sont comptées. Avec un seul
              type, aucun choix ni ventilation n'apparaît nulle part.
            </CardDescription>
          </div>
          <div className="flex flex-wrap justify-end gap-2 max-sm:[&>button]:flex-1">
            <Button onClick={() => setDialog({ kind: 'create' })}>
              <Plus aria-hidden="true" />
              Ajouter un type
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {isLast && (
            <p id="last-type-reason" className="text-xs text-muted-foreground">
              {LAST_TYPE_REASON}
            </p>
          )}
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Type</TableHead>
                <TableHead className="hidden sm:table-cell">
                  Événements
                </TableHead>
                <TableHead>Heures</TableHead>
                <TableHead>
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {state.types.map((type) => {
                const usage = typeUsage(state, type.id)
                return (
                  <TableRow key={type.id}>
                    <TableCell className="font-medium">
                      <span className="flex flex-wrap items-center gap-2">
                        {state.types.length >= 2 && (
                          <HourTypeDot type={type} types={state.types} decorative />
                        )}
                        {type.name}
                        {type.isDefault && (
                          <Badge variant="info">Par défaut</Badge>
                        )}
                      </span>
                    </TableCell>
                    <TableCell className="hidden tabular-nums sm:table-cell">
                      {usage.events}
                    </TableCell>
                    <TableCell className="tabular-nums">
                      {formatMinutes(usage.total)}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center justify-end">
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              aria-label={`Actions du type ${type.name}`}
                            >
                              <MoreHorizontal aria-hidden="true" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem
                              onSelect={() =>
                                setDialog({ kind: 'rename', type })
                              }
                            >
                              <Pencil aria-hidden="true" />
                              Modifier
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              disabled={type.isDefault}
                              onSelect={() => {
                                setDefaultType(type.id)
                                toast.success(
                                  `« ${type.name} » est le type par défaut.`,
                                )
                              }}
                            >
                              <Star aria-hidden="true" />
                              Définir par défaut
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              disabled={isLast}
                              aria-describedby={
                                isLast ? 'last-type-reason' : undefined
                              }
                              className="text-destructive focus:text-destructive"
                              onSelect={() =>
                                setDialog({ kind: 'delete', type })
                              }
                            >
                              <Trash2 aria-hidden="true" />
                              Supprimer
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog
        open={dialog !== null}
        onOpenChange={(open) => !open && setDialog(null)}
      >
        <DialogContent className="sm:max-w-md">
          {dialog?.kind === 'delete' ? (
            <TypeDeleteDialog
              key={dialog.type.id}
              type={dialog.type}
              onClose={() => setDialog(null)}
            />
          ) : dialog ? (
            <TypeNameDialog
              key={dialog.kind === 'rename' ? dialog.type.id : 'create'}
              dialog={dialog}
              onClose={() => setDialog(null)}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  )
}
