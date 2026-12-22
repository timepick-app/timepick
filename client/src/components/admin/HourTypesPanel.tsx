import { useRef, useState, type FormEvent } from 'react'
import {
  HOUR_TYPE_CODE_PATTERN,
  HOUR_TYPE_COLORS,
  HOUR_TYPE_NAME_MAX,
  type AdminHourType,
  type HourTypeColorKey,
  type HourTypeUsage,
} from '@timepick/shared'
import { MoreHorizontal, Pencil, Plus, Star, Trash2 } from 'lucide-react'
import { HourTypeDot } from '@/components/hours/HourTypeDot'
import { Badge } from '@/components/ui/badge'
import { Banner, BannerDescription } from '@/components/ui/banner'
import { ReportProblemButton } from '@/components/feedback/ReportProblemButton'
import { Button } from '@/components/ui/button'
import {
  CategoryDot,
  categoryColorLabels,
  customCodeInk,
  customFillContrast,
  isHexColor,
  isSeriesColor,
} from '@/components/ui/category-dot'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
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
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import {
  isHourTypeCodeTaken,
  isHourTypeNameTaken,
  useDeleteHourType,
  useHourTypes,
  useHourTypeUsage,
  useSaveHourType,
  useSetDefaultHourType,
} from '@/hooks/useHourTypes'
import { useFocusReturn } from '@/hooks/useFocusReturn'
import { firstFreeHourTypeColor, suggestHourTypeCode } from '@/lib/hourTypes'
import { userFacingErrorMessage } from '@/lib/userFacingErrorMessage'
import { cn } from '@/lib/utils'

const LAST_TYPE_REASON = "Il faut au moins un type d'heures."

type TypeDialog =
  | { kind: 'create' }
  | { kind: 'edit'; type: AdminHourType }
  | { kind: 'delete'; type: AdminHourType }

const plural = (count: number, one: string, many: string) => `${count} ${count > 1 ? many : one}`

/**
 * « 12 événements, 3 créneaux et 40 heures déclarées passeront en … » :
 * volumes non nuls seulement, verbe accordé (« 1 événement passera en … »).
 */
