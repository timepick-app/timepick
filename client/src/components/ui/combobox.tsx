import * as React from "react"
import { cva } from "class-variance-authority"
import { Check, ChevronsUpDown } from "lucide-react"

import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"

export const __comboboxSizeKeys = ["default", "sm"] as const

type ComboboxSizeKey = typeof __comboboxSizeKeys[number]

const comboboxTriggerVariants = cva(
  // Bordure d'erreur du Design System quand le champ est invalide (`aria-invalid`).
  "w-full justify-between px-3 font-normal text-field text-foreground aria-[invalid=true]:border-destructive aria-[invalid=true]:focus-visible:ring-destructive",
  {
    variants: {
      size: {
        default: "h-9",
        sm: "h-8",
      } satisfies Record<ComboboxSizeKey, string>,
    },
    defaultVariants: {
      size: "default",
    },
  }
)

export interface ComboboxOption {
  /** Identifiant unique, non vide : c'est aussi la valeur de l'entrée `cmdk`. */
  value: string
  label: string
  /** Second texte (ex. e-mail d'un membre) : distingue les homonymes, affiché en gris, inclus dans la recherche. */
  description?: string
  /** Titre du groupe ; les groupes s'affichent dans l'ordre de leur première option. */
  group?: string
}

export interface ComboboxProps {
  /** `id` du déclencheur, cible du `<Label htmlFor>`. */
  id: string
  options: ComboboxOption[]
  value: string
  onChange: (value: string) => void
  /** Texte du déclencheur quand `value` ne correspond à aucune option. */
  placeholder: string
  /** Nom accessible du champ de recherche ; son texte d'invite est ce nom suivi de « … ». */
  searchLabel: string
  emptyText?: string
  size?: ComboboxSizeKey
  disabled?: boolean
  "aria-describedby"?: string
  "aria-invalid"?: boolean
}

/**
 * Casse et accents ignorés (« evenement » trouve « Événement ») ; apostrophe
 * courbe et signe moins typographique ramenés à leur forme clavier (« fin
 * d'année » trouve « fin d’année », « utc-5 » trouve « UTC−5 »).
 */
function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\u2212/g, "-")
    .toLowerCase()
}

/**
 * Rang d'une option pour la recherche, le plus pertinent d'abord : 0 = début
 * du libellé, 1 = début d'un mot (« tok » → Asia/Tokyo), 2 = ailleurs dans un
 * mot (« tok » → Antarctica/Vostok), 3 = tous les mots tapés, dans un autre
 * ordre ou séparés (« martin alice ») ; -1 = écartée. Pas de correspondance
 * lettre à lettre : « alice » ramènerait des membres sans rapport, parfois en
 * tête. Clé et recherche déjà normalisées.
 */
function matchRank(key: string, needle: string): number {
  if (key.startsWith(needle)) return 0
  let at = key.indexOf(needle)
  if (at !== -1) {
    for (; at !== -1; at = key.indexOf(needle, at + 1)) {
      if (!/[\p{L}\p{N}]/u.test(key[at - 1])) return 1
    }
    return 2
  }
  return needle.split(/\s+/).every((word) => key.includes(word)) ? 3 : -1
}

/**
 * Liste déroulante avec recherche, choix unique : déclencheur `role="combobox"`
 * + `Popover` + `cmdk`. Le filtrage est fait ici (sans casse ni accents),
 * résultats classés par `matchRank` puis dans l'ordre de la liste : le filtre
 * approximatif de `cmdk` ignore les accents.
 */
