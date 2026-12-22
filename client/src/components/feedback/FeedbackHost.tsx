import { useEffect, useRef, useState } from 'react'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { FeedbackDialog, type FeedbackDraft } from './FeedbackDialog'
import { registerFeedbackHost, type FeedbackOpenRequest } from './feedbackLauncher'

const EMPTY_DRAFT: FeedbackDraft = { type: null, message: '' }

/** Surcouches qui doivent disparaître avant l'ouverture : menu, tiroir, autre fenêtre. */
const OVERLAY = '[role="menu"], [role="dialog"], [role="alertdialog"]'
/** Au-delà, la fenêtre s'ouvre quand même : une surcouche restée affichée ne la bloque pas. */
const OVERLAY_WAIT_MS = 1000

/**
 * Lance `run` une fois le menu ou le tiroir d'où vient le clic retiré du DOM :
 * jamais deux surcouches à l'écran, et le focus est alors revenu à leur
 * déclencheur (« Menu utilisateur », ou « Ouvrir le menu » depuis le tiroir
 * mobile), qui devient l'ouvreur à qui le rendre.
 */
function afterOverlaysClose(run: () => void): () => void {
  if (!document.querySelector(OVERLAY)) {
    run()
    return () => {}
  }
  let restored: number | undefined
  const done = () => {
    observer.disconnect()
    clearTimeout(timer)
    // Radix rend le focus au déclencheur dans un `setTimeout` posé au retrait
    // de la surcouche : le relevé de l'ouvreur passe après lui.
    restored = window.setTimeout(run, 0)
  }
  const observer = new MutationObserver(() => {
    if (!document.querySelector(OVERLAY)) done()
  })
  const timer = window.setTimeout(done, OVERLAY_WAIT_MS)
  observer.observe(document.body, { childList: true, subtree: true })
  return () => {
    observer.disconnect()
    clearTimeout(timer)
    clearTimeout(restored)
  }
}

/**
 * Hôte unique de la fenêtre de signalement, monté par `App` sous
 * `AuthProvider` ; ouvert par `openFeedback()`. `Dialog` à partir de `md`,
 * `Sheet` bas en dessous, choisi à l'ouverture. La saisie survit à une
 * fermeture et n'est vidée qu'après un envoi réussi : fermer par erreur ne
 * fait rien perdre.
 */
export function FeedbackHost() {
  const isMobile = useMediaQuery('(max-width: 767.98px)')
  const isMobileRef = useRef(isMobile)
  useEffect(() => {
    isMobileRef.current = isMobile
  }, [isMobile])
  const [open, setOpen] = useState(false)
  const [sheet, setSheet] = useState(isMobile)
  const [draft, setDraft] = useState<FeedbackDraft>(EMPTY_DRAFT)
  const returnFocusRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    let cancelPending = () => {}
    const unregister = registerFeedbackHost((request: FeedbackOpenRequest) => {
      cancelPending()
      cancelPending = afterOverlaysClose(() => {
        returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
        // Type présélectionné (carte d'erreur), sauf sur un brouillon dont l'utilisateur a choisi le type.
        const preset = request.type
        if (preset)
          setDraft((current) => (current.type !== null && current.message.trim() ? current : { ...current, type: preset }))
        setSheet(isMobileRef.current)
        setOpen(true)
      })
    })
    return () => {
      cancelPending()
      unregister()
    }
  }, [])

  const restoreFocus = (event: Event) => {
    if (!returnFocusRef.current?.isConnected) return
    event.preventDefault()
    returnFocusRef.current.focus()
  }

  return (
    <FeedbackDialog
      open={open}
      sheet={sheet}
      draft={draft}
      onDraftChange={setDraft}
      onClose={() => setOpen(false)}
      onSent={() => {
        setDraft(EMPTY_DRAFT)
        setOpen(false)
      }}
      onCloseAutoFocus={restoreFocus}
    />
  )
}
