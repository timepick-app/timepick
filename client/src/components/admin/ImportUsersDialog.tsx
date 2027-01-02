import { useEffect, useRef, useState } from 'react'
import { Download, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Banner, BannerDescription, BannerTitle } from '@/components/ui/banner'
import { FileDropzone } from '@/components/ui/file-dropzone'
import { Label } from '@/components/ui/label'
import { Typography } from '@/components/ui/typography'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { counted } from '@/lib/counted'
import { userFacingErrorMessage } from '@/lib/userFacingErrorMessage'
import { useImportUsers } from '@/hooks/useImportUsers'
import type { ImportChange, ImportResult } from '@/types/user'

type ImportRow = ImportResult['rows'][number]

interface ImportUsersDialogProps {
  disabled?: boolean
}

/** Limite du serveur pour un fichier d'import. */
const MAX_SIZE_BYTES = 5 * 1024 * 1024

const COLUMNS: { name: string; help: string }[] = [
  { name: 'e-mail', help: 'obligatoire' },
  { name: 'prénom', help: 'obligatoire pour un nouveau membre' },
  { name: 'nom, téléphone, profession, informations', help: 'facultatifs' },
  { name: 'groupes', help: 'facultatif, noms séparés par des virgules' },
  { name: 'rôle', help: 'facultatif, « user » (membre) ou « admin »' },
]

/** Titres seuls : une ligne d'exemple oubliée créerait un faux membre. */
const TEMPLATE = '\uFEFFe-mail;prénom;nom;groupes\r\n'

/** « Ligne 4, Anne Dupont (anne@x.fr) » : ce que le fichier dit de la personne. */
const rowLabel = ({ line, name, email }: ImportRow) =>
  `Ligne ${line}${name ? `, ${name}` : ''}${email ? ` (${email})` : ''}`

/** « Anne Dupont (anne@x.fr) », ou l'adresse seule. */
const personLabel = ({ name, email }: ImportRow) => (name ? `${name} (${email})` : email)

const FIELD_LABELS: Record<ImportChange['field'], string> = {
  first_name: 'Prénom',
  last_name: 'Nom',
  phone: 'Téléphone',
  role: 'Rôle',
  profession: 'Profession',
  informations: 'Informations',
  groups: 'Groupes',
}
const ROLE_LABELS: Record<string, string> = { user: 'Membre', admin: 'Administrateur' }

function changeText({ field, from, to }: ImportChange): string {
  const show = (value: string | null) => {
    if (!value) return field === 'groups' ? 'aucun' : 'non renseigné'
    return field === 'role' ? (ROLE_LABELS[value] ?? value) : value
  }
  return `${FIELD_LABELS[field]} : ${show(from)} → ${show(to)}`
}

/** Une phrase, puis les personnes concernées. */
function PeopleWarning({ title, people }: { title: string; people: string[] }) {
  return (
    <Banner variant="warning">
      <BannerDescription>
        {title}
        <ul className="mt-1 max-h-40 overflow-auto">
          {people.map((person) => (
            <li key={person} className="[overflow-wrap:anywhere]">
              {person}
            </li>
          ))}
        </ul>
      </BannerDescription>
    </Banner>
  )
}

/** Décompte sans les parties nulles : « 2 membres à créer, 1 à mettre à jour, 46 inchangés ». */
function changes(
  { created, updated, unchanged }: ImportResult['summary'],
  labels: { created: [string, string]; updated: string },
): string {
  const parts = [
    { n: created, one: labels.created[0], many: labels.created[1] },
    { n: updated, one: labels.updated, many: labels.updated },
    { n: unchanged, one: 'inchangé', many: 'inchangés' },
  ].filter(({ n }) => n > 0)
  // Seul le premier décompte dit « membre ».
  return parts
    .map(({ n, one, many }, i) => (i === 0 ? counted(n, `membre ${one}`, `membres ${many}`) : counted(n, one, many)))
    .join(', ')
}

