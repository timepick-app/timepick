import { useCallback, useMemo, useRef, useState } from 'react'
import { createColumnHelper, type ColumnDef } from '@tanstack/react-table'
import {
  FEEDBACK_STATUS_LABELS,
  FEEDBACK_STATUSES,
  FEEDBACK_TYPE_SHORT_LABELS,
  FEEDBACK_TYPES,
  type FeedbackListItem,
  type FeedbackStatus,
} from '@timepick/shared'
import { FeedbackSheet } from '@/components/admin/feedback/FeedbackSheet'
import { formatFeedbackInstant } from '@/components/admin/feedback/formatFeedbackInstant'
import { ReportProblemButton } from '@/components/feedback/ReportProblemButton'
import { AdminLayout } from '@/components/layout/AdminLayout'
import { OrgHoursNote } from '@/components/OrgHoursNote'
import { Badge, type BadgeVariant } from '@/components/ui/badge'
import { Banner, BannerDescription } from '@/components/ui/banner'
import { Button } from '@/components/ui/button'
import { DataTable, DataTableColumnHeader, type DataTableFacetedFilterConfig } from '@/components/ui/data-table'
import { Typography } from '@/components/ui/typography'
import { useAdminAuth } from '@/hooks/useAdminAuth'
import { useDocumentTitle } from '@/hooks/useDocumentTitle'
import { useFeedbackList } from '@/hooks/useFeedbackAdmin'
import { formatFullName } from '@/lib/formatFullName'

const columnHelper = createColumnHelper<FeedbackListItem>()

/** Nouveau attire le regard (info), En cours attend une suite (warning), Traité est acquis (success). */
const STATUS_VARIANTS: Record<FeedbackStatus, BadgeVariant> = {
  new: 'info',
  in_progress: 'warning',
  closed: 'success',
}

/** Tri du statut dans l'ordre du traitement, jamais alphabétique. */
const STATUS_ORDER: Record<FeedbackStatus, number> = { new: 0, in_progress: 1, closed: 2 }

const FACETED_FILTERS: DataTableFacetedFilterConfig[] = [
  {
    columnId: 'status',
    title: 'Statut',
    options: FEEDBACK_STATUSES.map((status) => ({ label: FEEDBACK_STATUS_LABELS[status], value: status })),
  },
  {
    columnId: 'type',
    title: 'Type',
    options: FEEDBACK_TYPES.map((type) => ({ label: FEEDBACK_TYPE_SHORT_LABELS[type], value: type })),
  },
]

const includesValue = (value: unknown, filter: unknown) => (filter as string[]).includes(value as string)

const authorOf = (row: FeedbackListItem) => formatFullName(row.authorFirstName, row.authorLastName)

/** Titre du panneau, le même depuis la ligne et une fois le détail chargé. */
// « Problème · Alice Martin » : sans « de », qui exigerait l'élision devant voyelle (« d'Alice »).
const sheetTitleOf = (row: FeedbackListItem) => `${FEEDBACK_TYPE_SHORT_LABELS[row.type]} · ${authorOf(row)}`

/**
 * Colonnes : toutes en `accessor()` (triables). La recherche porte sur
 * l'auteur et le message ; date, type et statut se filtrent autrement.
 */
function buildColumns(open: (row: FeedbackListItem) => void): Array<ColumnDef<FeedbackListItem, unknown>> {
  return [
    // Tri sur l'instant ISO (ordre chronologique), jamais sur la chaîne affichée.
    columnHelper.accessor('createdAt', {
      header: ({ column }) => <DataTableColumnHeader column={column} title="Date" />,
      // Bouton focalisable : la ligne s'ouvre au clavier (le clic sur la ligne en est le raccourci souris).
      cell: ({ row, getValue }) => (
        <Button
          variant="link"
          size="sm"
          className="h-auto min-h-6 whitespace-normal p-0 text-left md:whitespace-nowrap font-medium tabular-nums"
          aria-label={`${sheetTitleOf(row.original)}, reçu le ${formatFeedbackInstant(getValue())}`}
          data-feedback-opener={row.original.id}
          onClick={() => open(row.original)}
        >
          {formatFeedbackInstant(getValue())}
        </Button>
      ),
      meta: { label: 'Date' },
      enableHiding: false,
      enableGlobalFilter: false,
    }),
    columnHelper.accessor('type', {
      header: ({ column }) => <DataTableColumnHeader column={column} title="Type" />,
      cell: ({ getValue }) => FEEDBACK_TYPE_SHORT_LABELS[getValue()],
      sortingFn: (a, b) =>
        FEEDBACK_TYPE_SHORT_LABELS[a.original.type].localeCompare(FEEDBACK_TYPE_SHORT_LABELS[b.original.type], 'fr'),
      filterFn: (row, id, filter) => includesValue(row.getValue(id), filter),
      meta: { label: 'Type', className: 'hidden md:table-cell' },
      enableGlobalFilter: false,
    }),
    columnHelper.accessor(authorOf, {
      id: 'author',
      header: ({ column }) => <DataTableColumnHeader column={column} title="Auteur" />,
      // Ordre français : « Émile » avant « Zoé ».
      sortingFn: (a, b) => authorOf(a.original).localeCompare(authorOf(b.original), 'fr'),
      meta: { label: 'Auteur', className: 'hidden md:table-cell' },
    }),
    columnHelper.accessor('excerpt', {
      header: ({ column }) => <DataTableColumnHeader column={column} title="Message" />,
      // Deux lignes au plus : le message complet se lit dans le panneau.
      cell: ({ getValue }) => <span className="line-clamp-2 min-w-24 [overflow-wrap:anywhere]">{getValue()}</span>,
      meta: { label: 'Message' },
    }),
    columnHelper.accessor('status', {
      header: ({ column }) => <DataTableColumnHeader column={column} title="Statut" />,
      cell: ({ getValue }) => (
        <Badge variant={STATUS_VARIANTS[getValue()]}>{FEEDBACK_STATUS_LABELS[getValue()]}</Badge>
      ),
      sortingFn: (a, b) => STATUS_ORDER[a.original.status] - STATUS_ORDER[b.original.status],
      filterFn: (row, id, filter) => includesValue(row.getValue(id), filter),
      meta: { label: 'Statut' },
      enableGlobalFilter: false,
    }),
  ] as Array<ColumnDef<FeedbackListItem, unknown>>
}

