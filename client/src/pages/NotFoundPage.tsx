import { Link } from 'react-router-dom'
import { SearchX } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { useDocumentTitle } from '@/hooks/useDocumentTitle'

/** Toute URL sans route : sans cette page, l'écran resterait blanc. `/` renvoie chacun à son accueil. */
export function NotFoundPage() {
  useDocumentTitle({ title: 'Page introuvable' })
  return (
    <main className="flex min-h-screen items-center justify-center bg-muted/40 px-4 py-12">
      <Card className="w-full max-w-md">
        <CardHeader className="items-center text-center">
          <SearchX className="size-8 text-muted-foreground" aria-hidden="true" />
          <CardTitle as="h1">Page introuvable</CardTitle>
          <CardDescription>Cette page n&apos;existe pas ou a changé d&apos;adresse.</CardDescription>
        </CardHeader>
        <CardContent className="flex justify-center">
          <Button asChild>
            <Link to="/">Retour à l&apos;accueil</Link>
          </Button>
        </CardContent>
      </Card>
    </main>
  )
}
