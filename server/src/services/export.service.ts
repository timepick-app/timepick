import { query } from '../db'
import { NotFoundError } from '../errors/NotFoundError'
import { ERROR_CODES, MEMBER_GROUP_NONE, type HoursExportFormat } from '@timepick/shared'
import * as hoursService from './hours.service'
import type { DetailHoursDbRow, MemberHoursDbRow } from './hours.service'
import * as hourTypesService from './hour-types.service'
import type { HourTypeRow } from './hour-types.service'
import { protectFromFormula } from '../utils/csvFormula'
import { formatOrgDateTime, formatOrgTime, orgTodayIso } from '../utils/orgTimezone'
import { USER_GROUPS_SQL, USERS_ORDER_SQL, groupFilter } from './member-groups.service'

/**
 * Interface pour les données de réservation utilisées dans l'export CSV
 * Les données viennent de la DB en snake_case et seront formatées pour le CSV
 */
interface ReservationExportData {
  first_name: string
  last_name: string | null
  email: string
  phone: string | null
  created_at: Date
  start_time: Date
  end_time: Date
  event_name: string
}

/**
 * Interface pour les données d'utilisateur utilisées dans l'export CSV
 */
interface UserExportData {
  email: string
  first_name: string | null
  last_name: string | null
  phone: string | null
  role: string
  profession: string | null
  informations: string | null
  groups: { name: string }[]
}

/**
 * Interface pour les filtres d'export utilisateurs
 */
export interface UserExportFilters {
  search?: string
  role?: 'user' | 'admin'
  /** Identifiant de groupe, ou `MEMBER_GROUP_NONE`. */
  groupId?: string
}

/**
 * Type pour le résultat de l'export CSV
 */
interface ExportResult {
  csvContent: string
  filename: string
  eventName?: string
}


/**
 * UTF-8 BOM pour qu'Excel reconnaisse l'encodage correctement
 * CRITICAL pour Excel français qui sinon affiche des caractères incorrects
 */
const UTF8_BOM = '\uFEFF'

/**
 * Délimiteur CSV pour Excel français
 * Le point-virgule est le standard pour Excel en configuration française
 */
const CSV_DELIMITER = ';'

/**
 * Service d'export de données en CSV
 *
 * Ce service gère la génération de fichiers CSV pour l'export de données
 * depuis la base de données, avec un formatage adapté à Excel français.
 *
 * FORMAT CSV:
 * - Encodage: UTF-8 avec BOM (pour Excel)
 * - Délimiteur: point-virgule (;)
 * - Dates: format français (JJ/MM/AAAA HH:MM)
 */
