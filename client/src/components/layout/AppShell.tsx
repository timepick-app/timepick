import { useState } from 'react'
import type { ReactNode } from 'react'
import { Menu } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { Typography } from '@/components/ui/typography'
import { useBrandName } from '@/hooks/useBrandName'
import { SidebarContent } from './SidebarContent'
import type { NavEntry } from './SidebarContent'

export interface AppShellProps {
  /**
   * Items de navigation. Optionnel : si absent, `SidebarContent` utilise sa
   * nav par défaut (admin). AppShell lui-même reste neutre (aucune valeur par
   * défaut codée ici) — la neutralité exigée par AC2 porte sur AppShell, pas
   * sur les défauts de SidebarContent (D2).
   */
  items?: NavEntry[]
  /** En-tête sidebar (logo). */
  header?: ReactNode
  /** Pied sidebar (profil + version). */
  footer?: ReactNode
  /** Titre de page rendu en `<h1>` dans `<main>`. */
  pageTitle?: ReactNode
  /** Élément placé à côté du titre de page, hors du `<h1>` (ex. mention « Heures de … »). */
  pageTitleAside?: ReactNode
  /** Actions de l'en-tête de page, à droite du titre (dérogation D5) ; le CTA principal en dernier enfant (R2). */
  pageActions?: ReactNode
  /** Contenu rendu en tête de `<main>`, au-dessus du titre (ex. bannière
   *  contextuelle de l'appelant). Reste dans la colonne de contenu paddée. */
  contentTop?: ReactNode
  /** Contenu de page. */
  children: ReactNode
  /** Rappel optionnel invoqué après une navigation mobile (en plus de la
   *  fermeture du tiroir, qui est gérée en interne par AppShell). */
  onMobileNavigate?: () => void
  /** Chemin de profil forwardé au `NavUser` du pied `SidebarContent` (D5).
   *  String opaque — AppShell reste neutre vis-à-vis du concept admin/member. */
  profilePath?: string
  /** Shell forwardé au `NavUser` du pied `SidebarContent` (D7 story 1.4).
   *  Opaque — AppShell ne fait que le passer. Défaut undefined → NavUser 'admin'. */
  shell?: 'admin' | 'member'
}

/**
 * AppShell — chrome de l'application (sidebar desktop + tiroir mobile + titre).
 *
 * Composant neutre : aucune référence à un concept admin (ni `/admin`, ni
 * libellé admin, ni `getPageTitle`). La nav, l'en-tête et le pied sont fournis
 * par l'appelant (par ex. `AdminLayout` passe les items admin). `SidebarContent`
 * est rendu deux fois : dans le tiroir mobile (avec fermeture sur navigation) et
 * dans l'aside desktop (sans rappel).
 */
export function AppShell({ items, header, footer, pageTitle, pageTitleAside, pageActions, contentTop, children, onMobileNavigate, profilePath, shell }: AppShellProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const brandName = useBrandName()

  const handleMobileNavigate = () => {
    setMobileMenuOpen(false)
    onMobileNavigate?.()
  }

  return (
    <div className="min-h-screen bg-background">
      {/* Mobile Header */}
      <header className="lg:hidden sticky top-0 z-50 bg-background flex items-center gap-3 p-4 border-b">
        <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
          <SheetTrigger asChild>
            <Button variant="ghost" size="icon" aria-label="Ouvrir le menu">
              <Menu className="h-5 w-5" />
            </Button>
          </SheetTrigger>
          <SheetContent side="left" className="w-64 p-0">
            <SheetTitle className="sr-only">Menu de navigation</SheetTitle>
            <SidebarContent
              items={items}
              header={header}
              footer={footer}
              onNavigate={handleMobileNavigate}
              profilePath={profilePath}
              shell={shell}
            />
          </SheetContent>
        </Sheet>
        <span className="min-w-0 truncate font-semibold text-lg">{brandName}</span>
      </header>

      <div className="lg:grid lg:grid-cols-[240px_1fr]">
        {/* Desktop Sidebar */}
        <aside className="hidden lg:flex lg:flex-col lg:h-screen lg:sticky lg:top-0 border-r bg-card">
          <SidebarContent items={items} header={header} footer={footer} onNavigate={undefined} profilePath={profilePath} shell={shell} />
        </aside>

        {/* Main Content */}
        <main className="p-4 lg:p-6 min-w-0">
          {contentTop}
          {/* En-tête de page (D5) : titre et mention à gauche, actions à droite ;
              empilés sous `sm`. Un seul <h1>, rendu une fois pour toutes les largeurs. */}
          {pageTitle && (
            <header className="mb-4 lg:mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <Typography variant="h1">{pageTitle}</Typography>
                {pageTitleAside}
              </div>
              {pageActions && (
                <div className="flex flex-wrap justify-end gap-2 empty:hidden max-sm:[&>*]:flex-1">{pageActions}</div>
              )}
            </header>
          )}

          {children}
        </main>
      </div>
    </div>
  )
}