/**
 * Retours des membres (`/admin/feedback`) : signalements et idées envoyés
 * depuis la fenêtre « Envoyer un retour », du plus récent au plus ancien
 * (ordre du serveur, tant qu'aucune colonne n'est triée).
 * Aucun filtre par défaut : un retour traité masqué à l'arrivée passerait pour perdu.
 */
export default function FeedbackPage() {
  const { isAuthChecked } = useAdminAuth()
  useDocumentTitle()
  const listQuery = useFeedbackList()
  // Dernière ligne ouverte, gardée pendant l'animation de fermeture : le
  // panneau garde son titre et son contenu jusqu'à disparaître.
  const [opened, setOpened] = useState<FeedbackListItem | null>(null)
  const [isOpen, setIsOpen] = useState(false)
  const open = useCallback((row: FeedbackListItem) => {
    setOpened(row)
    setIsOpen(true)
  }, [])
  const columns = useMemo(() => buildColumns(open), [open])
  // Repère du focus quand le retour fermé n'est plus dans le tableau (filtre actif, retour disparu) :
  // le champ de recherche de la liste.
  const listRef = useRef<HTMLDivElement>(null)

  if (!isAuthChecked) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-muted/40">
        <Typography color="muted">Vérification des droits d'accès...</Typography>
      </div>
    )
  }

  let content: React.ReactNode
  if (listQuery.isPending) {
    content = (
      <Typography variant="body-sm" color="muted">
        Chargement...
      </Typography>
    )
  } else if (!listQuery.data) {
    // Seulement sans données : un échec de relecture garde le tableau déjà affiché.
    content = (
      <Banner variant="destructive">
        <BannerDescription>
          Les retours n'ont pas pu être chargés. Rien n'a été modifié : rechargez la page.{' '}
          <ReportProblemButton inline />
        </BannerDescription>
      </Banner>
    )
  } else {
    const rows = listQuery.data
    content = (
      <DataTable
        columns={columns}
        data={rows}
        getRowId={(row) => row.id}
        onRowClick={open}
        searchPlaceholder="Rechercher un auteur ou le début d'un message…"
        facetedFilters={FACETED_FILTERS}
        // Deux causes, deux phrases : aucun retour reçu, ou aucun ne correspond aux filtres.
        emptyMessage={rows.length === 0 ? 'Aucun retour pour le moment.' : 'Aucun retour ne correspond à la recherche.'}
      />
    )
  }

  return (
    <AdminLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Typography variant="body-sm" color="muted">
            Problèmes signalés, idées et questions envoyés par les membres et les administrateurs depuis
            « Envoyer un retour ». Une copie de son message est envoyée par e-mail à l'auteur.
          </Typography>
          <OrgHoursNote />
        </div>
        {/* Pas de tabIndex ici : un clic dans le tableau donnerait le focus au conteneur, pas à la ligne. */}
        <div ref={listRef}>
          {content}
        </div>
      </div>
      <FeedbackSheet
        open={isOpen}
        // Champ de recherche du tableau : premier contrôle de la liste.
        focusFallback={() => listRef.current?.querySelector<HTMLElement>('input') ?? null}
        feedbackId={opened?.id ?? null}
        title={opened ? sheetTitleOf(opened) : ''}
        onClose={() => setIsOpen(false)}
      />
    </AdminLayout>
  )
}
