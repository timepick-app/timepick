import { useRef } from 'react'
import { useIsMutating, useMutation } from '@tanstack/react-query'
import { Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { FileDropzone } from '@/components/ui/file-dropzone'
import { Label } from '@/components/ui/label'
import { useRefocusWhenReady } from '@/hooks/useFocusReturn'
import { IMAGE_UPLOAD_ACCEPT, IMAGE_UPLOAD_HINT, IMAGE_UPLOAD_MAX_BYTES } from '@/lib/imageUpload'
import { userFacingErrorMessage } from '@/lib/userFacingErrorMessage'
import {
  deleteOrganizationLogo,
  uploadOrganizationLogo,
  type OrganizationImageVariant,
} from '@/services/organization.service'

const MUTATION_KEY = ['organization-logo']

interface Props {
  /** URL du logo enregistré, `''` si absent. */
  logo: string
  variant: OrganizationImageVariant
  disabled?: boolean
  /** Logo enregistré (nouvelle URL) ou supprimé (`''`). */
  onChange: (logo: string) => void
}

/** Réglage du logo de l'organisation. Envoi et suppression sont enregistrés aussitôt. */
export function OrganizationLogoField({ logo, variant, disabled = false, onChange }: Props) {
  const fieldRef = useRef<HTMLDivElement>(null)
  // `null` : suppression.
  const { mutate, isPending, variables } = useMutation({
    mutationKey: MUTATION_KEY,
    mutationFn: async (file: File | null) => {
      if (file) return uploadOrganizationLogo(file, variant)
      await deleteOrganizationLogo(variant)
      return ''
    },
    onSuccess: (savedLogo, file) => {
      onChange(savedLogo)
      toast.success(file ? 'Logo mis à jour' : 'Logo supprimé')
    },
    onError: (err, file) => {
      toast.error(
        userFacingErrorMessage(
          err,
          file
            ? "L'envoi du logo a échoué. Le logo n'a pas été modifié, réessayez."
            : "La suppression du logo a échoué. Le logo n'a pas été supprimé, réessayez.",
        ),
      )
    },
  })

  // Compte aussi un envoi lancé avant un changement d'étape de l'assistant : deux
  // envois simultanés pourraient laisser à l'écran le logo déjà remplacé.
  const isBusy = useIsMutating({ mutationKey: MUTATION_KEY }) > 0 || disabled
  // La zone est désactivée pendant l'envoi et « Supprimer le logo » disparaît avec le logo.
  const refocus = useRefocusWhenReady(!isBusy, fieldRef, () =>
    fieldRef.current?.querySelector<HTMLInputElement>('input[type="file"]')?.focus(),
  )
  const save = (file: File | null) => mutate(file, { onSettled: refocus })

  return (
    <div ref={fieldRef} className="space-y-2">
      <Label id="organization-logo-label">Logo de l&apos;organisation</Label>
      <FileDropzone
        testId="organization-logo"
        aria-labelledby="organization-logo-label"
        onFileSelected={save}
        accept={IMAGE_UPLOAD_ACCEPT}
        maxSizeBytes={IMAGE_UPLOAD_MAX_BYTES}
        isUploading={isPending && variables !== null}
        disabled={isBusy}
        hint={IMAGE_UPLOAD_HINT}
        preview={
          logo ? (
            <img
              src={logo}
              alt=""
              className="h-12 w-auto rounded border object-contain"
              data-testid="organization-logo-preview"
            />
          ) : undefined
        }
      >
        {logo && (
          <Button
            type="button"
            variant="outline-destructive"
            size="sm"
            onClick={() => save(null)}
            disabled={isBusy}
            data-testid="organization-logo-remove-button"
          >
            <Trash2 aria-hidden="true" />
            {isPending && variables === null ? 'Suppression...' : 'Supprimer le logo'}
          </Button>
        )}
      </FileDropzone>
    </div>
  )
}
