import { useState } from 'react'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Banner, BannerDescription } from '@/components/ui/banner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { useFocusReturn } from '@/hooks/useFocusReturn'
import { useHourValidationSetting, useUpdateHourValidation } from '@/hooks/useHourValidation'

/** Sort des déclarations en attente, dit avant de désactiver la validation. */
function pendingSentence(count: number): string {
  if (count === 0) return "Aucune déclaration n'est en attente."
  return count === 1
    ? '1 déclaration en attente sera validée et entrera dans les heures du membre, sans contrôle des chevauchements.'
    : `${count} déclarations en attente seront validées et entreront dans les heures des membres, sans contrôle des chevauchements.`
}

/**
 * Paramètres → Heures : validation des heures déclarées. Désactiver valide
 * toutes les déclarations en attente : confirmation chiffrée, nombre relu à
 * l'ouverture. Relecture échouée : l'ancien nombre n'est pas présenté comme
 * actuel, et rien ne se confirme avant une relecture réussie.
 */
export function HourValidationPanel() {
  const { data, isPending, isError, isFetching, refetch } = useHourValidationSetting()
  const update = useUpdateHourValidation()
  const [confirming, setConfirming] = useState(false)
  const { onCloseAutoFocus } = useFocusReturn(confirming)

  const change = (enabled: boolean) => {
    if (enabled) {
      update.mutate(true)
      return
    }
    void refetch()
    setConfirming(true)
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle as="h2">Validation des heures déclarées</CardTitle>
        <CardDescription>
          Les heures déclarées par un membre attendent l'accord d'un administrateur avant d'entrer dans ses totaux et
          dans les exports. Celles qu'un administrateur ajoute ou modifie sont validées d'office.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {data ? (
          <div className="flex items-center gap-2">
            <Switch
              id="hour-validation"
              checked={data.enabled}
              onCheckedChange={change}
              disabled={update.isPending}
            />
            <Label htmlFor="hour-validation" className="cursor-pointer">
              Exiger l'accord d'un administrateur
            </Label>
          </div>
        ) : isError ? (
          <Banner variant="destructive">
            <BannerDescription>Le réglage n'a pas pu être chargé. Rien n'a été modifié : rechargez la page.</BannerDescription>
          </Banner>
        ) : (
          isPending && <p className="text-sm text-muted-foreground">Chargement...</p>
        )}
      </CardContent>

      <AlertDialog open={confirming} onOpenChange={(open) => !open && !update.isPending && setConfirming(false)}>
        <AlertDialogContent className="sm:max-w-md" onCloseAutoFocus={onCloseAutoFocus}>
          <AlertDialogHeader>
            <AlertDialogTitle>Désactiver la validation ?</AlertDialogTitle>
            <AlertDialogDescription>
              {isFetching && !update.isPending
                ? 'Vérification des déclarations en attente…'
                : isError
                  ? "Le nombre de déclarations en attente n'a pas pu être vérifié. Rien n'a été modifié, réessayez."
                  : `${pendingSentence(data?.pendingEntries ?? 0)} Les déclarations refusées le restent. Ensuite, les heures déclarées compteront dès leur enregistrement.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="max-sm:[&>button]:flex-1">
            <AlertDialogCancel disabled={update.isPending}>Annuler</AlertDialogCancel>
            {isError && !update.isPending ? (
              <Button disabled={isFetching} onClick={() => void refetch()}>
                Réessayer
              </Button>
            ) : (
              <Button
                disabled={update.isPending || isFetching}
                onClick={() => update.mutate(false, { onSettled: () => setConfirming(false) })}
              >
                {update.isPending ? 'Désactivation…' : 'Désactiver la validation'}
              </Button>
            )}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  )
}
