/**
 * Source unique des codes d'erreur de l'API.
 *
 * Le serveur ne pose plus de littéral : il écrit `ERROR_CODES.SLOT_FULL`. Le
 * client n'en recopie plus : sa liste blanche indexe cet objet. Un code renommé
 * ici casse la compilation **des deux côtés** au lieu de disparaître en silence
 * de la liste blanche — ce qui était le mode de panne : le message serveur
 * cessait de s'afficher sans qu'aucun test ne bouge.
 *
 * Ce n'est pas une `enum` TypeScript : le dépôt n'en contient aucune, le client
 * compile sous `erasableSyntaxOnly` (qui les interdit), et une `enum` de chaînes
 * refuse `'SLOT_FULL'` là où le type est attendu — friction inutile dans les
 * ~2 000 assertions de test qui comparent des chaînes. Un objet figé plus une
 * union dérivée donnent exactement la même garantie de renommage.
 *
 * **Un code ne se crée pas sans son message.** Tout code ajouté ici arrive avec
 * la phrase qu'il porte côté serveur, et cette phrase dit à l'utilisateur ce qui
 * a échoué, ce qu'il en est de son travail, et quoi faire ensuite. Un code dont
 * le message n'apprend rien de plus que le repli de l'appelant n'a pas à exister.
 *
 * Un code présent ici n'est pas affichable pour autant : l'affichage se décide
 * dans la liste blanche du client, volontairement plus petite.
 */
