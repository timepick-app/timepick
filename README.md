# TimePick — Système de réservation

Plateforme web moderne permettant d'organiser la couverture participative d'événements associatifs : les membres visualisent les créneaux disponibles, réservent leur participation et gèrent leurs réservations depuis une interface mobile-first.

[![CI](https://github.com/timepick-app/timepick/actions/workflows/ci.yml/badge.svg)](https://github.com/timepick-app/timepick/actions/workflows/ci.yml) [![License: FSL-1.1-MIT](https://img.shields.io/badge/License-FSL--1.1--MIT-blue.svg)](LICENSE) [![Site officiel : timepick.app](https://img.shields.io/badge/Site_officiel-timepick.app-3f7963.svg)](https://timepick.app)


---

## 🎯 Aperçu

TimePick aide les associations à organiser la participation à leurs événements. Un admin crée des événements multi-créneaux, y génère des créneaux avec capacité configurable, invite des membres par e-mail via un magic link (sans mot de passe), et suit le taux de remplissage depuis un dashboard analytique. Les membres réservent ou annulent leurs créneaux depuis un calendrier interactif.

Points forts : gestion **multi-événements** avec workflow brouillon → publié, authentification **sans mot de passe**, interface **mobile-first**.

---

## ✨ Fonctionnalités clés

### Essentielles

- **Multi-événements** — création d'événements avec workflow brouillon (`is_published=false`) → publié, date d'ouverture des inscriptions (`opens_at`), duplication en un clic, description en **texte riche** (TipTap : gras, italique, liens).
- **Authentification sans mot de passe** — connexion par magic link envoyé par e-mail ; durées de validité et de session configurables par rôle (`admin` / `user`).
- **Réservation de créneaux** — capacité configurable par créneau, réservation atomique anti-surbooking (verrou PostgreSQL `SELECT … FOR UPDATE` + contrainte d'unicité), annulation libre.
- **Espace membre** — calendrier des créneaux d'un événement, **filtres par heure du jour, disponibilité et « mes réservations »**, réservation/annulation en temps quasi réel (polling), agenda personnel `/me` (prochains créneaux, heures réalisées, créneaux disponibles).
- **Heures et présences** — heures réalisées par membre, calculées depuis les créneaux terminés et complétées par des **heures déclarées** hors créneau, soumises à l'**accord d'un administrateur** (réglage désactivable, refus motivé) ; comptage par exercice (année scolaire, trimestre…) et par type d'heures, marquage des absences, export CSV.
- **Invitations par événement** — envoi groupé de magic links, suivi de statut par invité (envoyée / cliquée / échec), relance unitaire et relance ciblée des invitations sans réponse depuis plus de 3 jours.
- **Éditeur d'e-mails visuel** — éditeur GrapesJS/MJML pour **13 modèles d'e-mail** (invitation + 12 e-mails système), personnalisation en cascade sur 3 niveaux (marque → modèle → événement), identité visuelle (logo, couleurs, police), upload d'images, modèle d'invitation surchargeable par événement.
- **Dashboard analytique** — indicateurs clés (KPI), graphique temporel des réservations (granularités et vues cumulée/incrémentale), entonnoir d'invitation, zone « à traiter », guide d'amorçage.
- **Gestion des utilisateurs** — CRUD complet (`first_name`, `last_name`, e-mail…), **groupes de membres** (classement, filtre, invitation d'un groupe entier), recherche/filtre/pagination, import CSV avec **mode dry-run** (validation sans écriture) et export ré-importable, **protection du dernier admin** (suppression et rétrogradation bloquées).
- **Codes de secours** — connexion de secours pour l'admin sans accès e-mail : codes affichés à l'écran une seule fois, jamais envoyés par e-mail.
- **Configuration initiale guidée** — assistant de première utilisation (setup wizard) pour configurer le serveur d'e-mail puis créer le premier admin.
- **Design mobile-first** — interface responsive construite avec Tailwind CSS.

### Compléments

- Configuration du serveur d'e-mail depuis l'interface (Paramètres → Serveur d'e-mail) : SMTP ou fournisseur HTTP (Brevo, Mailjet, Scaleway, Sweego, Resend).
- Notifications automatiques par e-mail aux moments clés (réservation, annulation de créneau, désinscription, absence, heure déclarée refusée, changement de rôle, création de compte) ; l'annulation d'un créneau déjà réservé est un **soft-delete** qui préserve l'historique et notifie les réservants ; la suppression d'un événement prévient aussi les inscrits à un créneau à venir.
- Retours des utilisateurs : fenêtre « Envoyer un retour » (problème, idée ou question) et page **Retours** côté administration pour les lire et les traiter.
- Intervalles de polling, durées de magic link et de session entièrement configurables.
- Avertissement d'expiration de session côté client.
- Limitation de débit (rate limiting) sur les endpoints sensibles.

---

## 🛠️ Stack technique

| Couche | Technologie |
|---|---|
| Frontend | React 19 · TypeScript 5.9 · Vite 7 |
| Routing & état serveur | React Router 7 · TanStack Query 5 |
| UI | Tailwind CSS 3.4 · Radix UI (shadcn/ui) · Lucide |
| Calendrier | FullCalendar 6 |
| Graphiques | Recharts 3 |
| Éditeur d'e-mails | GrapesJS + grapesjs-mjml |
| Éditeur de texte riche | TipTap 3 |
| Backend | Express 5 · TypeScript 5.9 (Node.js 22) |
| Base de données | PostgreSQL 16+ (17 en production) |
| E-mails | Nodemailer 9 · MJML 5 (intercepteur SMTP local en dev) |
| Validation | Zod 4 |
| Images | Sharp (logo et images d'e-mail) |
| Tests | Vitest · Jest · Playwright |
| Qualité | Knip · ESLint · Husky + lint-staged |
| Monorepo | npm workspaces (`client` / `server` / `shared` / `mailbox`) |

---

## 📁 Structure du projet

```text
timepick/
├── client/                 # Frontend React (Vite)
│   └── src/
│       ├── components/      # Composants (admin/, public/, ui/ shadcn, email-editor/…)
│       ├── pages/           # Pages routées (admin/, member/…)
│       ├── hooks/           # Hooks React
│       ├── services/        # Client API (axios)
│       ├── lib/             # Utilitaires (peaks.ts, dashboard.ts…)
│       ├── providers/       # Providers (auth, query…)
│       └── types/
├── server/                 # Backend Express
│   ├── src/
│   │   ├── controllers/    # Handlers de requêtes
│   │   ├── routes/         # Routes API
│   │   ├── services/       # Logique métier
│   │   ├── middleware/     # Auth, rate limiting…
│   │   ├── validators/     # Schémas Zod
│   │   ├── db/             # Accès DB, advisory locks
│   │   ├── migrations/     # Migrations SQL (001→072)
│   │   ├── config/         # Constantes (identité email…)
│   │   ├── migrate.ts      # Runner de migrations
│   │   └── index.ts
│   └── scripts/            # Scripts (create-admin, seed…)
├── shared/                 # Types & constantes partagés (@timepick/shared)
├── mailbox/                # Service du mainteneur recevant les retours et relayant les erreurs (inutile à une instance)
├── tests/e2e/              # Tests Playwright
├── scripts/                # Scripts racine (changelog, design system…)
├── Dockerfile              # Build multi-stage (production)
└── package.json            # npm workspaces (client / server / shared / mailbox)
```

---

## 🚀 Démarrage rapide

### Prérequis

- **Node.js** ≥ 20.19 ou ≥ 22.12 (22.x LTS recommandé, version de production)
- **PostgreSQL** 16+
- **Un intercepteur SMTP local** *(optionnel)* — Mailpit par exemple, pour consulter les e-mails en développement

### 1. Cloner & installer

```bash
git clone https://github.com/timepick-app/timepick.git
cd timepick
npm install
```

> `npm install` à la racine installe les dépendances des quatre workspaces (`client`, `server`, `shared`, `mailbox`) en une seule commande. Ne pas faire d'installation séparée par dossier.

### 2. Base de données

Copier le fichier d'exemple et le renseigner :

```bash
cp server/.env.example server/.env
# Éditer server/.env : DATABASE_URL (obligatoire) ; JWT_SECRET, ENCRYPTION_KEY (optionnels — voir ci-dessous)…
```

> ℹ️ `JWT_SECRET` et `ENCRYPTION_KEY` sont **optionnels** : absents, ils sont générés automatiquement au premier démarrage du serveur et stockés dans `server/data/` ; **recommandés en variables d'environnement en production** (une variable d'environnement valide a toujours priorité sur le fichier généré). Si `JWT_SECRET` est fourni, il est validé au démarrage — minimum 32 caractères, aucun motif de dictionnaire (`changeme`, `secret`, `password`…) — le serveur refuse sinon de démarrer (fail-fast). Pour les gérer soi-même dès le départ (optionnel) :

```bash
openssl rand -base64 48   # → JWT_SECRET (min. 32 caractères requis)
openssl rand -hex 32      # → ENCRYPTION_KEY (64 caractères hex exigés)
```

Initialiser la base et appliquer les migrations :

```bash
cd server
npm run init-db   # crée la base + l'extension uuid-ossp
npm run migrate   # applique les migrations SQL en attente
```

> ℹ️ La création de l'extension `uuid-ossp` peut nécessiter des droits élevés selon l'installation PostgreSQL. En cas d'erreur `permission denied to create extension`, accorder le privilège (`psql -c "ALTER USER <user> SUPERUSER"`) ou pré-installer l'extension.

### 3. Lancer en développement

Depuis la racine du projet :

```bash
npm run dev
```

Démarre **3 processus** en parallèle :

| Processus | URL |
|---|---|
| SHARED (build watch) | — |
| CLIENT (Vite) | http://localhost:5173 |
| SERVER (Express) | http://localhost:3000 |

Pour démarrer un processus individuellement : `npm run dev:client` ou `npm run dev:server` (sur un clone neuf, compiler d'abord le package partagé une fois avec `npm run build:shared` — `npm run dev` le fait automatiquement).

### 4. (Optionnel) Un intercepteur SMTP local

En développement, quand aucun SMTP n'est configuré, TimePick envoie les e-mails sur `127.0.0.1:1025`. Tout intercepteur SMTP écoutant sur ce port convient (Mailpit, MailCatcher, MailDev…) ; les exemples ci-dessous utilisent **Mailpit**, l'outil exercé sur l'instance de référence.

**Via Homebrew :**

```bash
brew install mailpit
brew services start mailpit
```

**Via Docker :**

```bash
docker run -p 1025:1025 -p 8025:8025 axllent/mailpit
```

Interface web : http://localhost:8025

**Via le compose de dev (fourni, opt-in) :**

```bash
npm run mail       # démarre Mailpit et attend son healthcheck (--wait)
npm run mail:stop  # arrête le conteneur
```

Interface web identique : http://localhost:8025. Le service est **opt-in** (profil `mail` de `compose.dev.yaml`) : il ne démarre jamais avec `npm run dev`. Si les ports 1025/8025 sont déjà pris par un binding IPv4 (typiquement `docker run -p 1025:1025 …`), `npm run mail` échoue avec `port is already allocated` — c'est attendu : gardez alors votre intercepteur existant sans activer le profil. (Sur macOS, un Mailpit lancé via Homebrew écoute en IPv6 et peut coexister sans erreur avec le service compose, lié en IPv4 loopback.)

---

## ⚙️ Configuration initiale (première utilisation)

Au premier démarrage, aucun compte admin n'existe. L'application détecte automatiquement cet état et guide la configuration.

### Flux de l'assistant de configuration

1. **Détection automatique** — l'app appelle `GET /api/setup/status` ; si aucun admin n'existe, elle redirige vers `/setup`.

2. **Assistant multi-étapes** :
   - **(a)** Identité et fuseau horaire de l'**organisation**
   - **(b)** Configuration du **serveur d'e-mail (SMTP)**
   - **(c)** Saisie du **prénom, nom et e-mail** du premier admin
   - **(d)** Confirmation

3. **Lien d'amorçage** — `POST /api/setup/create-admin` envoie un e-mail contenant un **lien bootstrap** (JWT, valable **24 h**) qui transporte les noms saisis. ⚠️ Le compte admin n'est **pas** créé à cette étape.

4. **Création atomique** — au clic sur le lien, l'admin est créé de façon atomique (transaction PostgreSQL + advisory lock empêchant toute création simultanée d'un second admin).

5. **Vos choix** — dernière étape : l'admin accepte ou refuse de transmettre les retours et les erreurs techniques à l'équipe TimePick, puis accède au dashboard. Rien n'est transmis sans son accord.

### Sécurité

- Une fois un admin existant, `/setup` renvoie **404** (pas de divulgation d'état).
- Le lien bootstrap expire après **24 h**.
- Après la première connexion, l'admin est invité à générer ses **codes de secours** (Paramètres → Authentification).

### Alternative CLI

Pour créer un admin sans passer par l'interface (le script se connecte directement à la base — inutile de démarrer le serveur) :

```bash
cd server
npm run create-admin
```

Le script est **interactif** : il demande l'e-mail, puis — seulement s'il faut créer le compte — le prénom (requis) et le nom (facultatif). Un utilisateur déjà en base est simplement promu, son identité est préservée. L'e-mail peut être passé en argument (`npm run create-admin -- admin@exemple.com`) : il pré-remplit alors la première question.

Pour les détails, voir [`https://docs.timepick.app/installation/installation-locale.html`](https://docs.timepick.app/installation/installation-locale.html).

---

## 📚 Documentation de l'API

**URL de base :** `http://localhost:3000/api`

**Authentification :** la plupart des endpoints requièrent l'en-tête `Authorization: Bearer <token>` (token JWT de session). Deux rôles : `admin` et `user`.

### Authentification (`/api/auth`)

| Méthode + chemin | Rôle | Description |
|---|---|---|
| `POST /auth/login` | public | Demande un magic link par e-mail (réponse générique volontaire : anti-énumération) |
| `POST /auth/verify` | public | Vérifie le magic link et ouvre une session |
| `POST /auth/refresh` | `user` / `admin` | Prolonge la session active |
| `POST /auth/logout` | `user` / `admin` | Révoque toutes les sessions actives de l'utilisateur (invalide tous les JWT émis) |
| `POST /auth/emergency-login` | public | Connexion de secours par code (rate-limité) |
| `POST /auth/resend-invitation` | public | Renvoie une invitation |

### Configuration initiale (`/api/setup`)

Accessible tant qu'aucun admin n'existe. Renvoie 404 ensuite.

| Méthode + chemin | Rôle | Description |
|---|---|---|
| `GET /setup/status` | public | Retourne `{ needsSetup }` |
| `POST /setup/create-admin` | public | Envoie le lien bootstrap du premier admin |

### Espace public / membre

| Méthode + chemin | Rôle | Description |
|---|---|---|
| `GET /public/events/:uuid/slots` | public | Créneaux d'un événement |
| `POST /public/reservations` | `user` | Réserver un créneau (`{ slotId }`) |
| `DELETE /public/reservations/by-slot/:slotId` | `user` | Annuler une réservation |
| `GET /me/events` | `user` | Événements de l'utilisateur connecté |
| `GET /me/slots` | `user` | Créneaux à venir réservés (actifs ou annulés) |
| `GET /me/hours?exerciseId=` | `user` | Heures réalisées et absences sur un exercice (référence par défaut, depuis le début sans référence) |
| `POST /me/hour-entries` · `PUT/DELETE /me/hour-entries/:id` | `user` | Déclarer, modifier ou supprimer une heure hors créneau |
| `GET /me/hour-types` | `user` | Types d'heures |
| `GET /me/exercises` | `user` | Exercices (sélecteur des heures réalisées) |
| `GET /me/available-slots` | `user` | Créneaux disponibles |
| `GET /me/profile` | `user` | Consulter son profil |
| `PATCH /me/profile` | `user` | Modifier son profil |
| `POST /me/feedback` | `user` | Envoyer un retour (problème, idée ou question) |

### Administration (`/api/admin`, rôle `admin`)

| Méthode + chemin | Description |
|---|---|
| `GET /admin/stats` · `GET /admin/analytics/…` | Dashboard KPI et analytics (bookings-raw, engagement, event-activity) |
| `GET/POST /admin/users` · `GET/PUT/DELETE /admin/users/:id` | CRUD utilisateurs |
| `POST /admin/users/bulk-delete` · `POST /admin/users/import` · `GET /admin/users/export` | Opérations groupées (import/export CSV, suppression en masse) |
| `GET/POST /admin/member-groups` · `PUT/DELETE /admin/member-groups/:id` | Groupes de membres (ajout en lot par `POST /:id/members`, retrait par `POST /:id/members/remove`, visibilité côté membre par `PUT /visibility`) |
| `GET/POST /admin/events` · `PUT/DELETE /admin/events/:id` | CRUD événements (publish/unpublish, duplication, date d'ouverture) |
| `GET/POST /admin/events/:id/slots` | Gestion des créneaux d'un événement |
| `GET /admin/events/:id/users` · `POST /admin/events/:id/invitations/send` | Membres et invitations (envoi, relance, relance sans réponse, suivi statut) |
| `GET/PATCH /admin/events/:id/email-template` | Modèle d'e-mail par événement |
| `GET /admin/events/:id/export/reservations` | Export CSV des réservations |
| `GET/PUT /admin/settings/smtp` · `GET/PATCH /admin/settings/email-brand` · `GET/PATCH /admin/settings/email-templates/:templateKey` | Paramètres SMTP, identité visuelle, modèles d'e-mail |
| `GET/POST /admin/exercises` · `GET/POST /admin/hour-types` | Exercices et types d'heures (modification et suppression par `/:id`) |
| `GET /admin/hours` · `GET /admin/hours/export` | Tableau des heures par exercice et export CSV |
| `GET /admin/users/:id/hours` · `POST /admin/users/:id/hour-entries` · `PUT/DELETE /admin/hour-entries/:id` | Heures d'un membre et heures déclarées pour lui |
| `GET /admin/hour-entries` · `GET /admin/hour-entries/:id` · `GET /admin/hour-entries/pending/count` | Heures déclarées de tous les membres (statut, recherche, tri, pages) et nombre en attente |
| `POST /admin/hour-entries/validation` · `POST /admin/hour-entries/:id/rejection` | Valider une ou plusieurs heures déclarées, en refuser une avec un motif |
| `GET/PUT /admin/hours/validation` | Réglage « exiger l'accord d'un administrateur » |
| `PUT /admin/bookings/:id/attendance` | Marquer un inscrit absent ou rétablir sa présence |
| `POST /admin/slots/:id/bookings` · `DELETE /admin/bookings/:id?notify=` | Inscrire un membre sur un créneau à sa place, ou l'en retirer |
| `GET /admin/feedback` · `GET/PATCH /admin/feedback/:id` | Retours des utilisateurs et statut de traitement |
| `GET/PUT /admin/config/…` | Configuration (polling, TTL magic link / session) |
| `PUT/DELETE /admin/shell-parts/:ownerKind/:ownerId/:partKind` | Parties d'enveloppe e-mail MJML (cascade marque/modèle/événement) |
| `GET/POST /admin/recovery-codes/…` | Codes de secours |
| `GET /admin/cancellation-notifications` · `POST /admin/cancellation-notifications/resend` | Notifications d'annulation de créneaux |
| `POST /admin/uploads/email-image` | Upload d'image pour les e-mails (admin, max 5 Mo) — retourne une URL absolue |

> Extrait représentatif — pour la liste exhaustive, consulter les fichiers dans `server/src/routes/`.

### Exemple de réponse — enveloppe `data`

Toutes les réponses de succès utilisent l'enveloppe `{ "data": … }`. Exemple après `POST /auth/verify` :

```json
{
  "data": {
    "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9…",
    "sessionTTL": 7200,
    "user": {
      "id": "3fa85f64-5717-4562-b3fc-2c963f66afa6",
      "email": "alice@example.com",
      "firstName": "Alice",
      "lastName": "Dupont",
      "role": "user"
    }
  }
}
```

> Les réponses de succès sont converties en `camelCase` par un middleware global. Le rôle (`admin` ou `user`) est relu en base à chaque requête authentifiée ; un `user` ne réserve que dans les événements publiés auxquels il est invité.

---

## 🗄️ Base de données & migrations

### Système de migrations

Les migrations SQL sont numérotées de `001` à `072` et stockées dans `server/src/migrations/`. Le runner `server/src/migrate.ts`, invoqué via `npm run migrate`, les applique dans l'ordre séquentiel. Le suivi est assuré par la table `schema_migrations` (une ligne par migration appliquée). Un advisory lock PostgreSQL est posé au démarrage pour empêcher toute exécution concurrente.

```bash
cd server
npm run migrate   # applique les migrations non encore exécutées
```

### Tables principales

| Table | Rôle |
|---|---|
| `users` | Comptes utilisateurs (`email`, `first_name`, `last_name`, `phone`, `role`, `profession`, `informations`, token magic link) |
| `events` | Événements (`name`, `description`, `is_published`, `opens_at`, date de fin, `hour_type_id`, `invitation_mjml`) |
| `event_users` | Rattachement `user` ↔ événement (accès membre) |
| `slots` | Créneaux (`event_id`, `start_time`, `end_time`, `capacity`, `hour_type_id` facultatif, `cancelled_at` — soft delete) |
| `bookings` | Réservations (`slot_id`, `user_id` — unicité par couple ; `cancellation_notified_at`) |
| `invitations` | Suivi des invitations (statut `sent`/`clicked`/`failed`, `send_count`, unicité `event_id`+`user_id`) |
| `app_config` | Configuration applicative (intervalle de polling, TTL magic link/session, métadonnées organisation) |
| `email_templates` | Modèles d'e-mail (14 types, dont 13 éditables dans l'application) |
| `shell_parts` | Parties MJML d'enveloppe e-mail (cascade marque → modèle → événement) |
| `email_brand_settings` | Identité visuelle des e-mails (logo, couleurs, police) |
| `organization_icon` | Icône de l'organisation (onglet, raccourci de téléphone) ; vide = icône TimePick |
| `admin_recovery_codes` | Codes de secours hachés bcrypt |
| `recovery_audit_log` | Journal d'audit des utilisations de codes de secours |
| `magic_link_tokens` | Liens de connexion émis, chacun à usage unique |
| `exercises` | Exercices : périodes de comptage des heures (dates de début et de fin, au plus un exercice de référence) |
| `hour_types` | Types d'heures (`code` court, `color` ; au moins un, exactement un par défaut) |
| `hour_entries` | Heures déclarées hors créneau (membre, type, événement facultatif, début et fin, commentaire, trace d'auteur, statut de validation) |
| `feedback` | Signalements envoyés depuis l'application (type, message, contexte technique joint, statut de traitement) |
| `sharing_consents` | Réponses des administrateurs à l'écran « Aider à améliorer TimePick » |
| `mailbox_registrations` | Inscriptions auprès du service de l'équipe TimePick qui reçoit les retours et les erreurs |
| `feedback_erasures` | Copies de signalements à faire effacer |
| `member_groups` · `member_group_users` | Groupes de membres et leurs rattachements |
| `schema_migrations` | Suivi des migrations appliquées |

Pour le détail des migrations (DDL, ordre, historique), voir [`https://docs.timepick.app/reference/modele-de-donnees.html`](https://docs.timepick.app/reference/modele-de-donnees.html).

---

## 🔒 Variables d'environnement

### Serveur (`server/.env` — copier depuis `server/.env.example`)

| Variable | Description | Requis | Défaut |
|---|---|---|---|
| `DATABASE_URL` | Chaîne de connexion PostgreSQL | **Oui** | — |
| `JWT_SECRET` | Secret de signature JWT — si fourni, validé au démarrage (voir note ci-dessous) | Non \* | *(auto-généré)* |
| `ENCRYPTION_KEY` | Clé de chiffrement AES (32 octets = 64 caractères hex) pour le mot de passe SMTP stocké en base | Non \* | *(auto-généré)* |
| `DATA_DIR` | Répertoire des secrets générés automatiquement | Non | `server/data` |
| `PORT` | Port d'écoute du serveur Express | Non | `3000` |
| `APP_URL` | URL de base du frontend — utilisée pour construire les magic links et les CTA dans les e-mails ⚠️ variable **serveur** | Non | `http://localhost:5173` |
| `EMAIL_FROM` | Adresse d'expéditeur — **effective en développement/test uniquement** ; ignorée en production (voir `SMTP_FROM_EMAIL`, provisionnement initial) | Non | `noreply@example.com` |
| `SMTP_HOST` | Hôte du serveur SMTP — **déclencheur du provisionnement initial** : sans elle, tout le bloc `SMTP_*` ci-dessous est ignoré | Non | — |
| `SMTP_PORT` | Port SMTP (provisionnement initial) | Non | — |
| `SMTP_SECURE` | TLS activé — `true`/`false` (provisionnement initial) | Non | — |
| `SMTP_USER` | Identifiant SMTP (provisionnement initial) | Non | — |
| `SMTP_PASSWORD` | Mot de passe SMTP (provisionnement initial) | Non | — |
| `SMTP_FROM_NAME` | Nom d'expéditeur affiché (provisionnement initial) | Non | nom de l'organisation |
| `SMTP_FROM_EMAIL` | Adresse d'expéditeur SMTP (provisionnement initial) | Non | — |
| `EMAIL_PROVIDER` | Fournisseur d'e-mail : `smtp`, `brevo`, `mailjet`, `scaleway`, `sweego` ou `resend` (provisionnement initial, ignoré si `SMTP_HOST` est définie) | Non | `smtp` |
| `EMAIL_API_CREDENTIALS` | Identifiants du fournisseur HTTP, en JSON (provisionnement initial) | Non | — |
| `EMAIL_API_KEY` | *Déprécié* — alias à un seul champ de `EMAIL_API_CREDENTIALS`, qui prime | Non | — |
| `STORAGE_DRIVER` | Stockage du logo de l'organisation et des images d'e-mail : `local` (disque) ou `s3` (stockage objet compatible S3) | Non | `local` |
| `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | Accès au stockage objet — le serveur refuse de démarrer si l'une manque avec `s3` | Si `s3` | — |
| `S3_REGION` | Région du bucket | Non | `auto` |
| `S3_PUBLIC_BASE_URL` | Base publique des URLs d'images — **obligatoire pour Cloudflare R2** | Non | `<S3_ENDPOINT>/<S3_BUCKET>` |
| `SENTRY_DSN` | Votre propre suivi d'erreurs (GlitchTip ou Sentry) ; définie, aucune erreur n'est transmise à l'équipe TimePick | Non | — |
| `SENTRY_DSN_CLIENT` | DSN pour les erreurs du navigateur ; exige `SENTRY_DSN` | Non | — |
| `APP_VERSION` | Version associée à chaque erreur | Non | *(version du `package.json` racine)* |
| `PUBLIC_BASE_URL` | URL publique de base pour les liens absolus des images d'e-mail (derrière un reverse proxy / CDN) | Non | *(déduit de la requête)* |
| `ALLOW_TEST_ROUTES` | Active les routes de test E2E (`/api/test/*`) — **hors production uniquement** | Non | `false` |

> \* `JWT_SECRET` et `ENCRYPTION_KEY` sont **optionnels** : absents au premier démarrage, ils sont générés automatiquement (32 octets aléatoires, 64 caractères hex) et stockés dans `server/data/` (`jwt.secret`, `encryption.key`, permissions `0600`). **Recommandé de les définir en variables d'environnement en production** — une variable d'environnement valide a toujours priorité sur le fichier généré (avertissement loggé si les deux existent). Si elle est fournie, `JWT_SECRET` doit faire au moins 32 caractères et ne pas correspondre à un motif de dictionnaire connu (`changeme`, `secret`, `password`…) ; sinon le serveur **refuse de démarrer** (fail-fast, message explicite) — même logique pour `ENCRYPTION_KEY` si elle est mal formée (pas exactement 64 caractères hex). `server/data/` doit alors être un **volume persistant** en production (comme `server/uploads`) : sans cela, les clés sont régénérées à chaque recréation du conteneur, ce qui invalide les sessions actives et rend le mot de passe SMTP stocké en base indéchiffrable. La variable `DATA_DIR` permet de changer ce répertoire (défaut : `server/data`).

> **Note SMTP — provisionnement initial :** les variables `SMTP_*` ne servent qu'au **démarrage initial**. Au premier lancement, `prepare-db` les copie en base de données ; ensuite, la configuration SMTP se gère **dans l'application** (Paramètres → Serveur d'e-mail) et le runtime lit directement la base. En développement, si aucun SMTP n'est configuré, le système bascule automatiquement sur **un intercepteur SMTP local** (`127.0.0.1:1025`, ex. Mailpit).

> ⚠️ **Sécurité — `ALLOW_TEST_ROUTES`** : cette variable expose des endpoints destructeurs utilisés uniquement par les tests E2E (réinitialisation de base, création de données fictives, etc.). Ne **jamais** la passer à `true` en production.

### Client (`client/.env` ou `client/.env.local`)

| Variable | Description | Requis | Défaut |
|---|---|---|---|
| `VITE_API_URL` | URL complète de l'API backend | Non | `http://localhost:3000/api` |
| `VITE_POLLING_INTERVAL` | Intervalle de rafraîchissement (ms) des créneaux publics via TanStack Query | Non | `30000` |

---

## 🧪 Tests

TimePick dispose de quatre suites de tests complémentaires. Pour la configuration détaillée, les variables requises et les stratégies de test, voir [`https://docs.timepick.app/exploitation/tests-et-qualite.html`](https://docs.timepick.app/exploitation/tests-et-qualite.html).

| Suite | Outil | Commande (racine) |
|---|---|---|
| **Frontend** | Vitest + React Testing Library | `npm run test:client` |
| **Backend** | Jest + Supertest (2 projets : `main`, `migrations`) | `npm run test:server` |
| **Boîte aux lettres** | Jest + Supertest (base `timepick_mailbox_test`) | `npm run test:mailbox` |
| **E2E** | Playwright (`tests/e2e/`) | `npm run test:e2e` |
| **Tout** | Client + serveur + boîte aux lettres | `npm test` |

**Notes :**

- Les tests du backend utilisent par défaut `postgresql://postgres:postgres@localhost:5432/timepick_test`, sans configuration. Pour d'autres identifiants, créer `server/.env.test` avec les seules clés à changer. L'utilisateur PostgreSQL doit posséder le privilège `CREATEDB` (`psql -c "ALTER USER <user> CREATEDB"`).
- Les tests E2E ne nécessitent PAS de démarrer le serveur manuellement : Playwright lance automatiquement client et serveur (`reuseExistingServer` en local). Positionner `ALLOW_TEST_ROUTES=true` dans `server/.env`, et installer les navigateurs à la première exécution : `npx playwright install chromium`.
- Variantes Playwright disponibles : `npm run test:e2e:ui` (interface graphique), `npm run test:e2e:report` (rapport HTML).

---

## 📦 Scripts

### Racine

| Script | Description |
|---|---|
| `dev` | Lance les 3 processus en parallèle : SHARED (build watch) + CLIENT (Vite) + SERVER (Express) |
| `dev:client` | Démarre uniquement le frontend Vite |
| `dev:server` | Démarre uniquement le serveur Express |
| `dev:shared` | Build watch du package partagé |
| `mail` | Démarre l'intercepteur SMTP local (Mailpit, Docker) |
| `mail:stop` | Arrête l'intercepteur SMTP local |
| `build` | Build de production (shared + client + server + mailbox) |
| `build:client` | Build Vite du frontend |
| `build:server` | Compilation TypeScript du serveur |
| `build:mailbox` | Compilation de la boîte aux lettres |
| `build:shared` | Compilation du package partagé |
| `sync:image-tag` | Aligne le tag d'image du kit Docker Compose sur la version de `package.json` |
| `test` | Lance les tests client, serveur et boîte aux lettres |
| `test:client` | Tests Vitest du frontend |
| `test:server` | Tests Jest du backend |
| `test:mailbox` | Tests Jest de la boîte aux lettres |
| `test:e2e` | Tests Playwright |
| `test:e2e:ui` | Tests Playwright en mode interface graphique |
| `test:e2e:report` | Affiche le rapport HTML des derniers tests Playwright |
| `verify:mjml-strict` | Vérifie la conformité MJML de tous les templates |
| `knip` | Détecte les exports, fichiers et dépendances inutilisés |
| `cleanup` | Tue les processus `vitest` résiduels (préserve les serveurs de dev en cours) |

> ⚠️ **Ce dépôt est une vitrine en lecture seule** ; le développement actif se fait dans un dépôt privé. Certains scripts mainteneur (`npm run changelog`, `npm run generate:ds`) écrivent vers un dossier de documentation interne absent de ce clone — ils n'ont pas vocation à tourner depuis ce dépôt public.


### Serveur (`cd server`)

| Script | Description |
|---|---|
| `dev` | Serveur Express en mode développement (hot-reload) |
| `build` | Compilation TypeScript |
| `start` | Démarre le serveur compilé (`node dist/index.js`) |
| `init-db` | Crée la base de données et l'extension `uuid-ossp` |
| `migrate` | Applique toutes les migrations SQL en attente |
| `prepare-db` | Bootstrap idempotent : migrations + provisionnement SMTP/config (utilisé au démarrage conteneur) |
| `create-admin` | Script interactif : crée un admin (prénom/nom demandés) ou promeut un utilisateur existant |
| `seed` | Peuple la base avec des données de développement |
| `seed:500-slots` | Génère 500 créneaux pour les tests de performance |
| `verify:mjml-strict` | Vérifie la conformité MJML des templates |
| `test` | Lance les 2 projets Jest (`main`, `migrations`) |
| `test:watch` | Tests en mode watch |
| `test:coverage` | Rapport de couverture de code |

### Client (`cd client`)

| Script | Description |
|---|---|
| `dev` | Serveur Vite de développement |
| `build` | Build de production Vite |
| `preview` | Prévisualisation locale du build de production |
| `lint` | ESLint sur le code source |
| `test` | Tests Vitest |
| `test:watch` | Tests en mode watch |
| `test:coverage` | Rapport de couverture Vitest |
| `test:e2e` | Tests Playwright (alias) |
| `test:e2e:ui` | Tests Playwright en mode interface graphique |

---

## 🚢 Déploiement

### Build de production

```bash
npm run build
```

Compile dans l'ordre : `shared` → `client` (sortie : `client/dist/`) → `server` (sortie : `server/dist/`) → `mailbox`.

### Docker

Un `Dockerfile` **multi-stage** est fourni à la racine :

1. **Stage build client** — compilation Vite du frontend.
2. **Stage build server** — compilation TypeScript du backend.
3. **Stage deps production** — installation des dépendances Node.js uniquement nécessaires au runtime.
4. **Stage runtime** — image `node:22-bookworm-slim` ; le serveur Node sert le SPA compilé **et** l'API sur le même port.

Au démarrage du conteneur, `prepare-db` est exécuté (bootstrap idempotent : migrations + provisionnement SMTP/config), puis le serveur est lancé.

```bash
# Construire l'image
docker build -t timepick .

# Lancer le conteneur
docker run -p 3000:3000 --env-file server/.env -v timepick-data:/app/server/data -v timepick-uploads:/app/server/uploads timepick
```

> ⚠️ Dans le conteneur, `localhost` désigne le conteneur lui-même : `DATABASE_URL` doit pointer vers un PostgreSQL joignable. Sur macOS/Windows, utiliser `host.docker.internal` ; sur Linux, l'IP de l'hôte ou un réseau Docker partagé. En production, la base est fournie par Coolify.

> ⚠️ **Volume persistant `server/data/`** — indispensable en production, au même titre que `server/uploads` : c'est là que `JWT_SECRET`/`ENCRYPTION_KEY` sont écrits s'ils sont auto-générés (absents de l'environnement). Sans volume persistant, ces clés sont régénérées à chaque recréation du conteneur (ex. redeploy Coolify) → mot de passe SMTP stocké en base indéchiffrable et sessions/magic-links invalidés.

### Coolify

TimePick est déployé en production sur un VPS via **Coolify** (conteneur unique : le serveur Node sert le SPA et l'API sur le même port ; PostgreSQL managé séparément). L'intégration continue est assurée par GitHub Actions (`.github/workflows/ci.yml`).

Pour le guide de déploiement complet (configuration Coolify, variables d'environnement de production, HTTPS), voir [`https://docs.timepick.app/installation/deploiement-coolify-vps.html`](https://docs.timepick.app/installation/deploiement-coolify-vps.html).

---

## 📖 Documentation

| Document | Description |
|---|---|
| [`https://docs.timepick.app/installation/installation-locale.html`](https://docs.timepick.app/installation/installation-locale.html) | Configuration initiale et première utilisation |
| [`https://docs.timepick.app/installation/deploiement-coolify-vps.html`](https://docs.timepick.app/installation/deploiement-coolify-vps.html) | Guide de déploiement (Docker, Coolify, variables de production) |
| [`https://docs.timepick.app/reference/modele-de-donnees.html`](https://docs.timepick.app/reference/modele-de-donnees.html) | Système de migrations SQL — politique, runner et historique |
| [`https://docs.timepick.app/exploitation/tests-et-qualite.html`](https://docs.timepick.app/exploitation/tests-et-qualite.html) | Documentation des suites de tests et configuration |

---

## 🤝 Contribution

1. Forker le dépôt et créer une branche `feature/ma-fonctionnalite`.
2. Effectuer les modifications en suivant les conventions du projet (TypeScript strict, Zod pour la validation, patterns existants).
3. Vérifier que les tests passent : `npm test` (client + serveur + boîte aux lettres) et, si pertinent, `npm run test:e2e`.
4. Ouvrir une Pull Request avec une description claire des changements et de la motivation.

---

## 📄 Licence

Ce projet est distribué sous la **Functional Source License 1.1 (MIT Future License)** — une licence *Fair Source*, pas une licence open source au sens strict de l'OSI. Concrètement :

- Téléchargement, installation et usage personnel ou interne sur ton propre serveur : **gratuit, sans restriction**.
- Usage interdit sans accord commercial : héberger ce logiciel (ou un dérivé) pour en revendre l'accès à des tiers en concurrence avec TimePick.
- Chaque version bascule automatiquement en licence **MIT** deux ans après sa publication.

Voir le fichier [`LICENSE`](LICENSE) pour le texte complet.

---

## 🙏 Remerciements

TimePick a été conçu pour les **associations** et associations de parents d'élèves (**APE**) en France, qui ont besoin d'un outil simple et moderne pour organiser la participation bénévole à leurs événements.

Ce projet est né du besoin de remplacer des outils de réservation vieillissants tels que **Framadate**, en proposant une expérience mobile-first adaptée aux réalités des associations françaises.
