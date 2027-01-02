import { useEffect, useRef, useState, type RefObject } from 'react'

const usable = (el: HTMLElement | null | undefined): el is HTMLElement =>
  !!el && el.isConnected && el !== document.body && !el.matches(':disabled')

/**
 * Rend le focus, à la fermeture d'un `Dialog` ou d'un `Sheet` ouvert par
 * programme, à l'élément qui l'avait à l'ouverture (spécification des heures,
 * § 9). Sans `DialogTrigger` / `SheetTrigger`, Radix n'a nulle part où le
 * rendre et il tombe sur `body`.
 *
 * - L'élément est relevé au rendu qui ouvre, avant que Radix ne déplace le
 *   focus dans le contenu.
 * - `remember(el)` désigne l'ouvreur explicitement : nécessaire depuis un menu
 *   déroulant, dont l'élément focalisé à l'ouverture est l'entrée du menu,
 *   démontée ensuite.
 * - `fallback` : repère stable quand l'ouvreur a disparu entre-temps (ligne
 *   supprimée, membre sorti du tableau) ou s'est désactivé.
 *
 * À passer à `onCloseAutoFocus` du contenu.
 */
export function useFocusReturn(open: boolean, fallback?: () => HTMLElement | null) {
  const [wasOpen, setWasOpen] = useState(open)
  const [opener, setOpener] = useState<HTMLElement | null>(null)
  const remembered = useRef<HTMLElement | null>(null)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setOpener(document.activeElement instanceof HTMLElement ? document.activeElement : null)
  }

  const onCloseAutoFocus = (event: Event) => {
    const target = [remembered.current, opener].find(usable) ?? fallback?.()
    if (!usable(target)) return
    event.preventDefault()
    target.focus()
  }
  const remember = (el: HTMLElement | null) => {
    remembered.current = el
  }
  return { onCloseAutoFocus, remember }
}

/**
 * Replace le focus après une action qui désactive un champ ou retire le bouton
 * cliqué : sans cela, le focus clavier retombe en haut de page.
 *
 * La fonction renvoyée demande le retour ; `focus` est appelé au premier rendu où
 * `ready` est vrai, car un champ désactivé ne prend pas le focus. Sans effet si
 * l'utilisateur est passé entre-temps à un champ hors de `area` : sa frappe serait détournée.
 */
export function useRefocusWhenReady(ready: boolean, area: RefObject<HTMLElement | null>, focus: () => void) {
  const requested = useRef(false)
  useEffect(() => {
    if (!ready || !requested.current) return
    requested.current = false
    const active = document.activeElement
    if (!active || active === document.body || area.current?.contains(active)) focus()
  })
  return () => {
    requested.current = true
  }
}