export const ERROR_CODES = {
  // --- Conflits métier sur les créneaux ------------------------------------
  /** Capacité atteinte pendant que l'utilisateur hésitait. */
  SLOT_FULL: 'SLOT_FULL',
  /**
   * Créneau terminé : inscription refusée, désinscription aussi — une
   * réservation comptable (heures & présences) ne disparaît pas par la main du
   * membre. Le refus de désinscription dit que la réservation est conservée et
   * renvoie vers un administrateur.
   */
  SLOT_PAST: 'SLOT_PAST',
  /**
   * Début ou fin d'un créneau terminé : ses réservations comptent dans les
   * heures réalisées, le déplacer réécrirait des heures déjà faites. Les autres
   * champs restent modifiables, et le message le dit.
   */
  SLOT_ENDED: 'SLOT_ENDED',
  /**
   * Marquage de présence sur une réservation non comptable (créneau à venir,
   * en cours ou annulé, événement non publié). Message à porter : « Cette
   * réservation ne compte pas dans les heures : son créneau n'est pas terminé,
   * a été annulé, ou son événement n'est pas publié. Rechargez la page pour
   * voir son état actuel. »
   */
  BOOKING_NOT_ACCOUNTABLE: 'BOOKING_NOT_ACCOUNTABLE',
  /**
   * Création d'un créneau dont le début est dans le passé : refusée, la saisie
   * reste à l'écran. La modification d'un créneau existant n'est pas concernée.
   */
  SLOT_START_IN_PAST: 'SLOT_START_IN_PAST',
  /**
   * Envoi d'invitations refusé : l'événement n'a aucun créneau, aucun créneau
   * à venir, ou est terminé. Rien n'est parti ; le message dit quoi ajouter.
   */
  INVITATIONS_NOT_SENDABLE: 'INVITATIONS_NOT_SENDABLE',
  /** Créneau annulé par un admin : plus modifiable. */
  SLOT_CANCELLED: 'SLOT_CANCELLED',
  /** Annulation demandée sur un créneau déjà annulé. */
  SLOT_ALREADY_CANCELLED: 'SLOT_ALREADY_CANCELLED',
  /** L'utilisateur a déjà une réservation sur ce créneau. */
  ALREADY_BOOKED: 'ALREADY_BOOKED',
  /** Réservation tentée avant `events.opens_at` (F-020) : fenêtre pas encore ouverte. */
  BOOKING_NOT_OPEN: 'BOOKING_NOT_OPEN',
  /** Défaut de `ConflictError` quand l'appelant n'a pas nommé son conflit. */
  CONFLICT: 'CONFLICT',
  /**
   * Heure déclarée chevauchant une autre heure du membre (heure déclarée ou
   * créneau réalisé). `details` porte l'heure en conflit (`HourEntryConflict`) :
   * le client l'affiche sous les champs Début et Fin.
   */
  HOUR_ENTRY_OVERLAP: 'HOUR_ENTRY_OVERLAP',
  /**
   * Heure déclarée modifiée ou traitée depuis son affichage par un
   * administrateur : sa décision, ou sa modification, n'est pas enregistrée. Le
   * message dit l'état actuel de l'heure.
   */
  HOUR_ENTRY_CHANGED: 'HOUR_ENTRY_CHANGED',
  /**
   * Décision d'un administrateur sur une heure déjà dans l'état demandé (validée
   * ou refusée par un autre, ou par lui-même quand la réponse s'est perdue) :
   * rien n'est enregistré, mais ce n'est pas un échec.
   */
  HOUR_ENTRY_ALREADY_REVIEWED: 'HOUR_ENTRY_ALREADY_REVIEWED',

  // --- Ressources absentes --------------------------------------------------
  /**
   * Code-seau : porte le `message` d'une `NotFoundError` relayée telle quelle.
   * Ses émetteurs n'appellent qu'`eventService`, dont le seul message est
   * « Événement non trouvé ». Sûreté d'accessibilité, pas de contrat — brancher
   * un service qui lève sa propre `NotFoundError` élargit silencieusement ce qui
   * s'affiche. Préférer un code nommé à chaque fois que c'est possible.
   */
  NOT_FOUND: 'NOT_FOUND',
  EVENT_NOT_FOUND: 'EVENT_NOT_FOUND',
  /** Événement existant mais pas encore publié. */
  EVENT_NOT_PUBLISHED: 'EVENT_NOT_PUBLISHED',
  SLOT_NOT_FOUND: 'SLOT_NOT_FOUND',
  BOOKING_NOT_FOUND: 'BOOKING_NOT_FOUND',
  USER_NOT_FOUND: 'USER_NOT_FOUND',
  /** Exercice (heures & présences) supprimé entre-temps ou identifiant inconnu. */
  EXERCISE_NOT_FOUND: 'EXERCISE_NOT_FOUND',
  /** Type d'heures supprimé entre-temps ou identifiant inconnu (remplaçant compris). */
  HOUR_TYPE_NOT_FOUND: 'HOUR_TYPE_NOT_FOUND',
  /** Groupe de membres supprimé entre-temps ou identifiant inconnu. */
  MEMBER_GROUP_NOT_FOUND: 'MEMBER_GROUP_NOT_FOUND',
  /**
   * Heure déclarée supprimée entre-temps, inconnue, d'un autre membre ou
   * d'identifiant mal formé (jamais distingués : on ne révèle pas la ligne d'un autre).
   */
  HOUR_ENTRY_NOT_FOUND: 'HOUR_ENTRY_NOT_FOUND',
  /** Signalement supprimé entre-temps (auteur supprimé), inconnu ou d'identifiant mal formé. */
  FEEDBACK_NOT_FOUND: 'FEEDBACK_NOT_FOUND',
  /** Utilisateur non rattaché à l'événement visé (`event_users`). */
  USER_NOT_INVITED: 'USER_NOT_INVITED',
  TEMPLATE_NOT_FOUND: 'TEMPLATE_NOT_FOUND',
  /** Le modèle global « invitation » manque en base. */
  INVITATION_TEMPLATE_NOT_FOUND: 'INVITATION_TEMPLATE_NOT_FOUND',

  // --- Refus d'accès --------------------------------------------------------
  /**
   * Refus d'accès sur une route métier, énoncé par le contrôleur pour un
   * utilisateur. À ne pas confondre avec `SESSION_INVALID` ci-dessous.
   */
  UNAUTHORIZED: 'UNAUTHORIZED',
  /**
   * La session ne tient plus : en-tête absent, jeton expiré ou illisible.
   * (Utilisateur supprimé, version de jeton périmée : voir `SESSION_REVOKED`.) C'est le verdict du **middleware** d'authentification,
   * pas d'un contrôleur — ses messages (« Token expiré », « Token invalide »)
   * sont écrits pour un journal, jamais pour un écran.
   *
   * **Jamais en liste blanche, et c'est tout l'intérêt du code :** l'appelant
   * affiche sa propre phrase (« La modification du créneau a échoué. Vos
   * modifications sont toujours à l'écran, réessayez. »), qui dit à
   * l'utilisateur ce qu'il advient de son travail — ce qu'un « Token expiré »
   * ne dit pas. L'information « votre session a expiré », elle, est déjà portée
   * par la redirection vers `/login?reason=session_expired`.
   */
  SESSION_INVALID: 'SESSION_INVALID',
  /**
   * La session a été fermée côté serveur alors que le jeton est encore
   * valable : « Déconnecter partout », changement de rôle (version de jeton
   * incrémentée) ou compte supprimé. Comme `SESSION_INVALID`, jamais en liste
   * blanche : il ne sert qu'à choisir le motif de la page de connexion
   * (`/login?reason=session_revoked`, « Votre session a été fermée »), distinct
   * d'une expiration.
   */
  SESSION_REVOKED: 'SESSION_REVOKED',
  /** Session valide, mais la route exige le rôle admin. */
  ADMIN_ONLY: 'ADMIN_ONLY',
  /** Membre authentifié qui n'est pas invité sur cet événement. */
  EVENT_ACCESS_DENIED: 'EVENT_ACCESS_DENIED',
  TOKEN_EXPIRED: 'TOKEN_EXPIRED',
  /** Lien magique émis pour plus tard (`nbf` non atteint). */
  TOKEN_NOT_ACTIVE: 'TOKEN_NOT_ACTIVE',
  INVALID_TOKEN: 'INVALID_TOKEN',
  /** Lien magique déjà consommé : un lien n'ouvre qu'une seule session. */
  TOKEN_ALREADY_USED: 'TOKEN_ALREADY_USED',
  /**
   * Connexion de secours refusée. Volontairement **indistinct** : mauvais code,
   * compte inconnu et compte verrouillé répondent le même 401 sans message,
   * pour ne pas offrir d'oracle d'énumération. Jamais en liste blanche — il n'y
   * a pas de message à montrer, et c'est le but.
   */
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',

  // --- Conflits d'administration -------------------------------------------
  EMAIL_ALREADY_EXISTS: 'EMAIL_ALREADY_EXISTS',
  /** Rétrogradation ou suppression du dernier administrateur. */
  LAST_ADMIN: 'LAST_ADMIN',
  SELF_DELETE_FORBIDDEN: 'SELF_DELETE_FORBIDDEN',
  EVENT_NAME_TAKEN: 'EVENT_NAME_TAKEN',
  /** Événement sans nom : la publication est refusée tant qu'il n'en a pas. */
  EVENT_NAME_REQUIRED: 'EVENT_NAME_REQUIRED',
  /** Nom de type d'heures déjà pris (casse et espaces de bord ignorés). */
  HOUR_TYPE_NAME_TAKEN: 'HOUR_TYPE_NAME_TAKEN',
  /** Code court de type d'heures déjà pris (casse et espaces de bord ignorés). */
  HOUR_TYPE_CODE_TAKEN: 'HOUR_TYPE_CODE_TAKEN',
  /** Suppression d'un type utilisé sans type de remplacement. */
  HOUR_TYPE_IN_USE: 'HOUR_TYPE_IN_USE',
  /** Suppression du type par défaut, même inutilisé, sans type de remplacement. */
  HOUR_TYPE_DEFAULT_NEEDS_REPLACEMENT: 'HOUR_TYPE_DEFAULT_NEEDS_REPLACEMENT',
  /** Suppression du dernier type d'heures : il en faut au moins un. */
  HOUR_TYPE_LAST: 'HOUR_TYPE_LAST',
  /** Nom de groupe de membres déjà pris (casse et espaces de bord ignorés). */
  MEMBER_GROUP_NAME_TAKEN: 'MEMBER_GROUP_NAME_TAKEN',
  /**
   * Réponse à un texte d'accord qui a changé depuis son affichage : rien n'est
   * enregistré, on n'accepte pas un texte qui n'a pas été lu.
   */
  SHARING_VERSION_OUTDATED: 'SHARING_VERSION_OUTDATED',
  /** Première réponse envoyée depuis l'écran d'accord alors qu'un autre administrateur vient de répondre. */
  SHARING_ALREADY_ANSWERED: 'SHARING_ALREADY_ANSWERED',
  /**
   * Nouvel essai de transmission d'un retour refusé : transmission inactive,
   * retour resté dans l'organisation (question, sans accord) ou déjà transmis.
   */
  FEEDBACK_FORWARD_NOT_ALLOWED: 'FEEDBACK_FORWARD_NOT_ALLOWED',

  // --- Requête refusée à cause de ce qu'elle contient -----------------------
  /** Corps de mise à jour sans aucun champ modifiable. */
  NO_FIELDS_TO_UPDATE: 'NO_FIELDS_TO_UPDATE',
  NO_FILE_RECEIVED: 'NO_FILE_RECEIVED',
  EMPTY_FILE: 'EMPTY_FILE',
  FILE_TOO_LARGE: 'FILE_TOO_LARGE',
  /** Téléversement rejeté par multer avant tout traitement. */
  UPLOAD_INVALID_FILE: 'UPLOAD_INVALID_FILE',
  /** Image au format non géré, trop grande, illisible ou corrompue. */
  UNSUPPORTED_IMAGE: 'UNSUPPORTED_IMAGE',
  /** CSV illisible, mal encodé, ou en-tête « email » manquant. */
  CSV_FORMAT_ERROR: 'CSV_FORMAT_ERROR',
  /**
   * Corps d'e-mail refusé à l'écriture : il porte une construction que le
   * sanitiseur de sortie ne peut pas neutraliser (commentaire HTML transportant
   * du balisage, dont les commentaires conditionnels Outlook) ou un vecteur
   * exécutable (balise interdite, attribut de gestionnaire, URI `javascript:`).
   * Message montrable : il nomme la construction à retirer, sans citer de champ
   * technique ni recopier la charge refusée.
   */
  EMAIL_BODY_UNSAFE_CONTENT: 'EMAIL_BODY_UNSAFE_CONTENT',
  /** Paramètre `email` absent de la requête de validation d'adresse. */
  MISSING_EMAIL: 'MISSING_EMAIL',
  /**
   * Fuseau horaire hors de la liste admise par le serveur (identifiant IANA
   * exact, sensible à la casse). Message : « Ce fuseau horaire n'est pas
   * proposé par TimePick. Choisissez-en un dans la liste. »
   */
  TIMEZONE_NOT_ALLOWED: 'TIMEZONE_NOT_ALLOWED',
  /** Heure déclarée dont la fin n'est pas encore passée : on déclare des heures faites. */
  HOUR_ENTRY_NOT_ENDED: 'HOUR_ENTRY_NOT_ENDED',
  /** Heure déclarée commençant plus de 10 ans dans le passé (faute de frappe probable). */
  HOUR_ENTRY_TOO_OLD: 'HOUR_ENTRY_TOO_OLD',
  /**
   * Événement rattaché à une heure déclarée qui n'est pas publié, ou où le
   * membre n'est pas invité (inconnu compris).
   */
  EVENT_NOT_ATTACHABLE: 'EVENT_NOT_ATTACHABLE',

  // --- Débit ----------------------------------------------------------------
  /** Message dynamique (« patienter N secondes »), non reproductible côté client. */
  RATE_LIMITED: 'RATE_LIMITED',
  /**
   * Quota quotidien de signalements atteint (24 h glissantes, compté en base).
   * Le message dit que le texte reste à l'écran et quand réessayer.
   */
  FEEDBACK_QUOTA_EXCEEDED: 'FEEDBACK_QUOTA_EXCEEDED',
  /** Trop de retours transmis récemment, selon l'équipe TimePick ; les envois reprendront seuls. */
  FEEDBACK_FORWARD_RATE_LIMITED: 'FEEDBACK_FORWARD_RATE_LIMITED',

  // --- Envoi d'e-mail -------------------------------------------------------
  SMTP_NOT_CONFIGURED: 'SMTP_NOT_CONFIGURED',
  /** Hôte SMTP refusé parce qu'il pointe une adresse interne. */
  SMTP_HOST_BLOCKED: 'SMTP_HOST_BLOCKED',
  EMAIL_SERVICE_UNAVAILABLE: 'EMAIL_SERVICE_UNAVAILABLE',
  /** Échec d'envoi du lien de connexion pendant la configuration initiale. */
  EMAIL_SEND_FAILED: 'EMAIL_SEND_FAILED',
  /** Échec d'un envoi de test depuis l'éditeur de modèles. */
  SEND_FAILED: 'SEND_FAILED',
  /** Renvoi d'invitation impossible pour cette invitation-là. */
  RESEND_NOT_AVAILABLE: 'RESEND_NOT_AVAILABLE',

  // --- Configuration initiale ----------------------------------------------
  SETUP_IN_PROGRESS: 'SETUP_IN_PROGRESS',
  SETUP_ALREADY_DONE: 'SETUP_ALREADY_DONE',

  // --- Clé de chiffrement ---------------------------------------------------
  /** Clé fournie par l'environnement : ni révélable ni régénérable depuis l'app. */
  KEY_ENV_MANAGED: 'KEY_ENV_MANAGED',

  // --- Techniques : ces deux-là ne doivent JAMAIS entrer en liste blanche ----
  /**
   * Relaie le premier message Zod tel quel : phrases correctes et jargon de
   * schéma se mélangent sous le même code, qui cesse donc d'être un discriminant.
   */
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  /** Repli générique : n'apprend rien de plus que la phrase de l'appelant. */
  INTERNAL_ERROR: 'INTERNAL_ERROR',
} as const

/** Union de tous les codes d'erreur émis par l'API. */
export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES]
