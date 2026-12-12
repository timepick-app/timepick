import { Link } from "react-router-dom"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Typography } from "@/components/ui/typography"

export function PrototypesView() {
  return (
    <>
      <header className="space-y-2">
        <Typography variant="h1">Prototypes différés</Typography>
        <Typography variant="body" color="muted">
          Maquettes de fonctionnalités pas encore livrées, sur données fictives. Les primitives autrefois prototypées ici (Slider, Combobox) sont livrées — voir <strong>Formulaires</strong>.
        </Typography>
      </header>

      {/* Heures déclarées — maquette cliquable */}
      <Card>
        <CardHeader>
          <CardTitle>Heures déclarées — maquette cliquable</CardTitle>
          <CardDescription>
            Parcours des heures déclarées et des types d'heures (espace membre et admin, un ou deux types), sur des données fictives en mémoire. Rendue en pleine fenêtre pour valider les paliers responsives.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button asChild>
            <Link to="/design-system/maquette-heures/me">Ouvrir la maquette</Link>
          </Button>
        </CardContent>
      </Card>
    </>
  )
}
