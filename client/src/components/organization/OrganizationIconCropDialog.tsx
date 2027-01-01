import { useState } from 'react'
import Cropper, { type Area } from 'react-easy-crop'
import { Banner, BannerDescription } from '@/components/ui/banner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Slider } from '@/components/ui/slider'
import type { LoadedImage } from '@/lib/readImageFile'
import { cn } from '@/lib/utils'
import { userFacingErrorMessage } from '@/lib/userFacingErrorMessage'
import type { IconCrop } from '@/services/organization.service'

/** Côté de l'icône d'iPhone : en dessous, l'image serait agrandie, donc floue. */
const SHARP_SIDE = 180

interface Props {
  image: LoadedImage
  /** Cadrage à reprendre ; sans lui, le plus grand carré centré. */
  initialCrop?: IconCrop
  /** `undefined` : image entière. Rejette en cas d'échec. */
  onSave: (crop: IconCrop | undefined) => Promise<void>
  onCancel: () => void
  /** Fenêtre fermée : rend le focus à la page. */
  onClosed: () => void
}

/** La zone cadrée, telle qu'elle apparaîtra à `side` pixels. */
function CropPreview({ image, crop, side, className }: { image: LoadedImage; crop: IconCrop; side: number; className?: string }) {
  const scale = side / crop.size
  return (
    <span className={cn('relative block shrink-0 overflow-hidden bg-background', className)} style={{ width: side, height: side }}>
      <img
        src={image.src}
        alt=""
        className="absolute max-w-none"
        style={{ width: image.width * scale, height: image.height * scale, left: -crop.x * scale, top: -crop.y * scale }}
      />
    </span>
  )
}

/** Fenêtre de recadrage : déplacer, zoomer, valider. Chargée à l'ouverture seulement. */
export default function OrganizationIconCropDialog({ image, initialCrop, onSave, onCancel, onClosed }: Props) {
  const shortSide = Math.min(image.width, image.height)
  const maxZoom = Math.max(1, shortSide / SHARP_SIDE)
  const [position, setPosition] = useState({ x: 0, y: 0 })
  const [zoom, setZoom] = useState(1)
  const [crop, setCrop] = useState<IconCrop>(
    initialCrop ?? {
      x: Math.floor((image.width - shortSide) / 2),
      y: Math.floor((image.height - shortSide) / 2),
      size: shortSide,
    },
  )
  const [saving, setSaving] = useState<'crop' | 'whole' | null>(null)
  const [error, setError] = useState<string | null>(null)

  // Entiers, et jamais hors de l'image : le serveur refuse un cadre qui dépasse.
  const handleAreaChange = (_percentages: Area, area: Area) => {
    const size = Math.min(Math.round(area.width), shortSide)
    setCrop({
      x: Math.max(0, Math.min(Math.round(area.x), image.width - size)),
      y: Math.max(0, Math.min(Math.round(area.y), image.height - size)),
      size,
    })
  }

  const save = async (choice: 'crop' | 'whole') => {
    setError(null)
    setSaving(choice)
    try {
      await onSave(choice === 'crop' ? crop : undefined)
    } catch (err) {
      setError(
        userFacingErrorMessage(err, "L'enregistrement de l'icône a échoué. Votre cadrage est toujours à l'écran, réessayez."),
      )
      setSaving(null)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onCancel()}>
      <DialogContent
        className="max-h-dvh overflow-y-auto"
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          onClosed()
        }}
      >
        <DialogHeader>
          <DialogTitle>Cadrer l&apos;icône</DialogTitle>
          <DialogDescription>
            {/* `id` sur un enfant : Radix lie lui-même la description à la fenêtre par le sien. */}
            <span id="icon-crop-help">
              Zoomez et déplacez l&apos;image pour choisir la partie à garder.
              {/* Écran tactile et non écran étroit : un fort zoom sur ordinateur rétrécit aussi la page. */}
              <span className="[@media(pointer:coarse)]:hidden">
                {' '}
                Au clavier&nbsp;: les flèches déplacent l&apos;image.
              </span>
            </span>
          </DialogDescription>
        </DialogHeader>

        <div className="relative h-56 overflow-hidden rounded-md bg-muted">
          <Cropper
            image={image.src}
            crop={position}
            zoom={zoom}
            maxZoom={maxZoom}
            initialCroppedAreaPixels={
              initialCrop && { x: initialCrop.x, y: initialCrop.y, width: initialCrop.size, height: initialCrop.size }
            }
            aspect={1}
            showGrid={false}
            keyboardStep={5}
            onCropChange={setPosition}
            onZoomChange={setZoom}
            onCropAreaChange={handleAreaChange}
            // Focus : filet clair et filet sombre, l'un des deux reste visible quelle que soit l'image.
            // À l'intérieur du cadre, qui peut occuper toute la hauteur et serait rogné.
            classes={{
              cropAreaClassName:
                'focus-visible:!border-2 focus-visible:!border-background focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-foreground',
            }}
            cropperProps={{ role: 'group', 'aria-label': "Cadre de l'icône", 'aria-describedby': 'icon-crop-help' }}
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor="icon-crop-zoom">Zoom</Label>
          <div className="flex items-center gap-3">
            <Slider
              id="icon-crop-zoom"
              min={1}
              max={maxZoom}
              step={0.01}
              value={zoom}
              onValueChange={setZoom}
              disabled={maxZoom === 1}
              aria-valuetext={`${Math.round(zoom * 100)} %`}
              aria-describedby={shortSide <= SHARP_SIDE ? 'icon-crop-small' : undefined}
            />
            <span className="w-14 text-right text-sm tabular-nums text-muted-foreground">{Math.round(zoom * 100)} %</span>
          </div>
          {shortSide <= SHARP_SIDE && (
            <p id="icon-crop-small" className="text-xs text-muted-foreground">
              {shortSide < SHARP_SIDE
                ? "Image petite : l'icône sera floue sur téléphone, et le zoom n'est pas disponible."
                : "Image trop petite pour zoomer sans flou."}
            </p>
          )}
        </div>

        <div className="space-y-2" aria-hidden="true">
          <p className="text-sm font-medium leading-none">Aperçu</p>
          <div className="flex items-end justify-center gap-8 rounded-md border bg-muted px-4 py-3">
            {[16, 32].map((side) => (
              <span key={side} className="flex flex-col items-center gap-1 text-xs text-muted-foreground">
                <CropPreview image={image} crop={crop} side={side} />
                {side === 16 ? 'Onglet' : 'Favoris'}
              </span>
            ))}
            <span className="flex flex-col items-center gap-1 text-xs text-muted-foreground">
              <CropPreview image={image} crop={crop} side={48} className="rounded-xl" />
              Téléphone
            </span>
          </div>
        </div>

        {error && (
          <Banner variant="destructive">
            <BannerDescription>{error}</BannerDescription>
          </Banner>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onCancel} disabled={saving !== null}>
            Annuler
          </Button>
          {/* Image carrée : le résultat serait identique au cadre de départ. */}
          {image.width !== image.height && (
            <Button type="button" variant="outline" onClick={() => void save('whole')} disabled={saving !== null}>
              {saving === 'whole' ? 'Enregistrement...' : "Garder l'image entière"}
            </Button>
          )}
          <Button type="button" onClick={() => void save('crop')} disabled={saving !== null}>
            {saving === 'crop' ? 'Enregistrement...' : 'Utiliser ce cadrage'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
