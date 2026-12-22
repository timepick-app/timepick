import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { Typography } from '@/components/ui/typography'
import { useDocumentTitle } from '@/hooks/useDocumentTitle'
import { usePublicConfig } from '@/hooks/usePublicConfig'
import { usePublicOrganization } from '@/hooks/usePublicOrganization'

/** Sans nom configuré, la page parle de l'organisation sans la nommer. */
const UNNAMED = "l'organisation qui vous a invité"

/**
 * Page `/confidentialite`, publique : ce que l'instance traite, pourquoi, qui
 * le lit. Adaptée à l'instance par le nom de l'organisation et par le suivi
 * des erreurs, décrit seulement s'il est activé (DSN client servi par
 * `/public/config`), et par la transmission des problèmes et idées à
 * l'équipe technique, décrite seulement si elle est activée. Ne promet
 * aucune durée de conservation chiffrée.
 */
export function PrivacyPage() {
  useDocumentTitle({ title: 'Confidentialité' })
  const { data: organization } = usePublicOrganization()
  const config = usePublicConfig()
  const name = organization?.name.trim()
  const org = name || UNNAMED
  const Org = name || UNNAMED.charAt(0).toUpperCase() + UNNAMED.slice(1)
  const team = `l'équipe de ${org}`
  const errorTracking = Boolean(config.data?.sentryDsn)
  const forwarding = config.data?.feedbackForwarding === true

  return (
    <main className="min-h-screen bg-muted/40 px-4 py-12">
      <article className="mx-auto w-full max-w-2xl space-y-6">
        <Typography variant="h1">Confidentialité</Typography>
        <Typography variant="body">
          Cette application est utilisée par {name ? <strong>{name}</strong> : UNNAMED} pour organiser les créneaux de participation de ses membres.
          Cette page explique quelles données elle traite, pourquoi, et qui peut les lire.
        </Typography>

        <section className="space-y-3">
          <Typography variant="h3" as="h2">Qui est responsable de vos données</Typography>
          <Typography variant="body">
            {Org} est responsable des données traitées par cette application. Pour toute question, ou pour exercer
            vos droits, adressez-vous à {team}.
          </Typography>
        </section>

        <section className="space-y-3">
          <Typography variant="h3" as="h2">Les données traitées</Typography>
          <Typography as="ul" variant="body" className="list-disc space-y-2 pl-6">
            <li>
              <strong>Votre compte</strong> : adresse e-mail, prénom et nom, et, si vous les renseignez dans votre
              profil, téléphone, profession et informations complémentaires.
            </li>
            <li>
              <strong>Votre participation</strong> : les événements auxquels vous êtes invité, les créneaux que vous
              réservez ou annulez, les présences et absences enregistrées par l&apos;équipe, et les heures que vous
              déclarez.
            </li>
            <li>
              <strong>Vos messages à l&apos;équipe</strong> : quand vous signalez un problème ou proposez une idée,
              votre message est conservé avec des informations techniques jointes automatiquement (page concernée,
              version de l&apos;application, navigateur, taille de l&apos;écran, langue, fuseau et heure, votre rôle
              (membre ou administrateur), dernières erreurs rencontrées). Une copie de votre message vous est envoyée
              par e-mail.
            </li>
            <li>
              <strong>Votre connexion</strong> : l&apos;application conserve dans votre navigateur les informations
              nécessaires pour vous garder connecté. Elle n&apos;utilise aucun cookie publicitaire ni de mesure
              d&apos;audience.
            </li>
          </Typography>
        </section>

        <section className="space-y-3">
          <Typography variant="h3" as="h2">Pourquoi</Typography>
          <Typography variant="body">
            Ces données servent uniquement à organiser la participation aux événements : vous inviter, réserver vos
            créneaux, compter vos heures, vous envoyer les e-mails qui vous concernent, et améliorer l&apos;application
            à partir de vos messages.
          </Typography>
        </section>

        <section className="space-y-3">
          <Typography variant="h3" as="h2">Qui peut les lire</Typography>
          <Typography variant="body">
            L&apos;équipe de {org}, qui administre l&apos;application, ainsi que la personne ou le prestataire qui
            héberge l&apos;application, pour son exploitation technique. Les e-mails qui vous sont adressés passent
            par le service d&apos;envoi d&apos;e-mails choisi par {org}.
            {forwarding &&
              " Les problèmes et les idées que vous envoyez sont aussi lus par l'équipe technique de l'application (voir ci-dessous)."}
          </Typography>
        </section>

        {forwarding && (
          <section className="space-y-3">
            <Typography variant="h3" as="h2">Transmission à l&apos;équipe technique</Typography>
            <Typography variant="body">
              Quand vous signalez un problème ou proposez une idée, votre message est aussi copié pour l&apos;équipe
              technique qui maintient l&apos;application, afin qu&apos;elle puisse le corriger ou l&apos;étudier. La
              copie contient votre message et les informations techniques jointes, mais ni votre nom, ni votre adresse
              e-mail, ni votre identifiant. Elle est conservée sur GitHub, un service de la société GitHub, Inc.,
              hébergé aux États-Unis. Les questions (« Je n&apos;arrive pas à faire quelque chose ») ne sont jamais
              transmises : elles restent dans votre organisation.
            </Typography>
          </section>
        )}

        {errorTracking && (
          <section className="space-y-3">
            <Typography variant="h3" as="h2">Suivi des erreurs</Typography>
            <Typography variant="body">
              Pour corriger les problèmes techniques, les erreurs rencontrées par l&apos;application sont transmises
              à un service de suivi d&apos;erreurs : message d&apos;erreur, page concernée (sans ses paramètres),
              version de l&apos;application et navigateur. Ni votre nom ni votre adresse e-mail n&apos;y sont
              joints. Ces erreurs transitent par le serveur de l&apos;application, si bien que votre adresse IP
              n&apos;est pas transmise au service.
            </Typography>
          </section>
        )}

        <section className="space-y-3">
          <Typography variant="h3" as="h2">Combien de temps</Typography>
          <Typography variant="body">
            Vos données sont conservées tant que votre compte existe. La suppression de votre compte supprime aussi
            vos réservations, vos heures déclarées et vos messages à l&apos;équipe.
            {forwarding &&
              " La copie transmise à l'équipe technique est effacée une fois le message traité ; elle ne contient ni votre nom ni votre adresse e-mail."}
          </Typography>
        </section>

        <section className="space-y-3">
          <Typography variant="h3" as="h2">Vos droits</Typography>
          <Typography variant="body">
            Vous pouvez consulter et corriger vos informations de profil vous-même, depuis votre espace. Pour obtenir
            une copie de vos données, en faire corriger d&apos;autres, ou demander la suppression de votre compte,
            adressez-vous à {team}. Si vous estimez que vos droits ne sont pas respectés, vous pouvez saisir la CNIL
            (cnil.fr).
          </Typography>
        </section>

        <Button asChild variant="outline">
          <Link to="/">Retour à l&apos;accueil</Link>
        </Button>
      </article>
    </main>
  )
}