export function Combobox({
  id,
  options,
  value,
  onChange,
  placeholder,
  searchLabel,
  emptyText = "Aucun résultat.",
  size,
  disabled,
  "aria-describedby": describedBy,
  "aria-invalid": invalid,
}: ComboboxProps) {
  const [open, setOpen] = React.useState(false)
  const [query, setQuery] = React.useState("")
  const triggerRef = React.useRef<HTMLButtonElement>(null)
  const listRef = React.useRef<HTMLDivElement>(null)
  // Dans un Dialog ou un Sheet (verrou de défilement), la liste est portée DANS
  // la modale, comme TimePicker : sinon molette et doigt n'y défilent plus.
  const [container, setContainer] = React.useState<HTMLElement | null>(null)
  const selected = options.find((option) => option.value === value)

  // Nouvelle recherche : retour en haut, sinon le défilement précédent cache les meilleurs résultats.
  React.useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = 0
  }, [query])

  // Clés de recherche calculées une fois par liste, pas à chaque frappe ; le second texte en fait partie.
  const searchKeys = React.useMemo(
    () => options.map((option) => normalize(option.description ? `${option.label} ${option.description}` : option.label)),
    [options]
  )

  const groups = React.useMemo(() => {
    const needle = normalize(query.trim())
    const ranked = options
      .map((option, index) => ({ option, rank: matchRank(searchKeys[index], needle) }))
      .filter(({ rank }) => rank !== -1)
      // Tri stable : à rang égal, l'ordre de la liste est conservé.
      .sort((a, b) => a.rank - b.rank)
    // Ordre des groupes = celui de la liste d'origine, jamais celui du classement.
    const byGroup = new Map<string, ComboboxOption[]>()
    const matching = new Set(ranked.map(({ option }) => option.group ?? ""))
    for (const option of options) {
      const key = option.group ?? ""
      if (matching.has(key) && !byGroup.has(key)) byGroup.set(key, [])
    }
    for (const { option } of ranked) {
      const key = option.group ?? ""
      const items = byGroup.get(key)
      if (items) items.push(option)
      else byGroup.set(key, [option])
    }
    return [...byGroup]
  }, [options, searchKeys, query])

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) setContainer((triggerRef.current?.closest('[role="dialog"]') as HTMLElement | null) ?? null)
        else setQuery("")
        setOpen(next)
      }}
    >
      <PopoverTrigger asChild>
        <Button
          ref={triggerRef}
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-describedby={describedBy}
          aria-invalid={invalid || undefined}
          disabled={disabled}
          className={comboboxTriggerVariants({ size })}
        >
          {/* Valeur choisie en couleur normale ; seul le texte d'invite est gris (même règle que Select). */}
          <span className={cn("truncate", !selected && "text-muted-foreground")}>
            {selected ? selected.label : placeholder}
            {selected?.description && <span className="text-muted-foreground"> · {selected.description}</span>}
          </span>
          <ChevronsUpDown className="opacity-50" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-[var(--radix-popover-trigger-width)] p-0"
        align="start"
        container={container}
      >
        {/* Entrée courante surlignée à l'ouverture : Entrée la confirme telle quelle. */}
        <Command shouldFilter={false} label={searchLabel} defaultValue={selected?.value}>
          <CommandInput value={query} onValueChange={setQuery} placeholder={`${searchLabel}…`} />
          <CommandList ref={listRef}>
            <CommandEmpty>{emptyText}</CommandEmpty>
            {groups.map(([group, items]) => (
              <CommandGroup key={group} heading={group || undefined}>
                {items.map((option) => (
                  <CommandItem
                    key={option.value}
                    value={option.value}
                    onSelect={() => {
                      onChange(option.value)
                      setOpen(false)
                      setQuery("")
                    }}
                    className="justify-between"
                  >
                    {/* Texte entier, sur plusieurs lignes au besoin : coupé, il confondrait deux noms proches. */}
                    <span className="min-w-0 break-words">
                      <span className="block">{option.label}</span>
                      {option.description && (
                        <>
                          <span className="sr-only">, </span>
                          {/* Encre à 70 % : 7,3:1 sur l'option surlignée (--accent), où --muted-foreground tomberait à 4,44:1. */}
                          <span className="block text-xs text-foreground/70">{option.description}</span>
                        </>
                      )}
                    </span>
                    <Check
                      className={cn(option.value === value ? "opacity-100" : "opacity-0")}
                      aria-hidden="true"
                    />
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
