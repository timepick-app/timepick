import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Crop, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { FileDropzone } from '@/components/ui/file-dropzone'
import { Label } from '@/components/ui/label'
import { FALLBACK_BRAND_NAME } from '@/hooks/useBrandName'
import { useRefocusWhenReady } from '@/hooks/useFocusReturn'
import { announceOrgIconChange, usePublicOrganization } from '@/hooks/usePublicOrganization'
import { IMAGE_UPLOAD_ACCEPT, IMAGE_UPLOAD_HINT, IMAGE_UPLOAD_MAX_BYTES } from '@/lib/imageUpload'
import { readImageFile, type LoadedImage } from '@/lib/readImageFile'
import { userFacingErrorMessage } from '@/lib/userFacingErrorMessage'
import {
  resetOrganizationIcon,
  uploadOrganizationIcon,
  type IconCrop,
  type OrganizationImageVariant,
} from '@/services/organization.service'
import { OrganizationIconPreview } from './OrganizationIconPreview'

type CropDialog = typeof import('./OrganizationIconCropDialog').default

/** Une image ouverte dans la fenêtre de recadrage, avec le cadrage à y reprendre. */
interface Cropping {
  image: LoadedImage
  CropDialog: CropDialog
  crop?: IconCrop
  /** Rouverte par « Modifier le cadrage », qui reprend le focus à la fermeture. */
  reopened?: boolean
}

/** Miroir du minimum serveur : refuse avant d'ouvrir la fenêtre de recadrage. */
const MIN_SIDE = 48

interface Props {
  /** Nom affiché dans l'aperçu, saisie en cours comprise. */
  name: string
  variant: OrganizationImageVariant
  disabled?: boolean
}

/**
 * Réglage de l'icône de l'organisation : onglet du navigateur et raccourci sur
 * téléphone. Indépendant du logo. Toute image passe par la fenêtre de
 * recadrage : l'administrateur juge du cadrage, jamais un seuil de proportions.
 * L'enregistrement est immédiat, comme pour le logo.
 */