function usageSentence(usage: HourTypeUsage, target: string): string {
  const counts = [usage.events, usage.slots, usage.entries]
  const parts = [
    usage.events > 0 && plural(usage.events, 'événement', 'événements'),
    usage.slots > 0 && plural(usage.slots, 'créneau', 'créneaux'),
    usage.entries > 0 && plural(usage.entries, 'heure déclarée', 'heures déclarées'),
  ].filter((part): part is string => typeof part === 'string')
  const subject = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} et ${parts.at(-1)}` : parts[0]
  const singular = parts.length === 1 && counts.reduce((a, b) => a + b, 0) === 1
  return `${subject} ${singular ? 'passera' : 'passeront'} ${target}.`
}

/**
 * Paramètres → Heures, carte « Types d'heures » : catégories dans lesquelles
 * les heures sont comptées, type par défaut, suppression avec remplaçant.
 */
export function HourTypesPanel() {
  const { data: types = [], isLoading, error } = useHourTypes()
  const { mutate: setDefault, isPending: isSettingDefault } = useSetDefaultHourType()
  const [dialog, setDialog] = useState<TypeDialog | null>(null)
  const isLast = types.length === 1
  const close = () => setDialog(null)
  // Ouvert depuis un menu ⋯ : le focus revient au bouton ⋯ de la ligne, ou à
  // « Ajouter un type » quand la ligne a été supprimée.
  const addRef = useRef<HTMLButtonElement>(null)
  const menuTriggers = useRef(new Map<string, HTMLButtonElement>())
  const focusReturn = useFocusReturn(dialog !== null, () => addRef.current)
  const openDialog = (next: TypeDialog) => {
    focusReturn.remember(next.kind === 'create' ? addRef.current : (menuTriggers.current.get(next.type.id) ?? null))
    setDialog(next)
  }

  return (
    <Card>
      <CardHeader className="flex flex-col gap-4 space-y-0 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1.5">
          <CardTitle as="h2">Types d'heures</CardTitle>
          <CardDescription>
            Catégories dans lesquelles les heures sont comptées. Avec un seul type, aucun choix ni ventilation
            n'apparaît nulle part.
          </CardDescription>
        </div>
        <div className="flex flex-wrap justify-end gap-2 max-sm:[&>button]:flex-1">
          <Button ref={addRef} onClick={() => openDialog({ kind: 'create' })}>
            <Plus aria-hidden="true" />
            Ajouter un type
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {error ? (
          <Banner variant="destructive">
            <BannerDescription>
              <p>
                Les types d'heures n'ont pas pu être chargés. Rechargez la page. <ReportProblemButton inline />
              </p>
            </BannerDescription>
          </Banner>
        ) : isLoading ? (
          <p className="text-sm text-muted-foreground">Chargement...</p>
        ) : (
          <>
            {isLast && (
              <p id="last-type-reason" className="text-xs text-muted-foreground">
                {LAST_TYPE_REASON}
              </p>
            )}
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Type</TableHead>
                  <TableHead>Événements</TableHead>
                  <TableHead>Créneaux</TableHead>
                  <TableHead>Heures déclarées</TableHead>
                  <TableHead>
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {types.map((type) => (
                  <TableRow key={type.id}>
                    <TableCell className="font-medium">
                      <span className="flex flex-wrap items-center gap-2">
                        {/* Un seul type : pas de badge coloré (P2), le nom reste écrit. */}
                        {isLast ? type.name : <HourTypeDot type={type} types={types} shape="badge" />}
                        {type.isDefault && <Badge variant="info">Par défaut</Badge>}
                      </span>
                    </TableCell>
                    <TableCell className="tabular-nums">{type.usage.events}</TableCell>
                    <TableCell className="tabular-nums">{type.usage.slots}</TableCell>
                    <TableCell className="tabular-nums">{type.usage.entries}</TableCell>
                    <TableCell>
                      <div className="flex items-center justify-end">
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button
                              ref={(el) => {
                                if (el) menuTriggers.current.set(type.id, el)
                                else menuTriggers.current.delete(type.id)
                              }}
                              variant="ghost"
                              size="icon-sm"
                              aria-label={`Actions du type ${type.name}`}
                            >
                              <MoreHorizontal aria-hidden="true" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onSelect={() => openDialog({ kind: 'edit', type })}>
                              <Pencil aria-hidden="true" />
                              Modifier
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              disabled={type.isDefault || isSettingDefault}
                              onSelect={() => setDefault(type)}
                            >
                              <Star aria-hidden="true" />
                              Définir par défaut
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              disabled={isLast}
                              aria-describedby={isLast ? 'last-type-reason' : undefined}
                              className="text-destructive focus:text-destructive"
                              onSelect={() => openDialog({ kind: 'delete', type })}
                            >
                              <Trash2 aria-hidden="true" />
                              Supprimer
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </>
        )}
      </CardContent>

      <Dialog open={dialog !== null && dialog.kind !== 'delete'} onOpenChange={(open) => !open && close()}>
        <DialogContent className="sm:max-w-md" onCloseAutoFocus={focusReturn.onCloseAutoFocus}>
          {dialog && dialog.kind !== 'delete' ? (
            <HourTypeForm
              key={dialog.kind === 'edit' ? dialog.type.id : 'create'}
              type={dialog.kind === 'edit' ? dialog.type : null}
              types={types}
              onClose={close}
            />
          ) : null}
        </DialogContent>
      </Dialog>

      <AlertDialog open={dialog?.kind === 'delete'} onOpenChange={(open) => !open && close()}>
        <AlertDialogContent className="sm:max-w-md" onCloseAutoFocus={focusReturn.onCloseAutoFocus}>
          {dialog?.kind === 'delete' ? (
            <HourTypeDeleteForm
              key={dialog.type.id}
              type={dialog.type}
              others={types.filter((t) => t.id !== dialog.type.id)}
              onClose={close}
            />
          ) : null}
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  )
}

/** Couleur proposée à la première sélection de « Personnalisée ». */
const DEFAULT_CUSTOM_COLOR = '#3366cc'
/** Seuil AA du code sur la pastille : en dessous, avertissement sans blocage. */
const CODE_CONTRAST_MIN = 4.5
/** Pastille sans contour : sa couleur pleine doit se détacher de la carte (WCAG 1.4.11). */
const FILL_CONTRAST_MIN = 3

type ColorChoice = HourTypeColorKey | 'custom'

/**
 * Créer ou modifier : même dialogue. Nom, code court (prérempli par
 * l'initiale, sinon la lettre suivante, unique) et couleur (série ou
 * personnalisée, AD-12).
 */
function HourTypeForm({
  type,
  types,
  onClose,
}: {
  type: AdminHourType | null
  types: readonly AdminHourType[]
  onClose: () => void
}) {
  const others = types.filter((t) => t.id !== type?.id)
  const [name, setName] = useState(type?.name ?? '')
  // Code saisi ; `null` tant que l'administrateur n'y a pas touché (création) : le préremplissage suit le nom.
  const [code, setCode] = useState<string | null>(type?.code ?? null)
  const [choice, setChoice] = useState<ColorChoice>(() =>
    type ? (isSeriesColor(type.color) ? type.color : 'custom') : firstFreeHourTypeColor(types),
  )
  const [customHex, setCustomHex] = useState<string>(type && !isSeriesColor(type.color) ? type.color : DEFAULT_CUSTOM_COLOR)
  // Refus du serveur (déjà pris) : affichés sous leur champ (R7) jusqu'à la prochaine frappe.
  const [nameError, setNameError] = useState<string | null>(null)
  const [codeError, setCodeError] = useState<string | null>(null)
  const { mutate: save, isPending } = useSaveHourType()

  const trimmed = name.trim()
  const shownCode = code ?? suggestHourTypeCode(trimmed, others.map((t) => t.code))
  const finalCode = shownCode.trim()
  const customValid = isHexColor(customHex)
  const color = choice === 'custom' ? customHex.toLowerCase() : choice
  const customInk = choice === 'custom' && customValid ? customCodeInk(customHex) : null
  // Non bloquants, exclusifs en pratique : une couleur trop claire pour se détacher garde un code lisible à l'encre.
  const colorWarning =
    customInk === null
      ? null
      : customInk.contrast < CODE_CONTRAST_MIN
        ? 'Le code sera peu lisible sur cette couleur : préférez une teinte plus claire ou plus foncée.'
        : customFillContrast(customHex as `#${string}`) < FILL_CONTRAST_MIN
          ? 'La pastille se détachera peu du fond blanc : préférez une teinte plus foncée.'
          : null
  const reason = !trimmed
    ? "Renseignez le nom du type d'heures."
    : trimmed.length > HOUR_TYPE_NAME_MAX
      ? `Le nom compte au plus ${HOUR_TYPE_NAME_MAX} caractères.`
      : !HOUR_TYPE_CODE_PATTERN.test(finalCode)
        ? 'Le code court compte 1 ou 2 lettres ou chiffres.'
        : choice === 'custom' && !customValid
          ? 'Saisissez la couleur personnalisée au format #RRGGBB.'
          : null

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (reason) return
    save(
      { id: type?.id, input: { name: trimmed, code: finalCode, color } },
      {
        onSuccess: onClose,
        onError: (err) => {
          if (isHourTypeNameTaken(err)) {
            setNameError(userFacingErrorMessage(err, 'Ce nom est déjà utilisé par un autre type.'))
          } else if (isHourTypeCodeTaken(err)) {
            setCodeError(userFacingErrorMessage(err, 'Ce code court est déjà utilisé par un autre type.'))
          }
        },
      },
    )
  }

  const colorOptions: { value: ColorChoice; label: string; dotColor: string }[] = [
    ...HOUR_TYPE_COLORS.map((key) => ({ value: key, label: categoryColorLabels[key], dotColor: key })),
    { value: 'custom', label: 'Personnalisée', dotColor: customValid ? customHex : '' },
  ]

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <DialogHeader>
        <DialogTitle>{type ? "Modifier le type d'heures" : "Ajouter un type d'heures"}</DialogTitle>
        <DialogDescription>
          {type
            ? 'Modifier le nom, le code ou la couleur ne change aucun chiffre.'
            : 'Les heures pourront ensuite être comptées dans ce type.'}
        </DialogDescription>
      </DialogHeader>
      <div className="space-y-2">
        <Label htmlFor="hour-type-name">Nom</Label>
        <Input
          id="hour-type-name"
          value={name}
          onChange={(e) => {
            setName(e.target.value)
            setNameError(null)
          }}
          aria-invalid={nameError !== null || undefined}
          aria-describedby={nameError ? 'hour-type-name-error' : undefined}
          autoFocus
        />
        {nameError && (
          <p id="hour-type-name-error" className="text-xs text-destructive" role="alert">
            {nameError}
          </p>
        )}
      </div>
      <div className="space-y-2">
        <Label htmlFor="hour-type-code">Code court</Label>
        <Input
          id="hour-type-code"
          value={shownCode}
          onChange={(e) => {
            setCode(e.target.value)
            setCodeError(null)
          }}
          className="w-20"
          aria-invalid={codeError !== null || undefined}
          aria-describedby={codeError ? 'hour-type-code-help hour-type-code-error' : 'hour-type-code-help'}
        />
        <p id="hour-type-code-help" className="text-xs text-muted-foreground">
          1 ou 2 lettres ou chiffres, affichés dans la pastille du type.
        </p>
        {codeError && (
          <p id="hour-type-code-error" className="text-xs text-destructive" role="alert">
            {codeError}
          </p>
        )}
      </div>
      <div className="space-y-2">
        <Label id="hour-type-color-label">Couleur</Label>
        <RadioGroup
          value={choice}
          onValueChange={(value) => setChoice(value as ColorChoice)}
          aria-labelledby="hour-type-color-label"
          className="grid-cols-2 sm:grid-cols-3"
        >
          {colorOptions.map((option) => (
            <label
              key={option.value}
              htmlFor={`hour-type-color-${option.value}`}
              className={cn(
                // min-h-6 : cible de 24 px de haut au moins (WCAG 2.5.8).
                'flex min-h-6 cursor-pointer items-center gap-2 text-sm',
                // « Personnalisée » sur sa propre ligne : elle ouvre ses champs juste en dessous.
                option.value === 'custom' && 'col-span-full',
              )}
            >
              <RadioGroupItem value={option.value} id={`hour-type-color-${option.value}`} />
              <CategoryDot color={option.dotColor} code={finalCode} label={option.label} decorative />
              {option.label}
            </label>
          ))}
        </RadioGroup>
        {choice === 'custom' && (
          <div className="space-y-2 pt-1">
            <div className="flex items-center gap-2">
              <Input
                type="color"
                aria-label="Choisir la couleur personnalisée"
                value={customValid ? customHex.toLowerCase() : DEFAULT_CUSTOM_COLOR}
                onChange={(e) => setCustomHex(e.target.value)}
                className="w-12 cursor-pointer p-1"
              />
              <Input
                aria-label="Couleur personnalisée, code #RRGGBB"
                value={customHex}
                onChange={(e) => setCustomHex(e.target.value.trim())}
                className="w-28 font-mono"
                aria-invalid={!customValid || undefined}
                aria-describedby={colorWarning ? 'hour-type-color-warning' : undefined}
              />
            </div>
            {colorWarning && (
              <p id="hour-type-color-warning" className="text-xs text-muted-foreground">
                {colorWarning}
              </p>
            )}
          </div>
        )}
      </div>
      {reason && (
        <p id="hour-type-form-reason" className="text-xs text-muted-foreground">
          {reason}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={isPending}>
          Annuler
        </Button>
        <Button
          type="submit"
          disabled={reason !== null || isPending}
          aria-describedby={reason ? 'hour-type-form-reason' : undefined}
        >
          {isPending ? 'Enregistrement...' : 'Enregistrer'}
        </Button>
      </DialogFooter>
    </form>
  )
}