export const exportService = {
  /**
   * Exporter les réservations d'un événement en CSV
   *
   * Le CSV généré contient:
   * - Nom du participant
   * - Email
   * - Téléphone
   * - Date de réservation
   * - Créneau réservé (date, heure)
   * - Événement
   *
   * @param eventId - UUID de l'événement
   * @returns Objet avec contenu CSV et nom de fichier
   * @throws NotFoundError si l'événement n'existe pas
   */
  async exportEventReservationsCSV(eventId: string): Promise<ExportResult> {
    // Récupérer d'abord le nom de l'événement pour le nom de fichier
    const eventResult = await query(
      'SELECT id, name FROM events WHERE id = $1',
      [eventId]
    )

    if (eventResult.rows.length === 0) {
      throw new NotFoundError('Événement non trouvé', ERROR_CODES.EVENT_NOT_FOUND)
    }

    const eventName = eventResult.rows[0].name as string

    // Récupérer toutes les réservations avec détails utilisateur et créneau
    const result = await query(
      `SELECT
        u.first_name,
        u.last_name,
        u.email,
        u.phone,
        b.created_at,
        s.start_time,
        s.end_time,
        e.name as event_name
       FROM bookings b
       JOIN users u ON b.user_id = u.id
       JOIN slots s ON b.slot_id = s.id
       JOIN events e ON s.event_id = e.id
       WHERE e.id = $1
       ORDER BY s.start_time ASC, u.last_name ASC NULLS LAST, u.first_name ASC`,
      [eventId]
    )

    const reservations = result.rows as ReservationExportData[]

    // Générer le CSV
    const csvContent = this.generateReservationsCSV(reservations, eventName)

    // Générer le nom de fichier
    const dateStr = orgTodayIso()
    const filename = `reservations_${filenameSlug(eventName, 'evenement')}_${dateStr}.csv`

    return {
      csvContent,
      filename,
      eventName,
    }
  },

  /**
   * Exporter les utilisateurs en CSV
   *
   * Nom de fichier : AAAA-MM-JJ-membres.csv, ou AAAA-MM-JJ-membres-<groupe>.csv
   * quand un groupe est filtré.
   * @param filters - Filtres optionnels (search, role, groupId)
   * @returns Objet avec contenu CSV et nom de fichier
   */
  async exportUsersCSV(filters?: UserExportFilters): Promise<ExportResult> {
    const { search, role, groupId } = filters || {}

    // Construire la clause WHERE pour les filtres
    const conditions: string[] = []
    const params: (string | number)[] = []
    let paramIndex = 1

    if (search) {
      // Échapper les caractères spéciaux SQL (% et _) pour une recherche littérale
      // L'utilisateur peut utiliser * comme wildcard à la place de %
      const escapedSearch = search
        .replace(/\\/g, '\\\\')  // Échapper les backslashes d'abord
        .replace(/%/g, '\\%')    // Échapper % pour recherche littérale
        .replace(/_/g, '\\_')    // Échapper _ pour recherche littérale
        .replace(/\*/g, '%')     // Permettre * comme wildcard

      conditions.push(`(u.email ILIKE $${paramIndex} OR u.first_name ILIKE $${paramIndex} OR u.last_name ILIKE $${paramIndex})`)
      params.push(`%${escapedSearch}%`)
      paramIndex++
    }

    if (role && (role === 'user' || role === 'admin')) {
      conditions.push(`u.role = $${paramIndex}`)
      params.push(role)
      paramIndex++
    }

    if (groupId) {
      const filter = groupFilter(groupId, paramIndex)
      conditions.push(filter.sql)
      params.push(...filter.params)
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''

    // Récupérer les utilisateurs avec filtres
    const result = await query(
      `SELECT
        u.email,
        u.first_name,
        u.last_name,
        u.phone,
        u.role,
        u.profession,
        u.informations,
        ${USER_GROUPS_SQL}
      FROM users u
      ${whereClause}
      ORDER BY ${USERS_ORDER_SQL}`,
      params
    )

    const users = result.rows as UserExportData[]

    // Générer le CSV
    const csvContent = this.generateUsersCSV(users)

    // Générer le nom de fichier
    const dateStr = orgTodayIso()
    const suffix = groupId ? await groupFilenameSuffix(groupId) : ''
    const filename = `${dateStr}-membres${suffix}.csv`

    return {
      csvContent,
      filename,
    }
  },

  /**
   * Générer le contenu CSV pour les utilisateurs
   *
   * Format réimportable : titres reconnus par l'import, rôle brut (user/admin),
   * sans colonnes dérivées (réservations) ni gérées par la DB (date inscription).
   *
   * Colonne `groupes` : noms séparés par des virgules.
   *
   * @param users - Liste des utilisateurs
   * @returns Contenu CSV avec BOM UTF-8
   */
  generateUsersCSV(users: UserExportData[]): string {
    const headers = ['e-mail', 'prénom', 'nom', 'téléphone', 'rôle', 'profession', 'informations', 'groupes']

    // Construire les lignes CSV
    const rows = users.map((user) => {
      return [
        textCell(user.email),
        textCell(user.first_name || ''),
        textCell(user.last_name || ''),
        escapeCSVField(user.phone || ''),
        escapeCSVField(user.role),
        textCell(user.profession || ''),
        textCell(user.informations || ''),
        textCell(user.groups.map((group) => group.name).join(', ')),
      ].join(CSV_DELIMITER)
    })

    // Assembler le CSV avec BOM UTF-8
    return UTF8_BOM + [headers.join(CSV_DELIMITER), ...rows].join('\n')
  },

  /**
   * Générer le contenu CSV pour les réservations
   *
   * @param reservations - Liste des réservations
   * @param eventName - Nom de l'événement
   * @returns Contenu CSV avec BOM UTF-8
   */
  generateReservationsCSV(reservations: ReservationExportData[], eventName: string): string {
    // En-têtes CSV
    const headers = [
      'Prénom',
      'Nom',
      'E-mail',
      'Téléphone',
      'Date de réservation',
      'Créneau',
      'Événement',
    ]

    // Construire les lignes CSV
    const rows = reservations.map((reservation) => {
      const formattedDate = formatOrgDateTime(new Date(reservation.created_at))
      const formattedSlot = `${formatOrgDateTime(new Date(reservation.start_time))} - ${formatOrgTime(new Date(reservation.end_time))}`

      return [
        textCell(reservation.first_name || ''),
        textCell(reservation.last_name || ''),
        textCell(reservation.email),
        escapeCSVField(reservation.phone || ''),
        escapeCSVField(formattedDate),
        escapeCSVField(formattedSlot),
        textCell(eventName),
      ].join(CSV_DELIMITER)
    })

    // Assembler le CSV avec BOM UTF-8
    return UTF8_BOM + [headers.join(CSV_DELIMITER), ...rows].join('\n')
  },

  /**
   * Exporter les heures d'un exercice en CSV (heures & présences).
   *
   * L'exercice se résout comme pour le tableau (AD-9) : `exerciseId` absent ⇒
   * exercice de référence ; identifiant inconnu ⇒ `EXERCISE_NOT_FOUND`. Sans
   * référence ni identifiant, il n'y a rien à exporter : même code, message
   * propre (le client ne propose l'export que pour un exercice affiché).
   *
   * - `summary` : la requête du tableau, une ligne par membre, minutes et
   *   heures par type d'heures ;
   * - `detail` : une ligne par réservation comptable (Présent ou Absent) et
   *   par heure déclarée.
   *
   * Avec un seul type, aucune ventilation (D5) : la synthèse garde ses
   * colonnes « Heures réalisées », le détail n'a pas de colonne Type.
   *
   * Ni e-mail ni auteur (AD-8). Nom de fichier :
   * `heures_<synthese|detail>_<exercice>_<AAAA-MM-JJ>.csv`, date du jour en
   * heure de l'organisation.
   */
  async exportHoursCSV(exerciseId: string | undefined, exportFormat: HoursExportFormat): Promise<ExportResult> {
    const exercise = await hoursService.resolveExercise(exerciseId)
    if (!exercise) {
      throw new NotFoundError(
        "Aucun exercice de référence n'est désigné : précisez l'exercice à exporter.",
        ERROR_CODES.EXERCISE_NOT_FOUND,
      )
    }

    const hourTypes = await hourTypesService.listTypes()
    // Règle D5 / AD-5, écrite une fois : avec un seul type, aucune ventilation.
    const severalTypes = hourTypes.length >= 2
    const csvContent =
      exportFormat === 'summary'
        ? this.generateHoursSummaryCSV(exercise.name, hourTypes, severalTypes, await hoursService.getMemberHours(exercise))
        : this.generateHoursDetailCSV(exercise.name, severalTypes, await hoursService.getDetailHours(exercise))

    const kind = exportFormat === 'summary' ? 'synthese' : 'detail'
    const filename = `heures_${kind}_${filenameSlug(exercise.name, 'exercice')}_${orgTodayIso()}.csv`

    return { csvContent, filename }
  },

  /**
   * Synthèse par membre : les chiffres du tableau des heures, minutes et
   * heures décimales par type, dans l'ordre des types (AD-5) ; jamais de
   * total tous types confondus. Le nom d'un type, saisi par un administrateur,
   * passe par `textCell()` jusque dans l'en-tête.
   *
   * Types et totaux viennent de deux lectures : chaque cellule est rangée sous
   * son type par identifiant, jamais par position. Un type créé entre les deux
   * vaut 0 ; un type supprimé entre-temps n'a pas de colonne.
   */
  generateHoursSummaryCSV(
    exerciseName: string,
    hourTypes: HourTypeRow[],
    severalTypes: boolean,
    rows: MemberHoursDbRow[],
  ): string {
    const typeLabels = severalTypes ? hourTypes.map((type) => type.name) : ['Heures réalisées']
    const headers = [
      'Exercice',
      'Prénom',
      'Nom',
      'Créneaux réalisés',
      ...typeLabels.flatMap((label) => [textCell(`${label} (minutes)`), textCell(`${label} (heures)`)]),
      'Absences',
    ]

    const lines = rows.map((row) =>
      [
        textCell(exerciseName),
        textCell(row.first_name),
        textCell(row.last_name || ''),
        String(row.realized_slots),
        ...hourTypes.flatMap((type) => {
          const total = row.totals.find((t) => t.hour_type_id === type.id)?.total ?? { minutes: 0, hours: 0 }
          return [String(total.minutes), formatDecimalHours(total.hours)]
        }),
        String(row.absences),
      ].join(CSV_DELIMITER),
    )

    return UTF8_BOM + [headers.join(CSV_DELIMITER), ...lines].join('\n')
  },

  /**
   * Détail : une ligne par réservation comptable et par heure déclarée. Une
   * absence garde la durée du créneau, avec le statut « Absent » ; une heure
   * déclarée n'a pas de présence. Pour chaque type, la somme des minutes des
   * lignes non absentes d'un membre égale sa synthèse.
   */
  generateHoursDetailCSV(exerciseName: string, severalTypes: boolean, rows: DetailHoursDbRow[]): string {
    const headers = [
      'Exercice',
      'Prénom',
      'Nom',
      'Origine',
      ...(severalTypes ? ['Type'] : []),
      'Événement',
      'Début',
      'Fin',
      'Durée (minutes)',
      'Durée (heures)',
      'Présence',
      'Commentaire',
    ]

    const lines = rows.map((row) =>
      [
        textCell(exerciseName),
        textCell(row.first_name),
        textCell(row.last_name || ''),
        row.source === 'booking' ? 'Créneau' : 'Déclaration',
        ...(severalTypes ? [textCell(row.hour_type_name)] : []),
        textCell(row.event_name ?? ''),
        row.starts_at,
        row.ends_at,
        String(row.duration_minutes),
        formatDecimalHours(row.duration_hours),
        row.source === 'entry' ? '' : row.is_absent ? 'Absent' : 'Présent',
        textCell(row.comment ?? ''),
      ].join(CSV_DELIMITER),
    )

    return UTF8_BOM + [headers.join(CSV_DELIMITER), ...lines].join('\n')
  },
}

/** `-<groupe>` pour le nom du fichier ; vide si le groupe est inconnu ou son nom sans lettre latine. */
async function groupFilenameSuffix(groupId: string): Promise<string> {
  if (groupId === MEMBER_GROUP_NONE) return '-sans_groupe'
  const { rows } = await query<{ name: string }>('SELECT name FROM member_groups WHERE id::text = $1', [groupId])
  const slug = rows[0] ? filenameSlug(rows[0].name, '') : ''
  return slug && `-${slug}`
}

/**
 * Partie de nom de fichier tirée d'un libellé : sans diacritiques, minuscules,
 * `_` entre les mots, 50 caractères au plus ; `fallback` si rien n'en reste.
 */
function filenameSlug(label: string, fallback: string): string {
  return (
    label
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '') // retire les diacritiques (é → e, ê → e)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '') // retire les underscores de début/fin
      .substring(0, 50) || fallback
  )
}

