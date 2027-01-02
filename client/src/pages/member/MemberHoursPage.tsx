import { useMemo, useState } from 'react'
import { AlertCircle } from 'lucide-react'
import type { MyHoursItem } from '@timepick/shared'
import { HoursCalendar } from '@/components/hours/HoursCalendar'
import { HoursList } from '@/components/hours/HoursList'
import { MyUnvalidatedHours } from '@/components/hours/MyUnvalidatedHours'
import { HoursTotals } from '@/components/hours/HoursTotals'
import { useHourEntryForm } from '@/components/hours/HourEntryFormProvider'
import { Button } from '@/components/ui/button'
import { exercisePeriod, useMemberHours } from '@/hooks/useMyHours'
import { ViewToggle } from '@/components/public/ViewToggle'
import { Banner, BannerDescription } from '@/components/ui/banner'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Combobox, type ComboboxOption } from '@/components/ui/combobox'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Typography } from '@/components/ui/typography'
import { useViewMode } from '@/hooks/useViewMode'
import { hasSeveralHourTypes } from '@/lib/hourTypes'
import { orgToday, type OrgDay } from '@/lib/orgTime'

/** Valeur « tous » des filtres ; jamais un UUID. */
const ALL = 'all'
/** Valeur du filtre Événement pour les heures déclarées sans événement ; jamais un UUID. */
const NO_EVENT = 'none'

/**
 * Options du filtre Événement : les événements présents dans les lignes, par
 * nom, et « Aucun événement » quand une heure déclarée n'en a pas.
 */
function eventOptions(items: readonly MyHoursItem[]): ComboboxOption[] {
  const byId = new Map<string, string>()
  let withoutEvent = false
  for (const item of items) {
    if (item.eventId && item.eventName) byId.set(item.eventId, item.eventName)
    else withoutEvent = true
  }
  const events = [...byId].sort(([, a], [, b]) => a.localeCompare(b, 'fr'))
  return [
    { value: ALL, label: 'Tous les événements' },
    ...(withoutEvent ? [{ value: NO_EVENT, label: 'Aucun événement' }] : []),
    ...events.map(([value, label]) => ({ value, label })),
  ]
}

/**
 * MemberHoursPage — corps de la route `/me/heures` (FR95, spécification § 7.2).
 *
 * L'en-tête (titre, mention « Heures de … », sélecteur d'exercice,
 * « Déclarer des heures ») est rendu par `AppShell` via `MemberLayout` : NE PAS
 * l'ajouter ici. Totaux par type de l'exercice (même `HoursTotals` que Mon agenda), déclarations
 * à corriger et en attente de tous les exercices (`MyUnvalidatedHours`), puis le
 * détail en calendrier (mois, semaine) ou en liste (par défaut sous `md`),
 * filtrable par événement et par type (à partir de deux types). Un clic sur
 * un jour passé ou un glissement en vue semaine ouvre la déclaration
 * préremplie. Une seule
 * source : `GET /api/me/hours`, `hourTypes` compris (AD-5).
 *
 * États : squelettes au chargement et au changement d'exercice ; échec en
 * `Banner` destructive (une seule, la cause est commune aux deux cartes) ;
 * aucune heure : texte et « Déclarer des heures » en `outline`, centrés (D2).
 */