/**
 * Suppression : confirmation simple pour un type inutilisé autre que le
 * défaut ; sinon remplaçant obligatoire et annonce chiffrée, relue à
 * l'ouverture.
 */
function HourTypeDeleteForm({
  type,
  others,
  onClose,
}: {
  type: AdminHourType
  others: AdminHourType[]
  onClose: () => void
}) {
  const { data: usage, isLoading, error } = useHourTypeUsage(type.id)
  const { mutate: remove, isPending } = useDeleteHourType()
  const [replacementId, setReplacementId] = useState('')
  const replacement = others.find((t) => t.id === replacementId)
  const inUse = usage !== undefined && usage.events + usage.slots + usage.entries > 0
  const needsReplacement = inUse || type.isDefault
  const reason = needsReplacement && !replacement ? 'Choisissez le type de remplacement.' : null
  const replacementName = replacement ? `« ${replacement.name} »` : null

  return (
    <>
      <AlertDialogHeader>
        <AlertDialogTitle>Supprimer le type « {type.name} » ?</AlertDialogTitle>
        <AlertDialogDescription>
          {usage === undefined
            ? isLoading
              ? 'Calcul des volumes concernés...'
              : null
            : inUse
              ? usageSentence(usage, replacementName ? `en ${replacementName}` : 'dans le type de remplacement')
              : "Ce type n'est utilisé par aucun événement, créneau ni heure déclarée."}
          {type.isDefault && ` C'est le type par défaut : ${replacementName ?? 'le type de remplacement'} le deviendra.`}
        </AlertDialogDescription>
      </AlertDialogHeader>
      {error && (
        <Banner variant="destructive">
          <BannerDescription>
            Les volumes concernés n'ont pas pu être calculés. Rien n'a été supprimé : fermez et rouvrez ce dialogue.
          </BannerDescription>
        </Banner>
      )}
      {usage !== undefined && needsReplacement && (
        <div className="space-y-2">
          <Label htmlFor="hour-type-replacement">Remplacer par</Label>
          <Select value={replacementId} onValueChange={setReplacementId}>
            <SelectTrigger
              id="hour-type-replacement"
              // Valeur choisie en couleur normale, jamais dans le gris indicatif (revue du 2026-12-04).
              className="w-full text-foreground"
              aria-describedby={reason ? 'hour-type-delete-reason' : undefined}
            >
              <SelectValue placeholder="Choisir un type" />
            </SelectTrigger>
            <SelectContent>
              {others.map((t) => (
                <SelectItem key={t.id} value={t.id} textValue={t.name}>
                  <HourTypeDot type={t} types={[type, ...others]} shape="badge" />
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {usage !== undefined && reason && (
        <p id="hour-type-delete-reason" className="text-xs text-muted-foreground">
          {reason}
        </p>
      )}
      <AlertDialogFooter>
        <AlertDialogCancel disabled={isPending}>Annuler</AlertDialogCancel>
        <Button
          variant="outline-destructive"
          disabled={usage === undefined || reason !== null || isPending}
          aria-describedby={usage !== undefined && reason ? 'hour-type-delete-reason' : undefined}
          onClick={() =>
            remove({ type, replacementId: needsReplacement ? replacementId : undefined }, { onSuccess: onClose })
          }
        >
          {isPending ? 'Suppression...' : 'Supprimer'}
        </Button>
      </AlertDialogFooter>
    </>
  )
}
