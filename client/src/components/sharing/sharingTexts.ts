import type { SharingPurpose } from '@timepick/shared'

/** Textes de l'accord, communs à l'écran et à la carte des Paramètres : mêmes promesses partout. */
export const SHARING_TITLE = 'Aider à améliorer TimePick'

export const SHARING_CONTACT = 'contact@timepick.app'

/** Information du mainteneur sur les données reçues (droits, base légale), publiée par la boîte aux lettres. */
export const SHARING_PRIVACY_URL = 'https://retours.timepick.app/confidentialite'

const roles = (received: string) =>
  `L'équipe TimePick est représentée par Jensen Siu, mainteneur de l'application, responsable de l'usage des ${received}, pour corriger et améliorer TimePick. Votre organisation décide de les transmettre : elle informe ses membres et répond à leurs demandes. Pour les copies, ils peuvent aussi écrire à ${SHARING_CONTACT}.`

const FEEDBACK_DATA =
  "Le message est transmis tel qu'il a été écrit, y compris les noms qu'il contient, mais sans le nom ni l'e-mail de son auteur. Il est accompagné d'informations techniques : page et événement consultés, version de l'application, navigateur, taille de l'écran, langue, fuseau et heure, rôle, dernières erreurs rencontrées et leur numéro de suivi. L'équipe TimePick sait de quelle organisation vient le message, mais pas qui l'a écrit, sauf si le texte le révèle. Les questions restent dans votre organisation."

const FEEDBACK_ERASURE =
  "La copie est gardée sur le serveur de l'équipe TimePick, en France. Elle est effacée une fois traitée, et au plus tard au bout de 12 mois. Son effacement est aussi demandé automatiquement si le compte de l'auteur est supprimé."

const ERRORS_DATA =
  "Les erreurs sont transmises automatiquement : message d'erreur, emplacement dans le code, page concernée, version de l'application et navigateur. Les erreurs rencontrées avant la connexion sont comprises. Le nom, l'e-mail et l'identifiant de la personne ne sont pas joints. Un message d'erreur peut parfois contenir un nom ; les adresses e-mail y sont masquées. L'équipe TimePick peut savoir de quelle organisation vient l'erreur."

const ERRORS_RETENTION =
  "Les erreurs sont gardées 30 jours sur le serveur de l'équipe TimePick, en France, puis effacées. Si vous retirez votre accord, celles déjà transmises y restent jusqu'à cette échéance."

interface SharingOption {
  label: string
  hint: string
}

export const SHARING_CHOICES: Record<
  SharingPurpose,
  {
    label: string
    question: string
    example: string
    yes: SharingOption
    no: SharingOption
    /** L'essentiel si l'administrateur accepte, toujours visible sur l'écran. */
    facts: { term: string; detail: string }[]
    /** Texte complet, replié. `members` précède le lien vers la page Confidentialité. */
    details: { title: string; paragraphs: string[]; members: string }
    savedGranted: string
    savedRefused: string
  }
> = {
  feedback: {
    label: 'Transmettre les problèmes et les idées de vos membres',
    question: 'Lui transmettre les problèmes et les idées de vos membres ?',
    example: 'Exemple : « Le bouton Réserver ne répond pas sur mon téléphone. »',
    yes: { label: 'Oui, les transmettre', hint: 'Vos membres en sont informés.' },
    no: { label: 'Non, ne pas les transmettre', hint: 'Les messages restent dans votre organisation.' },
    facts: [
      {
        term: 'Transmis',
        detail: "Le message tel qu'il est écrit, y compris les noms cités, et des informations techniques.",
      },
      { term: 'Non transmis', detail: "Le nom et l'e-mail de l'auteur. Les questions." },
      { term: 'Conservation', detail: "En France, jusqu'à la fin du traitement, 12 mois au plus." },
    ],
    details: {
      title: 'Détail des données transmises et de leur effacement',
      paragraphs: [FEEDBACK_DATA, FEEDBACK_ERASURE, roles('messages reçus')],
      members: "Vos membres le lisent au moment d'écrire un message et sur la",
    },
    savedGranted: "Choix enregistré : les problèmes et les idées de vos membres seront transmis à l'équipe TimePick.",
    savedRefused: "Choix enregistré : les problèmes et les idées de vos membres ne sont pas transmis à l'équipe TimePick.",
  },
  errors: {
    label: "Transmettre les erreurs techniques de l'application",
    question: "Lui transmettre les erreurs techniques de l'application ?",
    example: "Exemple : « La page Mon agenda ne s'affiche pas. »",
    yes: { label: 'Oui, les transmettre', hint: 'Envoi automatique, sans action des membres.' },
    no: { label: 'Non, ne pas les transmettre', hint: "Aucune erreur n'est transmise." },
    facts: [
      { term: 'Transmis', detail: "Le message d'erreur, la page concernée, la version et le navigateur." },
      { term: 'Non transmis', detail: "Le nom, l'e-mail et l'identifiant de la personne." },
      { term: 'Conservation', detail: 'En France, 30 jours.' },
    ],
    details: {
      title: 'Détail des erreurs transmises et de leur conservation',
      paragraphs: [ERRORS_DATA, ERRORS_RETENTION, roles('erreurs reçues')],
      members: 'Vos membres le lisent sur la',
    },
    savedGranted: "Choix enregistré : les erreurs techniques seront transmises à l'équipe TimePick.",
    savedRefused: "Choix enregistré : les erreurs techniques ne sont pas transmises à l'équipe TimePick.",
  },
}