function downloadTemplate() {
  const url = URL.createObjectURL(new Blob([TEMPLATE], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'modele-import-membres.csv'
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}

export function ImportUsersDialog({ disabled }: ImportUsersDialogProps) {
  const [open, setOpen] = useState(false)
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<ImportResult | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [sendInvitation, setSendInvitation] = useState(false)
  const { preview: previewMutation, commit } = useImportUsers()
  const titleRef = useRef<HTMLHeadingElement>(null)

  // Changer d'étape retire du DOM l'élément qui avait le focus : on le pose sur le
  // nouveau titre, sinon il irait sur la fenêtre entière.
  const hasPreview = preview !== null
  useEffect(() => {
    titleRef.current?.focus()
  }, [hasPreview])

  const reset = () => {
    setFile(null)
    setPreview(null)
    setFailure(null)
    setSendInvitation(false)
  }

  const handleFile = async (selected: File) => {
    reset()
    setFile(selected)
    try {
      setPreview(await previewMutation.mutateAsync(selected))
    } catch (err) {
      setFailure(
        userFacingErrorMessage(
          err,
          "L'analyse du fichier a échoué. Aucune donnée n'a été importée, choisissez un autre fichier."
        )
      )
    }
  }

  const handleConfirm = async () => {
    if (!file) return
    setFailure(null)
    try {
      const result = await commit.mutateAsync({ file, sendInvitation })
      const { created, invited } = result.summary
      const invitedMsg = invited > 0 ? ` (${counted(invited, 'invitation envoyée', 'invitations envoyées')})` : ''
      toast.success(
        `Import réussi : ${changes(result.summary, { created: ['créé', 'créés'], updated: 'mis à jour' })}${invitedMsg}`
      )
      if (sendInvitation && invited < created) {
        toast.warning(
          `${counted(created - invited, 'invitation non envoyée', 'invitations non envoyées')} : vérifiez la configuration SMTP.`
        )
      }
      setOpen(false)
    } catch (err) {
      const importError = err as { response?: { data?: ImportResult } }
      if (importError.response?.data?.summary) {
        // R8 — un seul canal : la liste des lignes en erreur annonce déjà cet échec.
        setPreview(importError.response.data as ImportResult)
      } else {
        setFailure(
          userFacingErrorMessage(
            err,
            "L'import a échoué. Aucun membre n'a été importé, corrigez le fichier et réessayez."
          )
        )
      }
    }
  }

  const hasErrors = (preview?.summary.errors ?? 0) > 0
  const isEmpty = preview?.summary.total === 0
  const losses = preview?.rows.filter((r) => r.removedGroups?.length) ?? []
  const updates = preview?.rows.filter((r) => r.changes?.length) ?? []
  const newAdmins = preview?.rows.filter((r) => r.newRole === 'admin') ?? []
  const formerAdmins = preview?.rows.filter((r) => r.newRole === 'user') ?? []
  const hasCreates = (preview?.summary.created ?? 0) > 0
  const blockedReason = hasErrors
    ? `Corrigez ${preview?.summary.errors === 1 ? 'cette ligne' : 'ces lignes'} dans le fichier, puis choisissez-le à nouveau. Aucun membre ne sera importé avant.`
    : isEmpty
      ? 'Ce fichier ne contient aucun membre sous la ligne des titres.'
      : preview && preview.summary.created + preview.summary.updated === 0
        ? 'Ce fichier est identique à ce qui est déjà enregistré : il n\'y a rien à importer.'
        : null

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (commit.isPending || previewMutation.isPending) return
        // À l'ouverture seulement : à la fermeture, le contenu changerait pendant l'animation.
        if (next) reset()
        setOpen(next)
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" disabled={disabled}>
          <Upload />
          Import CSV
        </Button>
      </DialogTrigger>

      <DialogContent className="max-h-[92dvh] grid-cols-1 overflow-y-auto sm:max-w-lg">
        {!preview ? (
          <>
            <DialogHeader>
              <DialogTitle ref={titleRef} tabIndex={-1} className="outline-none">
                Importer des membres
              </DialogTitle>
              <DialogDescription>
                Un fichier CSV, une ligne par membre. Vous verrez un aperçu avant d'enregistrer.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-2">
              <Typography variant="body-sm" className="font-medium">
                Titres des colonnes, sur la première ligne
              </Typography>
              <ul className="space-y-1 text-sm">
                {COLUMNS.map(({ name, help }) => (
                  <li key={name}>
                    <span className="font-medium">{name}</span>{' '}
                    <span className="text-muted-foreground">: {help}</span>
                  </li>
                ))}
              </ul>
              <p className="text-xs text-muted-foreground">
                Pour un membre déjà inscrit, une cellule facultative vide efface l'information ; une colonne absente
                n'y touche pas.
              </p>
              <Button variant="outline" onClick={downloadTemplate}>
                <Download />
                Télécharger un modèle
              </Button>
            </div>

            <div className="space-y-2">
              <Label id="import-file-label">Fichier à importer</Label>
              {failure && (
                <Banner variant="destructive">
                  <BannerTitle className="[overflow-wrap:anywhere]">{file?.name}</BannerTitle>
                  <BannerDescription>{failure}</BannerDescription>
                </Banner>
              )}
              <FileDropzone
                onFileSelected={handleFile}
                accept=".csv,text/csv"
                maxSizeBytes={MAX_SIZE_BYTES}
                disabled={previewMutation.isPending}
                isUploading={previewMutation.isPending}
                hint="Fichier .csv d'Excel, Google Sheets ou LibreOffice, 5 Mo au plus"
                aria-labelledby="import-file-label"
                testId="import-file"
              />
            </div>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle ref={titleRef} tabIndex={-1} className="outline-none">
                Aperçu de l'import
              </DialogTitle>
              <DialogDescription className="[overflow-wrap:anywhere]">
                {file?.name} :{' '}
                {hasErrors
                  ? `${counted(preview.summary.errors, 'ligne')} à corriger sur ${preview.summary.total}.`
                  : isEmpty
                    ? 'aucun membre.'
                    : `${changes(preview.summary, { created: ['à créer', 'à créer'], updated: 'à mettre à jour' })}.`}
              </DialogDescription>
            </DialogHeader>

            {hasErrors && (
              <ul
                className="max-h-48 space-y-1 overflow-auto text-sm text-destructive [overflow-wrap:anywhere]"
                role="alert"
              >
                {preview.rows.filter((r) => r.action === 'error').map((r) => (
                  <li key={r.line}>{rowLabel(r)} : {r.error}</li>
                ))}
              </ul>
            )}

            {preview.summary.ignoredColumns.length > 0 && (
              <Banner variant="warning">
                <BannerDescription className="[overflow-wrap:anywhere]">
                  {preview.summary.ignoredColumns.length > 1
                    ? 'Colonnes non reconnues, elles ne seront pas importées'
                    : 'Colonne non reconnue, elle ne sera pas importée'}{' '}
                  : {preview.summary.ignoredColumns.join(', ')}.
                </BannerDescription>
              </Banner>
            )}

            {!hasErrors && preview.summary.newGroups.length > 0 && (
              <Typography variant="body-sm" className="[overflow-wrap:anywhere]">
                {preview.summary.newGroups.length > 1
                  ? `${preview.summary.newGroups.length} nouveaux groupes seront créés`
                  : '1 nouveau groupe sera créé'}{' '}
                : {preview.summary.newGroups.join(', ')}.
              </Typography>
            )}

            {!hasErrors && newAdmins.length > 0 && (
              <PeopleWarning
                title={`${counted(newAdmins.length, 'personne aura', 'personnes auront')} le rôle administrateur, avec accès à toutes les fiches :`}
                people={newAdmins.map(personLabel)}
              />
            )}

            {!hasErrors && formerAdmins.length > 0 && (
              <PeopleWarning
                title={`${counted(formerAdmins.length, 'administrateur deviendra simple membre', 'administrateurs deviendront simples membres')} :`}
                people={formerAdmins.map(personLabel)}
              />
            )}

            {!hasErrors && losses.length > 0 && (
              <PeopleWarning
                title={`${counted(losses.length, 'membre perdra', 'membres perdront')} des groupes absents du fichier :`}
                people={losses.map((r) => `${personLabel(r)} : ${r.removedGroups?.join(', ')}`)}
              />
            )}

            {!hasErrors && updates.length > 0 && (
              <details className="rounded-md border text-sm">
                <summary className="cursor-pointer select-none px-3 py-2 font-medium">
                  Voir les changements ({counted(updates.length, 'membre')})
                </summary>
                <ul className="max-h-56 space-y-3 overflow-auto px-3 pb-3">
                  {updates.map((r) => (
                    <li key={r.line} className="[overflow-wrap:anywhere]">
                      {personLabel(r)}
                      <ul className="text-muted-foreground">
                        {r.changes?.map((change) => (
                          <li key={change.field} className="line-clamp-3">
                            {changeText(change)}
                          </li>
                        ))}
                      </ul>
                    </li>
                  ))}
                </ul>
              </details>
            )}

            {!hasErrors && hasCreates && (
              <div className="flex items-center gap-2">
                <Checkbox
                  id="send-invitation"
                  checked={sendInvitation}
                  onCheckedChange={(v) => setSendInvitation(v === true)}
                />
                <label htmlFor="send-invitation" className="cursor-pointer text-sm">
                  Envoyer une invitation par e-mail aux nouveaux membres
                </label>
              </div>
            )}

            {failure && (
              <Banner variant="destructive">
                <BannerDescription>{failure}</BannerDescription>
              </Banner>
            )}

            {blockedReason && (
              <p id="import-blocked-reason" className="text-xs text-muted-foreground">
                {blockedReason}
              </p>
            )}

            {/* Toujours monté : une région `status` n'annonce que ce qui y change. */}
            <p role="status" className="text-sm text-muted-foreground empty:hidden">
              {commit.isPending && `Import de ${counted(preview.summary.created + preview.summary.updated, 'membre')} en cours…`}
            </p>

            <DialogFooter>
              <Button variant="outline" onClick={reset} disabled={commit.isPending}>
                Choisir un autre fichier
              </Button>
              <Button
                onClick={handleConfirm}
                disabled={blockedReason !== null || commit.isPending}
                aria-describedby={blockedReason ? 'import-blocked-reason' : undefined}
              >
                {commit.isPending ? 'Import...' : "Confirmer l'import"}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
