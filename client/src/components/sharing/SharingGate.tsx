import { useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useLocation } from 'react-router-dom'
import { sharingNeedsAnswer } from '@timepick/shared'
import { setupSteps } from '@/components/setup/setupSteps'
import { Typography } from '@/components/ui/typography'
import { useSharingSettings } from '@/hooks/useSharingSettings'
import { isSetupHandoff } from '@/lib/setupHandoff'
import { getAdminEncryptionKey } from '@/services/encryption-key.service'
import { SharingConsentScreen } from './SharingConsentScreen'

/**
 * Remplace toute page d'administration par l'écran d'accord tant qu'un choix
 * attend une réponse ; l'adresse ne change pas, la page demandée s'affiche
 * ensuite. Une fois affiché, l'écran décide seul de sa fermeture.
 *
 * La décision est prise une fois par entrée dans l'administration : une
 * relecture en arrière-plan ne remplace jamais une page où un travail est en
 * cours. Accord illisible (serveur en erreur) : l'administration reste
 * accessible, l'écran revient au chargement suivant.
 *
 * Juste après l'installation, l'écran en est la dernière étape et reprend sa
 * progression ; la source de la clé dit si l'assistant montrait l'étape « Clé
 * de chiffrement », donc combien d'étapes compter.
 */
export function SharingGate({ children }: { children: ReactNode }) {
  const [passed, setPassed] = useState(false)
  const [asked, setAsked] = useState(false)
  const { data, isError } = useSharingSettings()
  const fromSetup = isSetupHandoff(useLocation().state)
  const encryptionKey = useQuery({
    queryKey: ['admin', 'encryption-key'],
    queryFn: getAdminEncryptionKey,
    enabled: fromSetup,
    retry: false,
  })

  const mustAnswer = data?.choices.some(sharingNeedsAnswer) ?? false
  if (!asked && mustAnswer) setAsked(true)
  if (!passed && !asked && !mustAnswer && (data !== undefined || isError)) setPassed(true)
  if (passed) return <>{children}</>

  if (data === undefined || (fromSetup && encryptionKey.isPending)) {
    return (
      <div role="status" className="flex min-h-screen items-center justify-center bg-muted/40">
        <Typography color="muted">Chargement…</Typography>
      </div>
    )
  }
  return (
    <SharingConsentScreen
      choices={data.choices}
      steps={fromSetup ? setupSteps(encryptionKey.data?.source) : undefined}
      onClose={() => setPassed(true)}
    />
  )
}