export function OrganizationIconField({ name, variant, disabled = false }: Props) {
  const queryClient = useQueryClient()
  const { data: organization } = usePublicOrganization()
  const iconVersion = organization?.iconVersion ?? ''
  const [cropping, setCropping] = useState<Cropping | null>(null)
  // Dernière image enregistrée depuis cet écran : gardée en mémoire seulement, pour
  // ajuster le cadrage après avoir vu le résultat. Valable tant que `version` est en place.
  const [saved, setSaved] = useState<(Cropping & { version: string }) | null>(null)
  const [isReading, setIsReading] = useState(false)
  const [isResetting, setIsResetting] = useState(false)
  const [fileError, setFileError] = useState<string | null>(null)
  const fieldRef = useRef<HTMLDivElement>(null)
  const recropRef = useRef<HTMLButtonElement>(null)

  // La zone est désactivée pendant la lecture du fichier et le bouton « Rétablir »
  // disparaît : sans retour explicite, le focus clavier retomberait en haut de page.
  const focusDropzone = () => fieldRef.current?.querySelector<HTMLInputElement>('input[type="file"]')?.focus()
  const isBusy = disabled || isReading || isResetting
  const refocusDropzone = useRefocusWhenReady(!isBusy, fieldRef, focusDropzone)

  const refuse = (message: string) => {
    setFileError(message)
    refocusDropzone()
  }

  const handleFile = async (file: File) => {
    setFileError(null)
    setIsReading(true)
    try {
      const loaded = await readImageFile(file).catch(() => null)
      if (!loaded) {
        refuse("Cette image est illisible ou endommagée. L'icône n'a pas changé, choisissez un autre fichier.")
        return
      }
      if (Math.min(loaded.width, loaded.height) < MIN_SIDE) {
        refuse(
          `Image trop petite (${loaded.width} × ${loaded.height} px). L'icône n'a pas changé : choisissez une image d'au moins ${MIN_SIDE} pixels de côté.`,
        )
        return
      }
      // Chargée ici et non par `lazy` : un échec (coupure, nouvelle version déployée)
      // remplacerait toute la page par l'écran d'erreur, saisie en cours comprise.
      const { default: CropDialog } = await import('./OrganizationIconCropDialog')
      setCropping({ image: loaded, CropDialog })
    } catch {
      refuse(
        "La fenêtre de recadrage n'a pas pu s'ouvrir. L'icône n'a pas changé : vérifiez votre connexion, puis réessayez ou rechargez la page.",
      )
    } finally {
      setIsReading(false)
    }
  }

  /** Rejette en cas d'échec : la fenêtre reste ouverte et affiche le message. */
  const handleSave = async ({ image, CropDialog }: Cropping, crop: IconCrop | undefined) => {
    const version = await uploadOrganizationIcon(image.file, crop, variant)
    await announceOrgIconChange(queryClient, version)
    setSaved({ image, CropDialog, crop, version })
    setCropping(null)
    toast.success('Icône mise à jour')
  }

  const handleReset = async () => {
    setFileError(null)
    setIsResetting(true)
    try {
      await resetOrganizationIcon(variant)
      await announceOrgIconChange(queryClient, '')
      toast.success('Icône TimePick rétablie')
    } catch (err) {
      toast.error(userFacingErrorMessage(err, "L'icône TimePick n'a pas pu être rétablie. Votre icône est toujours en place, réessayez."))
    } finally {
      setIsResetting(false)
      refocusDropzone()
    }
  }

  return (
    <div ref={fieldRef} className="space-y-2">
      <Label id="organization-icon-label">Icône de l&apos;onglet</Label>
      <FileDropzone
        testId="organization-icon"
        aria-labelledby="organization-icon-label"
        onFileSelected={(file) => void handleFile(file)}
        accept={IMAGE_UPLOAD_ACCEPT}
        maxSizeBytes={IMAGE_UPLOAD_MAX_BYTES}
        disabled={isBusy}
        hint={IMAGE_UPLOAD_HINT}
        isDefaultPreview={!iconVersion}
        error={fileError}
        preview={<OrganizationIconPreview iconVersion={iconVersion} name={name.trim() || FALLBACK_BRAND_NAME} />}
      >
        <div className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-2">
          {saved && saved.version === iconVersion && (
            <Button
              ref={recropRef}
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setCropping({ ...saved, reopened: true })}
              disabled={isBusy}
              data-testid="organization-icon-recrop-button"
            >
              <Crop aria-hidden="true" />
              Modifier le cadrage
            </Button>
          )}
          {iconVersion && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleReset()}
              disabled={isBusy}
              data-testid="organization-icon-reset-button"
            >
              <RotateCcw aria-hidden="true" />
              {isResetting ? 'Rétablissement...' : "Rétablir l'icône TimePick"}
            </Button>
          )}
          <p className="text-xs text-muted-foreground" data-testid="organization-icon-state">
            {iconVersion ? 'Icône de votre organisation' : 'Icône TimePick par défaut'}
          </p>
        </div>
      </FileDropzone>
      <p className="text-xs text-muted-foreground">
        La petite image affichée en haut du navigateur, à côté du nom de la page («&nbsp;favicon&nbsp;»), et sur l&apos;écran
        d&apos;accueil des téléphones. Si votre organisation a une version carrée de son logo, sans texte, utilisez-la
        ici.
      </p>
      {cropping && (
        <cropping.CropDialog
          image={cropping.image}
          initialCrop={cropping.crop}
          onSave={(crop) => handleSave(cropping, crop)}
          onCancel={() => setCropping(null)}
          onClosed={cropping.reopened ? () => recropRef.current?.focus() : focusDropzone}
        />
      )}
    </div>
  )
}
