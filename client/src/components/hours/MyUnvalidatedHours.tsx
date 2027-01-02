import { useEffect, useRef, useState, type FocusEvent } from 'react'
import type { HourType, MyHoursEntryItem } from '@timepick/shared'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { HoursList } from './HoursList'

/** Déclarations en attente montrées d'emblée : il n'y a rien à y faire, la liste ne doit pas repousser le détail. */
const PENDING_SHOWN = 3

interface MyUnvalidatedHoursProps {
  hourTypes: readonly HourType[]
  /** En attente ou refusées, tous exercices et hors exercice, de la plus récente à la plus ancienne. */
  entries: readonly MyHoursEntryItem[]
  /** Administrateur seulement : sa propre heure. */
  onValidate?: (item: MyHoursEntryItem) => void
  onEdit: (item: MyHoursEntryItem) => void
  onDuplicate: (item: MyHoursEntryItem) => void
  onDelete: (item: MyHoursEntryItem) => void
}

/**
 * Déclarations du membre qui ne comptent pas (Mes heures) : « À corriger »
 * (refusées, toutes, motif compris), puis « En attente de validation ».
 * Indépendant de l'exercice affiché : une heure refusée datée hors de tout
 * exercice n'apparaît nulle part ailleurs. Rien quand tout est validé.
 */
export function MyUnvalidatedHours({ hourTypes, entries, ...actions }: MyUnvalidatedHoursProps) {
  const [showAll, setShowAll] = useState(false)
  const rejected = entries.filter((entry) => entry.status === 'rejected')
  const pending = entries.filter((entry) => entry.status === 'pending')
  const shown = showAll ? pending : pending.slice(0, PENDING_SHOWN)

  // Corrigée, une heure refusée change de carte et son « ⋯ », qui avait retrouvé
  // le focus, est démonté : le focus suit la déclaration (ou va au bouton
  // qui la déplie) au lieu de tomber sur la page.
  const focused = useRef<HTMLElement | null>(null)
  const trackFocus = (event: FocusEvent<HTMLElement>) => {
    focused.current = event.target.dataset.hourEntryActions ? event.target : null
  }
  const toggleRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const gone = focused.current
    if (!gone || gone.isConnected) return
    focused.current = null
    if (document.activeElement !== document.body) return
    const id = gone.dataset.hourEntryActions
    const moved = [...document.querySelectorAll<HTMLElement>('[data-hour-entry-actions]')].find((el) => el.dataset.hourEntryActions === id)
    ;(moved ?? toggleRef.current ?? document.querySelector<HTMLElement>('[data-hour-entry-declare]'))?.focus()
  }, [entries])

  return (
    <>
      {rejected.length > 0 && (
        <Card onFocusCapture={trackFocus}>
          <CardHeader className="pb-2">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <CardTitle as="h2">À corriger</CardTitle>
              <Badge variant="warning" className="tabular-nums">{rejected.length}</Badge>
            </div>
            <CardDescription>
              Déclarations refusées, tous exercices confondus. Elles ne comptent pas : modifiez-les ou supprimez-les.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <HoursList statusInTitle hourTypes={hourTypes} items={rejected} {...actions} />
          </CardContent>
        </Card>
      )}
      {pending.length > 0 && (
        <Card onFocusCapture={trackFocus}>
          <CardHeader className="pb-2">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <CardTitle as="h2">En attente de validation</CardTitle>
              <Badge className="tabular-nums">{pending.length}</Badge>
            </div>
            <CardDescription>
              Tous exercices confondus. Ces heures compteront une fois validées par un administrateur.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <HoursList statusInTitle hourTypes={hourTypes} items={shown} {...actions} />
            {pending.length > PENDING_SHOWN && (
              <Button ref={toggleRef} variant="outline" size="sm" className="mt-5" aria-expanded={showAll} onClick={() => setShowAll((all) => !all)}>
                {showAll ? 'Réduire la liste' : `Afficher les ${pending.length} déclarations`}
              </Button>
            )}
          </CardContent>
        </Card>
      )}
    </>
  )
}
