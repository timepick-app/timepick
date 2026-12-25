# Boîte aux lettres des retours

Service du mainteneur de TimePick. Il reçoit les problèmes et les idées que les
installations acceptent de transmettre, les garde le temps de les traiter et les
montre sur une page protégée ; il relaie aussi leurs erreurs techniques vers GlitchTip.
**Une instance TimePick n'a pas besoin de le déployer.**

Seule la table `messages` contient du texte écrit par des membres. **Ses lignes, et
elles seules, doivent être exclues des sauvegardes** (`pg_dump --exclude-table-data=messages`) :
un message effacé y survivrait. Après une restauration, les retours non lus
sont donc perdus, et leurs numéros gardés. Le reste : installations, numéro de chaque retour
(renvoi sans doublon, plafonds, effacement) et nombre d'erreurs par heure.

## Échanges

| Requête | Réponse |
|---|---|
| `POST /v1/installations` | `201 { data: { label, token } }` |
| `PUT /v1/feedback/:feedbackId` | `200 { data: { issueNumber } }`, identique si le dépôt est rejoué ; `issueNumber` est le numéro du retour dans cette boîte |
| `DELETE /v1/feedback/:feedbackId` | `204`, y compris si le retour est inconnu ou déjà effacé |
| `POST /v1/errors` | `202` une fois l'erreur remise à GlitchTip ; jamais rejouée |
| `GET /health` | `200` si la base répond |
| `GET /status` | `503` si une alerte par e-mail attend depuis plus d'une heure |
| `GET /confidentialite` | page d'information publique sur les données reçues |

`PUT`, `DELETE` et `POST /v1/errors` exigent `Authorization: Bearer <token>`. Le
format d'un retour est figé (`src/payload.ts`) : un nouveau champ passe par une
nouvelle version. D'une erreur, seuls les champs de `src/errorReports.ts` sont
transmis, les autres sont écartés ; l'étiquette de l'installation est posée ici.
Plafonds des retours : 30 par heure et 300 non traités par installation, 200 par
heure et 3 000 non traités au total. Plafonds des erreurs, comptées à part : 60 par
heure et 200 sur 24 heures par installation, 1 000 sur 24 heures au total. Une installation abandonne une erreur refusée.

Refus : `{ error: { code, message } }`.

| Statut | Code | L'installation |
|---|---|---|
| 400, 413, 404 | `INVALID_PAYLOAD`, `PAYLOAD_TOO_LARGE`, `UNSUPPORTED_VERSION`, `NOT_FOUND` | abandonne |
| 401, 403 | `UNKNOWN_TOKEN`, `INSTALLATION_BLOCKED` | arrête les envois |
| 403 | `REGISTRATION_CLOSED` | réessaie une fois par jour |
| 409, 429 | `IN_PROGRESS`, `RATE_LIMITED` (avec `Retry-After`) | réessaie, sans consommer d'essai |
| 410 | `ERASED` | abandonne |
| 503, 500 | `UPSTREAM_UNAVAILABLE`, `INTERNAL_ERROR` | réessaie avec un délai croissant |

`IN_PROGRESS` n'est plus émis ; il reste dans le format, que les installations connaissent.

## Lecture

La page d'accueil du service liste les retours à traiter, derrière un mot de passe
unique (session de 12 heures, dix essais par quart d'heure et par adresse). « Traité »
efface le message après confirmation ; l'installation en garde le numéro. Sans action,
le message est effacé 12 mois après sa réception.

À l'arrivée d'un retour, un e-mail donne son type et son installation, jamais son
contenu : au plus un par quart d'heure. S'il ne part pas, le retour reste lisible,
l'envoi est retenté un quart d'heure plus tard et `/status` finit par le signaler.
L'étiquette d'une installation sort donc du serveur : elle ne nomme jamais une personne.

## Gestion

Dans le conteneur :

```bash
node dist/cli.js list
node dist/cli.js rename <étiquette> <nom>
node dist/cli.js block <étiquette>
node dist/cli.js unblock <étiquette>
node dist/cli.js errors-project <étiquette> <adresse|default>
node dist/cli.js registrations open|close
node dist/cli.js password
```

`password` affiche un nouveau mot de passe et son hachage, à poser dans
`ADMIN_PASSWORD_HASH` ; elle ne lit aucun réglage. Changer le mot de passe ferme
les sessions ouvertes.

## Développement

Variables : `.env.example`. Depuis la racine du dépôt :

```bash
npm run build:mailbox
node --env-file=mailbox/.env mailbox/dist/index.js
npm run test:mailbox
docker build -f mailbox/Dockerfile .
```

Les tests recréent la base `timepick_mailbox_test` sur le PostgreSQL local ;
`MAILBOX_TEST_DATABASE_URL` change les identifiants, pas le nom de la base.
