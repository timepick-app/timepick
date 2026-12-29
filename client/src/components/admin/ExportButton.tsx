import { useState } from 'react'
import { isAxiosError } from 'axios'
import { Download } from 'lucide-react'
import type { HoursExportFormat } from '@timepick/shared'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { userFacingErrorMessage } from '@/lib/userFacingErrorMessage'
import { orgDayOf } from '@/lib/orgTime'
import api from '@/services/api'
import { toast } from '../../services/toast.service'

type ExportButtonProps = {
  disabled?: boolean
  /** `sm` dans une barre d'outils de data-table, `default` ailleurs. */
  size?: 'default' | 'sm'
} & (
  | {
      // Réservations d'un événement (nécessite eventId)
      exportType: 'reservations'
      eventId?: string
    }
  | {
      // Utilisateurs, avec les filtres affichés
      exportType: 'users'
      filters?: {
        search?: string
        role?: 'user' | 'admin'
        groupId?: string
      }
    }
  | {
      // Heures d'un exercice : menu « Synthèse par membre » / « Détail par créneau et déclaration »
      exportType: 'hours'
      /** Exercice affiché, tel que résolu par le serveur. */
      exerciseId: string
    }
)

const HOURS_EXPORT_CHOICES: Array<{ format: HoursExportFormat; label: string }> = [
  { format: 'summary', label: 'Synthèse par membre' },
  { format: 'detail', label: 'Détail par créneau et déclaration' },
]

const EXPORT_FAILED_MESSAGE = "L'export a échoué. Aucune donnée n'a été modifiée : réessayez."

interface ExportRequest {
  url: string
  params: Record<string, string>
  /** Fichier `AAAA-MM-JJ-<fallbackName>.csv` si la réponse n'en nomme pas (`Content-Disposition`). */
  fallbackName: string
}

/**
 * Le corps d'une réponse d'erreur arrive en `Blob` (`responseType: 'blob'`) :
 * le relire en JSON pour que `userFacingErrorMessage` y trouve le code.
 */
async function withJsonErrorBody(error: unknown): Promise<unknown> {
  if (!isAxiosError(error) || !(error.response?.data instanceof Blob)) return error
  try {
    const data: unknown = JSON.parse(await error.response.data.text())
    return { ...error, response: { ...error.response, data } }
  } catch {
    return error
  }
}

/**
 * ExportButton Component
 *
 * Permet d'exporter des données en CSV.
 * Le téléchargement se lance automatiquement lors du clic (ou du choix du
 * format, pour les heures).
 *
 * Utilise l'instance axios partagée (baseURL = /api, token injecté via intercepteur).
 */
export function ExportButton(props: ExportButtonProps) {
  const { disabled, size = 'default' } = props
  const [isExporting, setIsExporting] = useState(false)

  const handleExport = async (request: ExportRequest) => {
    if (isExporting) return

    try {
      setIsExporting(true)

      const response = await api.get<Blob>(request.url, { params: request.params, responseType: 'blob' })

      const blob = response.data
      const objectUrl = window.URL.createObjectURL(blob)

      const contentDisposition = response.headers['content-disposition'] as string | undefined
      let filename = `${orgDayOf(Date.now())}-${request.fallbackName}.csv`
      if (contentDisposition) {
        const match = contentDisposition.match(/filename="(.+)"/)
        if (match) {
          filename = match[1]
        }
      }

      const link = document.createElement('a')
      link.href = objectUrl
      link.download = filename
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
      window.URL.revokeObjectURL(objectUrl)

      toast.success(`Export réussi : ${filename}`)
    } catch (error) {
      console.error("[ExportButton] Échec de l'export", error)
      toast.error(userFacingErrorMessage(await withJsonErrorBody(error), EXPORT_FAILED_MESSAGE))
    } finally {
      setIsExporting(false)
    }
  }

  const content = isExporting ? (
    <>
      <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-muted border-t-primary" />
      Génération...
    </>
  ) : (
    <>
      <Download />
      {props.exportType === 'hours' ? 'Exporter' : 'Export CSV'}
    </>
  )

  if (props.exportType === 'hours') {
    const { exerciseId } = props
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size={size} disabled={disabled || isExporting}>
            {content}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {HOURS_EXPORT_CHOICES.map(({ format, label }) => (
            <DropdownMenuItem
              key={format}
              onSelect={() =>
                void handleExport({ url: '/admin/hours/export', params: { exerciseId, format }, fallbackName: 'heures' })
              }
            >
              {label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    )
  }

  const handleClick = () => {
    if (props.exportType === 'users') {
      const params: Record<string, string> = {}
      if (props.filters?.search) params.search = props.filters.search
      if (props.filters?.role) params.role = props.filters.role
      if (props.filters?.groupId) params.groupId = props.filters.groupId
      void handleExport({ url: '/admin/users/export', params, fallbackName: 'membres' })
    } else if (props.eventId) {
      void handleExport({
        url: `/admin/events/${props.eventId}/export/reservations`,
        params: {},
        fallbackName: 'reservations',
      })
    } else {
      toast.error("ID événement manquant pour l'export")
    }
  }

  return (
    <Button variant="outline" size={size} onClick={handleClick} disabled={disabled || isExporting}>
      {content}
    </Button>
  )
}