/**
 * Heures décimales pour un tableur réglé en français : deux décimales,
 * séparateur virgule, celui qu'il attend pour reconnaître un nombre.
 */
function formatDecimalHours(hours: number): string {
  return hours.toFixed(2).replace('.', ',')
}

/**
 * Champ texte saisi par un utilisateur, protégé contre l'injection de formule.
 * Le téléphone s'en passe : son format n'admet que chiffres, espaces et tirets,
 * et une apostrophe devant chaque `+33` gênerait la réutilisation du fichier.
 */
function textCell(value: string): string {
  return escapeCSVField(protectFromFormula(value))
}

/**
 * Échapper un champ CSV selon la RFC 4180
 *
 * Comportement:
 * - Les champs vides (null, undefined, '') sont retournés comme chaîne vide
 * - Si le champ contient le délimiteur (;), des guillemets, un saut de ligne ou un retour chariot,
 *   il est entouré de guillemets et les guillemets internes sont échappés ("")
 *
 * @param field - Valeur du champ (peut être null/undefined)
 * @returns Champ échappé pour CSV, ou chaîne vide si field est falsy
 */
function escapeCSVField(field: string): string {
  if (!field) {
    return ''
  }

  // Si le champ contient le délimiteur, des guillemets, un saut de ligne ou un retour chariot
  if (field.includes(CSV_DELIMITER) || field.includes('"') || field.includes('\n') || field.includes('\r')) {
    // Échapper les guillemets en les doublant (standard CSV RFC 4180)
    const escaped = field.replace(/"/g, '""')
    return `"${escaped}"`
  }

  return field
}
