import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { Typography } from '@/components/ui/typography'
import { useDocumentTitle } from '@/hooks/useDocumentTitle'
import { usePublicConfig } from '@/hooks/usePublicConfig'
import { usePublicOrganization } from '@/hooks/usePublicOrganization'
import { SHARING_CONTACT, SHARING_PRIVACY_URL } from '@/components/sharing/sharingTexts'
import { ofName } from '@/lib/ofName'

/** Sans nom configuré, la page parle de l'organisation sans la nommer. */
const UNNAMED = "l'organisation qui vous a invité"

/**
 * Page `/confidentialite`, publique : ce que l'instance traite, pourquoi, qui
 * le lit. Adaptée à l'instance par le nom de l'organisation, et par
 * `/public/config` : destinataire des erreurs techniques, transmission des
 * problèmes et idées à l'équipe TimePick. Chacune est décrite si elle est
 * active, et encore après son arrêt tant que l'équipe TimePick garde des
 * copies. Durées chiffrées : seulement celles de l'équipe TimePick (12 mois au
 * plus pour les messages, 30 jours pour les erreurs).
 */
export function PrivacyPage() {
  useDocumentTitle({ title: 'Confidentialité' })
  const { data: organization } = usePublicOrganization()
  const config = usePublicConfig()
  const name = organization?.name.trim()
  const org = name || UNNAMED
  const Org = name || UNNAMED.charAt(0).toUpperCase() + UNNAMED.slice(1)
  const team = `l'équipe ${ofName(org)}`
  const errorTracking = config.data?.errorTracking ?? 'off'
  const errorCopies = errorTracking !== 'timepick' && (config.data?.errorCopies ?? false)
  const transmission = config.data?.feedbackForwarding ?? 'off'
  const forwarding = transmission === 'active'
  const copies = transmission !== 'off'
  /** Ce que l'équipe TimePick détient, ou va recevoir, de cette instance. */
  const held = [copies && 'des messages', (errorTracking === 'timepick' || errorCopies) && 'des erreurs']
    .filter(Boolean)
    .join(' et ')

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
          {held && (
            <Typography variant="body">
              Jensen Siu, mainteneur de TimePick, est responsable de l&apos;usage qu&apos;il fait {held} que
              reçoit l&apos;équipe TimePick, pour corriger et améliorer l&apos;application. Contact :{' '}
              <a href={`mailto:${SHARING_CONTACT}`} className="underline underline-offset-4">{SHARING_CONTACT}</a>.
            </Typography>
          )}
        </section>

        <section className="space-y-3">
          <Typography variant="h3" as="h2">Les données traitées</Typography>
          <Typography as="ul" variant="body" className="list-disc space-y-2 pl-6">
            <li>
              <strong>Votre compte</strong> : adresse e-mail, prénom et nom, et, si vous les renseignez dans votre
              profil, téléphone, profession et informations complémentaires. L&apos;équipe peut aussi vous classer
              dans des groupes (une commission, par exemple).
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
              (membre ou administrateur), dernières erreurs rencontrées et leur numéro de suivi). Une copie de votre
              message vous est envoyée par e-mail.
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
            Ces données servent à organiser la participation aux événements : vous inviter, réserver vos créneaux,
            compter vos heures, vous envoyer les e-mails qui vous concernent. Vos messages, et les
            erreurs techniques quand elles sont suivies, servent à corriger et à améliorer l&apos;application.
          </Typography>
        </section>

        <section className="space-y-3">
          <Typography variant="h3" as="h2">Qui peut les lire</Typography>
          <Typography variant="body">
            L&apos;équipe de {org}, qui administre l&apos;application, ainsi que la personne ou le prestataire qui
            héberge l&apos;application, pour son exploitation technique. Les e-mails qui vous sont adressés passent
            par le service d&apos;envoi d&apos;e-mails choisi par {org}.
            {forwarding &&
              " Les problèmes et les idées que vous envoyez sont aussi lus par l'équipe TimePick, qui développe l'application (voir ci-dessous)."}
            {transmission === 'stopped' &&
              " L'équipe TimePick peut encore lire les messages transmis avant l'arrêt (voir ci-dessous)."}
            {errorTracking === 'timepick' &&
              " Les erreurs techniques de l'application sont transmises à l'équipe TimePick, qui la développe (voir ci-dessous)."}
            {errorCopies &&
              " L'équipe TimePick garde encore les erreurs techniques transmises avant l'arrêt (voir ci-dessous)."}
          </Typography>
        </section>

        {copies && (
          <section className="space-y-3">
            <Typography variant="h3" as="h2">Transmission à l&apos;équipe TimePick</Typography>
            <Typography variant="body">
              {forwarding
                ? "Quand vous signalez un problème ou proposez une idée, votre message est aussi transmis à l'équipe TimePick, qui développe l'application, afin qu'elle puisse le corriger ou l'étudier."
                : "Votre organisation ne transmet plus les nouveaux messages. Ceux envoyés avant cet arrêt restent chez l'équipe TimePick jusqu'à ce qu'elle les ait traités, 12 mois au plus, ou jusqu'à la suppression du compte de leur auteur."}{' '}
              La copie contient votre message et les informations techniques jointes, mais ni votre nom, ni votre
              adresse e-mail, ni votre identifiant. L&apos;équipe TimePick sait de quelle organisation vient le
              message, mais pas qui l&apos;a écrit, sauf si le texte le révèle. La copie est gardée sur le serveur de
              l&apos;équipe TimePick, en France. Les questions (« Je n&apos;arrive pas à faire
              quelque chose ») ne sont jamais transmises : elles restent dans votre organisation.
            </Typography>
          </section>
        )}

        {(errorTracking !== 'off' || errorCopies) && (
          <section className="space-y-3">
            <Typography variant="h3" as="h2">Suivi des erreurs</Typography>
            {errorTracking !== 'off' && (
              <Typography variant="body">
                Pour corriger les problèmes techniques, les erreurs rencontrées par l&apos;application, y compris
                avant la connexion, sont transmises{' '}
                {errorTracking === 'timepick'
                  ? "à l'équipe TimePick, qui développe l'application"
                  : "à un service de suivi d'erreurs"}{' '}
                : message d&apos;erreur, page concernée (sans ses paramètres), version de l&apos;application et
                navigateur. Ni votre nom ni votre adresse e-mail n&apos;y sont joints. Un message d&apos;erreur peut
                parfois contenir un nom ; les adresses e-mail y sont masquées. Ces erreurs transitent par le serveur
                de l&apos;application, si bien que votre adresse IP n&apos;est pas transmise.
                {errorTracking === 'timepick' &&
                  " L'équipe TimePick peut savoir de quelle organisation vient l'erreur. Elle garde les erreurs 30 jours, sur son serveur en France."}
              </Typography>
            )}
            {errorCopies && (
              <Typography variant="body">
                Votre organisation ne transmet plus les erreurs techniques à l&apos;équipe TimePick, qui développe
                l&apos;application. Celles transmises avant cet arrêt sont effacées au bout de 30 jours.
              </Typography>
            )}
          </section>
        )}

        <section className="space-y-3">
          <Typography variant="h3" as="h2">Combien de temps</Typography>
          <Typography variant="body">
            Vos données sont conservées tant que votre compte existe. La suppression de votre compte supprime aussi
            vos réservations, vos heures déclarées et vos messages à l&apos;équipe.
            {copies &&
              " La copie transmise à l'équipe TimePick est effacée une fois traitée, et au plus tard au bout de 12 mois. Son effacement est aussi demandé automatiquement si votre compte est supprimé."}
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
          {held && (
            <Typography variant="body">
              Pour les copies détenues par l&apos;équipe TimePick, y compris pour vous opposer à leur usage, voir{' '}
              <a href={SHARING_PRIVACY_URL} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">
                son information sur les données
              </a>
              .
            </Typography>
          )}
        </section>

        <Button asChild variant="outline">
          <Link to="/">Retour à l&apos;accueil</Link>
        </Button>
      </article>
    </main>
  )
}
