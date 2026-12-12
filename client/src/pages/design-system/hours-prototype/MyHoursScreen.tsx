import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Typography } from '@/components/ui/typography'
import { OrgHoursNote } from '@/components/OrgHoursNote'
import { ViewToggle } from '@/components/public/ViewToggle'
import { useViewMode } from '@/hooks/useViewMode'
import { orgToday } from '@/lib/orgTime'
import { Combobox } from '@/components/ui/combobox'
import { useDeclarationForm } from './DeclarationFormHost'
import { HoursTotals } from './HoursTotals'
import { useSelectedExercise } from './exercise'
import { ExerciseSelect } from './exerciseSelect'
import { HoursCalendar } from './HoursCalendar'
import { HoursList } from './HoursList'
import {
  BASE,
  CURRENT_MEMBER_ID,
  entriesForMember,
  inExercise,
  totalsByType,
} from './model'
import { PageHeader } from './PageHeader'
import { useHoursStore } from './store'

const ALL = 'all'

/** Mes heures (`/me/heures`) : totaux par type, calendrier de l'exercice et liste. */
export function MyHoursScreen() {
  const { state } = useHoursStore()
  const form = useDeclarationForm()
  const navigate = useNavigate()
  const { exercise } = useSelectedExercise()
  // Sans identifiant, `useViewMode` ne persiste rien : liste sous md, mois au-dessus.
  const { viewMode, setViewMode } = useViewMode(null)
  const [eventFilter, setEventFilter] = useState(ALL)
  const [typeFilter, setTypeFilter] = useState(ALL)
  const today = orgToday()
  const multiType = state.types.length >= 2

  const all = useMemo(() => entriesForMember(state, CURRENT_MEMBER_ID), [state])
  // Les créneaux à venir ne sont pas des heures : seuls les créneaux passés s'affichent.
  const visible = useMemo(
    () =>
      all.filter(
        (e) =>
          inExercise(e.day, exercise) &&
          (e.kind === 'declaration' || e.day < today),
      ),
    [all, exercise, today],
  )
  const filtered = useMemo(
    () =>
      visible.filter(
        (e) =>
          (eventFilter === ALL || e.eventId === eventFilter) &&
          (typeFilter === ALL || e.typeId === typeFilter),
      ),
    [visible, eventFilter, typeFilter],
  )
  const totals = totalsByType(all, exercise)

  return (
    <div className="space-y-6">
      <PageHeader
        title="Mes heures"
        titleAside={<OrgHoursNote />}
        actions={
          <>
            <ExerciseSelect
              id="hours-exercise"
              className="w-full sm:w-[320px]"
            />
            <Button onClick={() => form.openCreate()}>
              Déclarer des heures
            </Button>
          </>
        }
      />

      <Card>
        <CardHeader className="pb-2">
          <CardTitle as="h2">Totaux de l'exercice</CardTitle>
        </CardHeader>
        <CardContent>
          <HoursTotals state={state} totals={totals} exercise={exercise} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle as="h2">Détail de l'exercice</CardTitle>
          <CardDescription>
            Créneaux réalisés, absences et heures déclarées. Un clic sur un jour
            ou un glissement en vue semaine ouvre la déclaration.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {visible.length === 0 ? (
            <div className="flex flex-col items-center gap-4 py-8">
              <Typography variant="body" color="muted">
                Aucune heure sur cet exercice.
              </Typography>
              <Button variant="outline" onClick={() => form.openCreate()}>
                Déclarer des heures
              </Button>
            </div>
          ) : (
            <>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                {viewMode === 'list' ? (
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                    <div className="space-y-2 sm:w-64">
                      <Label htmlFor="filter-event">Événement</Label>
                      <Combobox
                        id="filter-event"
                        value={eventFilter}
                        onChange={setEventFilter}
                        options={[
                          { value: ALL, label: 'Tous les événements' },
                          ...state.events
                            .filter((e) =>
                              e.invitedIds.includes(CURRENT_MEMBER_ID),
                            )
                            .map((e) => ({ value: e.id, label: e.name })),
                        ]}
                        placeholder="Tous les événements"
                        searchLabel="Rechercher un événement"
                        emptyText="Aucun événement ne correspond à cette recherche."
                      />
                    </div>
                    {multiType && (
                      <div className="space-y-2 sm:w-48">
                        <Label htmlFor="filter-type">Type</Label>
                        <Select
                          value={typeFilter}
                          onValueChange={setTypeFilter}
                        >
                          <SelectTrigger
                            id="filter-type"
                            className="w-full text-foreground"
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value={ALL}>Tous les types</SelectItem>
                            {state.types.map((t) => (
                              <SelectItem key={t.id} value={t.id}>
                                {t.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    )}
                  </div>
                ) : (
                  <span />
                )}
                <ViewToggle viewMode={viewMode} onChange={setViewMode} />
              </div>

              {viewMode === 'list' ? (
                <HoursList
                  state={state}
                  entries={filtered}
                  onEdit={form.openEdit}
                  onDuplicate={form.openDuplicate}
                  onDelete={form.requestDelete}
                />
              ) : (
                <HoursCalendar
                  state={state}
                  entries={visible}
                  exercise={exercise}
                  view={viewMode}
                  onPickDay={(day) => form.openCreate({ day })}
                  onPickRange={(range) => form.openCreate(range)}
                  onOpenDeclaration={form.openEdit}
                  onOpenEvent={(id) => navigate(`${BASE}/me/events/${id}`)}
                />
              )}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