export function MemberHoursPage() {
  const { data, isLoading, isError } = useMemberHours({ redirectGone: true })
  // Sans identifiant, `useViewMode` ne persiste rien : liste sous md, mois au-dessus.
  const { viewMode, setViewMode } = useViewMode(null)
  const { open: openHourEntryForm, openEdit, openDuplicate, requestDelete, validate } = useHourEntryForm()
  const [eventFilter, setEventFilter] = useState(ALL)
  const [typeFilter, setTypeFilter] = useState(ALL)

  const notStarted = Boolean(data?.exercise && (data.exercise.startsOn as OrgDay) > orgToday())
  const items = useMemo(() => data?.items ?? [], [data])
  const events = useMemo(() => eventOptions(items), [items])
  const hourTypes = data?.hourTypes ?? []
  const multiType = hasSeveralHourTypes(hourTypes)
  const typeOptions = useMemo<ComboboxOption[]>(
    () => [{ value: ALL, label: 'Tous les types' }, ...(data?.hourTypes ?? []).map((type) => ({ value: type.id, label: type.name }))],
    [data],
  )
  // Un filtre qui ne correspond plus (autre exercice, type supprimé) retombe sur « tous ».
  const eventValue = events.some((option) => option.value === eventFilter) ? eventFilter : ALL
  const typeValue = multiType && hourTypes.some((type) => type.id === typeFilter) ? typeFilter : ALL
  const filtered = useMemo(
    () =>
      items.filter(
        (item) =>
          (eventValue === ALL || (eventValue === NO_EVENT ? item.eventId === null : item.eventId === eventValue)) && (typeValue === ALL || item.hourTypeId === typeValue),
      ),
    [items, eventValue, typeValue],
  )

  if (isError) {
    return (
      <Banner variant="destructive">
        <AlertCircle aria-hidden="true" />
        <BannerDescription>
          Impossible de charger vos heures. Aucune donnée n'est perdue : rechargez la page pour réessayer.
        </BannerDescription>
      </Banner>
    )
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="pb-2">
          <CardTitle as="h2">Totaux de l'exercice</CardTitle>
          {data && <CardDescription className="tabular-nums">{exercisePeriod(data.exercise)}</CardDescription>}
        </CardHeader>
        <CardContent>
          {isLoading || !data ? <Skeleton className="h-10 w-28" /> : <HoursTotals hourTypes={hourTypes} totals={data.totals} pending={data.pendingTotals} size="lg" />}
        </CardContent>
      </Card>

      {data && (
        <MyUnvalidatedHours
          hourTypes={hourTypes}
          entries={data.unvalidatedEntries}
          onValidate={validate}
          onEdit={openEdit}
          onDuplicate={openDuplicate}
          onDelete={requestDelete}
        />
      )}

      <Card>
        <CardHeader>
          <CardTitle as="h2">Détail de l'exercice</CardTitle>
          <CardDescription>Créneaux réalisés, absences et heures déclarées.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {isLoading || !data ? (
            <Skeleton className="h-96 w-full" />
          ) : items.length === 0 ? (
            <div className="flex flex-col items-center gap-4 py-8">
              <Typography variant="body" color="muted">
                Aucune heure sur cet exercice.
              </Typography>
              {/* Exercice pas encore commencé : une déclaration (datée d'aujourd'hui) n'y compterait pas,
                  donc pas de second bouton ; « Déclarer des heures » de l'en-tête reste l'action. */}
              {notStarted ? (
                <Typography variant="body-sm" color="muted" className="text-center">
                  Cet exercice n'a pas encore commencé : aucune heure n'y est encore comptée.
                </Typography>
              ) : (
                <Button variant="outline" onClick={() => openHourEntryForm()}>
                  Déclarer des heures
                </Button>
              )}
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-end justify-between gap-3">
                {viewMode === 'list' && (
                  <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row sm:items-end">
                    <div className="space-y-2 sm:w-64">
                      <Label htmlFor="hours-filter-event">Événement</Label>
                      <Combobox
                        id="hours-filter-event"
                        options={events}
                        value={eventValue}
                        onChange={setEventFilter}
                        placeholder="Tous les événements"
                        searchLabel="Rechercher un événement"
                        emptyText="Aucun événement ne correspond à cette recherche."
                      />
                    </div>
                    {multiType && (
                      <div className="space-y-2 sm:w-48">
                        <Label htmlFor="hours-filter-type">Type</Label>
                        {/* Même déclencheur que le filtre voisin (D11) : deux filtres de même rôle, une seule primitive. */}
                        <Combobox
                          id="hours-filter-type"
                          options={typeOptions}
                          value={typeValue}
                          onChange={setTypeFilter}
                          placeholder="Tous les types"
                          searchLabel="Rechercher un type"
                          emptyText="Aucun type ne correspond à cette recherche."
                        />
                      </div>
                    )}
                  </div>
                )}
                <div className="ml-auto">
                  <ViewToggle viewMode={viewMode} onChange={setViewMode} />
                </div>
              </div>

              {viewMode === 'list' ? (
                <HoursList
                  hourTypes={hourTypes}
                  items={filtered}
                  onValidate={validate}
                  onEdit={openEdit}
                  onDuplicate={openDuplicate}
                  onDelete={requestDelete}
                />
              ) : (
                <HoursCalendar
                  hourTypes={hourTypes}
                  items={items}
                  exercise={data.exercise}
                  view={viewMode}
                  onDeclare={openHourEntryForm}
                  onEdit={openEdit}
                  onViewChange={setViewMode}
                />
              )}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
