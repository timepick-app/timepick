import { parse } from 'csv-parse/sync'
import type { PoolClient } from 'pg'
import type { UserRole } from '@timepick/shared'
import { query, withTransaction } from '../db'
import { sendWelcomeInvitation } from './email.service'
import { invalidateRecoveryCodes } from './recovery.service'
import {
  createMissing,
  groupNamesByKey,
  groupNameKey,
  lockGroupIdsByKey,
  memberGroupNotFound,
  setGroupsOfUsers,
} from './member-groups.service'
import { memberGroupNameSchema } from '../validators/member-groups.validator'
import { unprotectFromFormula } from '../utils/csvFormula'
import {
  importEmailSchema,
  IMPORTABLE_COLUMNS,
  columnOf,
  PHONE_RE,
  MAX_LEN,
  type ImportableColumn,
} from '../validators/user-import.validator'

export type ImportAction = 'create' | 'update' | 'unchanged' | 'error'

export interface ImportChange {
  field: ImportableColumn | 'groups'
  from: string | null
  to: string | null
}

export interface ImportRowResult {
  line: number // ligne du tableur, lignes vides comprises (1 = première ligne du fichier)
  email: string
  action: ImportAction
  error?: string // présent uniquement si action === 'error'
  name?: string // prénom et nom : ceux du fichier, à défaut ceux du membre existant
  removedGroups?: string[] // groupes que le membre perd : la colonne `groups` les remplace
  changes?: ImportChange[] // mises à jour : chaque valeur remplacée
  newRole?: UserRole // devient administrateur (création comprise), ou cesse de l'être
}

export interface ImportSummary {
  total: number
  created: number
  updated: number
  unchanged: number // déjà identiques à la base : rien n'est écrit
  invited: number // invitations effectivement envoyées (0 si dryRun ou option off)
  errors: number
  /** Groupes absents de l'application, créés par l'import (ou à créer, en dryRun). */
  newGroups: string[]
  /** Titres de colonnes non reconnus : leur contenu n'est pas importé. */
  ignoredColumns: string[]
}

export interface ImportResult {
  summary: ImportSummary
  rows: ImportRowResult[]
}

/**
 * Erreur de format global (CSV illisible / en-tête manquant) → 400 contrôleur.
 *
 * `technicalCause` porte l'exception d'origine — typiquement celle de
 * `csv-parse`, en anglais. Elle est destinée aux journaux : le `message`, lui,
 * part à l'écran sous `CSV_FORMAT_ERROR`, qui est en liste blanche.
 * (`Error.cause` n'est pas typé sous `target: es2016`.)
 */
export class CsvFormatError extends Error {
  constructor(message: string, public readonly technicalCause?: unknown) {
    super(message)
    this.name = 'CsvFormatError'
  }
}

interface ParsedCsv {
  headers: string[] // noms de colonnes reconnus ; titre d'origine (trim) sinon
  ignoredColumns: string[] // titres non reconnus, tels qu'écrits dans le fichier
  records: Record<string, string>[]
  lines: number[] // ligne du tableur de chaque enregistrement
}

/** `;` : Excel en français. `,` : Google Sheets, Excel en anglais. Tabulation : copie de tableur. */
const DELIMITERS = [';', ',', '\t']

/** Séparateur dont la première ligne donne une colonne email ; à défaut, le plus de colonnes. */
function detectDelimiter(content: string): string {
  let best = DELIMITERS[0]
  let bestCount = 0
  for (const delimiter of DELIMITERS) {
    let titles: string[]
    try {
      const [first] = parse(content, { delimiter, bom: true, to: 1, skip_empty_lines: true }) as string[][]
      titles = first ?? []
    } catch {
      continue // guillemets incohérents avec ce séparateur : ce n'est pas le bon
    }
    if (titles.length > 1 && titles.some((title) => columnOf(title) === 'email')) return delimiter
    if (titles.length > bestCount) {
      best = delimiter
      bestCount = titles.length
    }
  }
  return best
}

/**
 * Phrase affichée quand `csv-parse` échoue. Ne PAS interpoler `err.message` : il est
 * en anglais et `CSV_FORMAT_ERROR` est en liste blanche, il atteindrait l'écran.
 */
function unreadableMessage(err: unknown): string {
  const { code, lines } = (err ?? {}) as { code?: string; lines?: number }
  if (code === 'CSV_QUOTE_NOT_CLOSED') {
    return "Un guillemet ouvert dans le fichier n'est jamais refermé. Rien n'a été importé, corrigez-le et réessayez."
  }
  if ((code === 'INVALID_OPENING_QUOTE' || code === 'CSV_INVALID_CLOSING_QUOTE') && lines) {
    return `La ligne ${lines} contient un guillemet mal placé. Rien n'a été importé, corrigez cette ligne et réessayez.`
  }
  if (code === 'CSV_RECORD_INCONSISTENT_COLUMNS' && lines) {
    return `La ligne ${lines} n'a pas le même nombre de colonnes que la ligne des titres. Rien n'a été importé, corrigez cette ligne et réessayez.`
  }
  return "Le fichier n'a pas pu être lu. Rien n'a été importé : enregistrez-le à nouveau au format CSV depuis votre tableur, puis réessayez."
}

/**
 * Parse un CSV (séparateur détecté), BOM optionnel, guillemets RFC 4180.
 * Titres ramenés aux noms de colonnes ; apostrophe de protection de l'export
 * retirée des valeurs. Lève CsvFormatError si illisible.
 */
export function parseUsersCsv(content: string): ParsedCsv {
  if (content.includes('\uFFFD')) {
    throw new CsvFormatError(
      "Les accents de ce fichier sont illisibles. Rien n'a été importé : enregistrez-le au format « CSV UTF-8 », puis réessayez."
    )
  }
  let titles: string[] = []
  let headers: string[] = []
  let records: Record<string, string>[]
  const lines: number[] = []
  try {
    records = parse(content, {
      delimiter: detectDelimiter(content),
      bom: true,
      columns: (row: string[]) => {
        titles = row.map((title) => title.trim())
        headers = titles.map((title) => columnOf(title) ?? title)
        return headers
      },
      skip_empty_lines: true,
      trim: true,
      // Lignes sans aucune valeur écartées ici plutôt que par `skip_records_with_empty_values`,
      // qui ne les compte pas : les numéros de ligne suivants seraient décalés.
      on_record: (record: Record<string, string>, { records: count, empty_lines }) => {
        if (Object.values(record).every((value) => value === '')) return null
        lines.push(count + empty_lines + 1) // + 1 : la ligne des titres
        return record
      },
    }) as Record<string, string>[]
  } catch (err) {
    throw new CsvFormatError(unreadableMessage(err), err)
  }
  if (!headers.includes('email')) {
    throw new CsvFormatError(
      "La colonne « e-mail » est introuvable. Rien n'a été importé : la première ligne du fichier doit contenir les titres des colonnes, comme dans le modèle."
    )
  }
  const seen = new Map<string, string>()
  for (const title of titles) {
    const column = columnOf(title)
    if (!column) continue
    const previous = seen.get(column)
    if (previous !== undefined) {
      throw new CsvFormatError(
        `Les colonnes « ${previous} » et « ${title} » désignent la même information. Rien n'a été importé, gardez-en une seule et réessayez.`
      )
    }
    seen.set(column, title)
  }
  for (const record of records) {
    for (const column of Object.keys(record)) record[column] = unprotectFromFormula(record[column])
  }
  return { headers, ignoredColumns: titles.filter((title) => title && !columnOf(title)), records, lines }
}

interface RowPlan {
  email: string
  action: 'create' | 'update'
  set: Partial<Record<ImportableColumn, string | null>>
  id?: string // id du membre existant (présent pour les updates)
  groups?: string[] // noms de groupes ; absent = groupes inchangés (colonne absente, ou mêmes groupes)
}

type ExistingUser = { id: string; email: string } & Record<ImportableColumn, string | null>

/** Libellés FR des colonnes « clearables » pour les messages d'erreur de longueur. */
const CLEARABLE_LABELS: Record<string, string> = {
  last_name: 'Le nom',
  profession: 'La profession',
  informations: 'Les informations',
}

/** Noms de la cellule `groups`, séparés par des virgules, sans doublon. */
function parseGroupNames(cell: string): string[] {
  const names = new Map<string, string>()
  for (const part of cell.split(',')) {
    const name = part.trim()
    if (name && !names.has(groupNameKey(name))) names.set(groupNameKey(name), name)
  }
  return [...names.values()]
}

/**
 * Crée les membres en une requête et rend leurs identifiants par email. Toutes les
 * créations d'un fichier renseignent les mêmes colonnes : rôle, prénom, et celles des
 * colonnes facultatives que le fichier contient.
 */
async function insertUsers(client: PoolClient, plans: RowPlan[]): Promise<Map<string, string>> {
  if (plans.length === 0) return new Map()
  const cols = Object.keys(plans[0].set) as ImportableColumn[]
  const { rows } = await client.query<{ id: string; email: string }>(
    `INSERT INTO users (${['email', ...cols].join(', ')})
     SELECT * FROM unnest(${['email', ...cols].map((_, idx) => `$${idx + 1}::text[]`).join(', ')})
     RETURNING id, email`,
    [plans.map((p) => p.email), ...cols.map((c) => plans.map((p) => p.set[c] ?? null))]
  )
  return new Map(rows.map((r) => [r.email, r.id]))
}

/**
 * Upsert par email depuis un CSV.
 * - dryRun : valide + calcule le rapport SANS écrire (et sans inviter).
 * - sendInvitation : envoie une invitation aux lignes CRÉÉES (best-effort, post-commit).
 * - currentUserId : protège le rôle de l'admin courant.
 * Atomique : ≥ 1 ligne en erreur ⇒ AUCUNE écriture.
 */
export async function importUsersCsv(
  content: string,
  opts: { dryRun: boolean; sendInvitation: boolean; currentUserId: string | undefined }
): Promise<ImportResult> {
  const { headers, ignoredColumns, records, lines } = parseUsersCsv(content)
  const present = new Set(
    headers.filter((h) =>
      (IMPORTABLE_COLUMNS as readonly string[]).includes(h)
    ) as ImportableColumn[]
  )

  // Existence en 1 requête (emails normalisés).
  const emails = records
    .map((r) => (r.email ?? '').trim().toLowerCase())
    .filter(Boolean)
  const existingRes = emails.length
    ? await query<ExistingUser>(
        `SELECT id, email, ${IMPORTABLE_COLUMNS.join(', ')} FROM users WHERE LOWER(email) = ANY($1)`,
        [emails]
      )
    : { rows: [] as ExistingUser[] }
  const existing = new Map(
    existingRes.rows.map((u) => [u.email.toLowerCase(), u])
  )

  const rows: ImportRowResult[] = []
  const plans: RowPlan[] = []

  const seen = new Set<string>()
  const hasGroupsColumn = headers.includes('groups')

  records.forEach((rec, i) => {
    const line = lines[i]
    const name = [rec.first_name, rec.last_name].filter(Boolean).join(' ') || undefined
    const parsedEmail = importEmailSchema.safeParse(rec.email ?? '')
    if (!parsedEmail.success) {
      rows.push({
        line,
        email: (rec.email ?? '').trim(),
        action: 'error',
        name,
        error: parsedEmail.error.issues[0].message,
      })
      return
    }
    const email = parsedEmail.data.toLowerCase()
    if (seen.has(email)) {
      rows.push({ line, email, action: 'error', name, error: 'E-mail en double dans le fichier' })
      return
    }
    seen.add(email)
    const found = existing.get(email)
    const action: 'create' | 'update' = found ? 'update' : 'create'
    const set: Partial<Record<ImportableColumn, string | null>> = {}
    let rowError: string | null = null

    const get = (col: ImportableColumn): string | undefined =>
      present.has(col) ? (rec[col] ?? '').trim() : undefined

    // role
    const role = get('role')
    if (role !== undefined && role !== '') {
      if (role !== 'user' && role !== 'admin') {
        rowError = 'Le rôle doit être "user" ou "admin"'
      } else if (found && found.id === opts.currentUserId && role !== found.role) {
        rowError = "Vous ne pouvez pas modifier votre propre rôle via l'import"
      } else if (action === 'create') {
        set.role = role
      } else if (role !== found!.role) {
        set.role = role // changement de rôle d'un AUTRE membre (user↔admin)
      }
    } else if (action === 'create') {
      set.role = 'user' // défaut
    }

    // first_name
    const firstName = get('first_name')
    if (action === 'create') {
      if (!firstName) rowError = rowError ?? 'Le prénom est requis'
      else if (firstName.length > MAX_LEN.first_name)
        rowError = rowError ?? `Le prénom ne peut pas dépasser ${MAX_LEN.first_name} caractères`
      else set.first_name = firstName
    } else if (firstName !== undefined && firstName !== '') {
      if (firstName.length > MAX_LEN.first_name)
        rowError = rowError ?? `Le prénom ne peut pas dépasser ${MAX_LEN.first_name} caractères`
      else set.first_name = firstName
    }
    // update + first_name vide → on ne touche pas (champ requis non clobbéré)

    // colonnes texte « clearables »
    for (const col of ['last_name', 'profession', 'informations'] as ImportableColumn[]) {
      const v = get(col)
      if (v === undefined) continue // en-tête absent → ne pas toucher
      if (v.length > MAX_LEN[col]) {
        rowError = rowError ?? `${CLEARABLE_LABELS[col]} ne peut pas dépasser ${MAX_LEN[col]} caractères`
        continue
      }
      set[col] = v === '' ? null : v
    }

    // phone
    const phone = get('phone')
    if (phone !== undefined) {
      if (phone === '') set.phone = null
      else if (!PHONE_RE.test(phone)) rowError = rowError ?? 'Format de téléphone invalide'
      else set.phone = phone
    }

    // groupes
    const groups = hasGroupsColumn ? parseGroupNames(rec.groups ?? '') : undefined
    for (const name of groups ?? []) {
      const parsedName = memberGroupNameSchema.safeParse(name)
      if (!parsedName.success) rowError = rowError ?? parsedName.error.issues[0].message
    }

    if (rowError) {
      rows.push({ line, email, action: 'error', name, error: rowError })
      return
    }
    // Une valeur déjà en base n'est ni écrite ni annoncée comme un changement.
    const row: ImportRowResult = { line, email, action, name }
    if (found) {
      row.name = [set.first_name ?? found.first_name, set.last_name === undefined ? found.last_name : set.last_name]
        .filter(Boolean)
        .join(' ') || undefined
      row.changes = []
      for (const col of Object.keys(set) as ImportableColumn[]) {
        const to = set[col] ?? null
        if ((to ?? '') === (found[col] ?? '')) delete set[col]
        else row.changes.push({ field: col, from: found[col] || null, to })
      }
    }
    if (found ? set.role : set.role === 'admin') row.newRole = set.role as UserRole
    rows.push(row)
    plans.push({ email, action, set, id: found?.id, groups })
  })

  const newGroups = new Map<string, string>()
  const known = hasGroupsColumn ? await groupNamesByKey() : new Map<string, string>()
  if (hasGroupsColumn) {
    for (const name of plans.flatMap((p) => p.groups ?? [])) {
      const key = groupNameKey(name)
      if (!known.has(key) && !newGroups.has(key)) newGroups.set(key, name)
    }
  }

  // Remplacer vaut retirer : chaque ligne dit quels groupes le membre perd.
  const planned = new Map(plans.filter((p) => p.groups && p.id).map((p) => [p.email, p]))
  if (planned.size > 0) {
    const current = await query<{ user_id: string; name: string }>(
      `SELECT gu.user_id, g.name FROM member_group_users gu
       JOIN member_groups g ON g.id = gu.group_id
       WHERE gu.user_id = ANY($1::uuid[]) ORDER BY LOWER(g.name)`,
      [[...planned.values()].map((p) => p.id)]
    )
    const namesByUser = new Map<string, string[]>()
    for (const { user_id, name } of current.rows) {
      namesByUser.set(user_id, [...(namesByUser.get(user_id) ?? []), name])
    }
    for (const row of rows) {
      const plan = planned.get(row.email)
      if (row.action !== 'update' || !plan) continue
      const names = namesByUser.get(plan.id!) ?? []
      const kept = new Set(plan.groups!.map(groupNameKey))
      const removed = names.filter((name) => !kept.has(groupNameKey(name)))
      if (removed.length > 0) row.removedGroups = removed
      if (removed.length === 0 && names.length === kept.size) {
        plan.groups = undefined // mêmes groupes : rien à écrire
        continue
      }
      const next = plan.groups!.map((name) => known.get(groupNameKey(name)) ?? name).sort((a, b) => a.localeCompare(b, 'fr'))
      row.changes?.push({ field: 'groups', from: names.join(', ') || null, to: next.join(', ') || null })
    }
  }

  for (const row of rows) {
    if (row.action !== 'update' || row.changes?.length) continue
    row.action = 'unchanged'
    row.changes = undefined
  }

  let invited = 0
  const summary: ImportSummary = {
    total: records.length,
    created: rows.filter((r) => r.action === 'create').length,
    updated: rows.filter((r) => r.action === 'update').length,
    unchanged: rows.filter((r) => r.action === 'unchanged').length,
    invited: 0,
    errors: rows.filter((r) => r.action === 'error').length,
    newGroups: [...newGroups.values()],
    ignoredColumns,
  }

  // Écriture seulement si demandée ET sans erreur (atomique).
  // NB : les identifiants de colonnes proviennent du whitelist IMPORTABLE_COLUMNS
  // (jamais d'entrée utilisateur) → interpolation sûre ; les VALEURS sont paramétrées.
  if (!opts.dryRun && summary.errors === 0 && summary.created + summary.updated > 0) {
    await withTransaction(async (client) => {
      // Tous les noms du fichier, pas seulement les nouveaux : un groupe supprimé ou
      // renommé depuis l'analyse est recréé. Les verrouiller ensuite empêche qu'il
      // disparaisse avant la fin de l'import.
      const names = plans.flatMap((p) => p.groups ?? [])
      if (names.length > 0) await createMissing(client, names)
      const groupIds = names.length > 0 ? await lockGroupIdsByKey(client) : new Map<string, string>()
      const idsOf = (groupNames: string[]) =>
        groupNames.map((name) => {
          const id = groupIds.get(groupNameKey(name))
          if (!id) throw memberGroupNotFound()
          return id
        })

      const idByEmail = await insertUsers(client, plans.filter((p) => p.action === 'create'))
      for (const p of plans) {
        const setCols = Object.keys(p.set)
        if (p.action === 'create' || setCols.length === 0) continue
        const assignments = setCols.map((c, idx) => `${c} = $${idx + 1}`)
        // AD-9 : passage au rôle admin ⇒ token_version + 1 dans la MÊME instruction
        // (`role` à droite = valeur avant l'UPDATE), comme l'édition d'un utilisateur.
        const roleIdx = setCols.indexOf('role')
        if (roleIdx !== -1) {
          assignments.push(`token_version = token_version + CASE WHEN role <> 'admin' AND $${roleIdx + 1} = 'admin' THEN 1 ELSE 0 END`)
        }
        await client.query(
          `UPDATE users SET ${assignments.join(', ')} WHERE id = $${setCols.length + 1}`,
          [...Object.values(p.set), p.id]
        )
        if (p.set.role === 'user') await invalidateRecoveryCodes(p.id!, client)
      }
      const regrouped = plans.filter((p) => p.groups)
      if (regrouped.length > 0) {
        await setGroupsOfUsers(client, new Map(regrouped.map((p) => [p.id ?? idByEmail.get(p.email)!, idsOf(p.groups!)])))
      }
    })

    // Invitations APRÈS commit, best-effort (un échec e-mail n'annule pas l'import).
    if (opts.sendInvitation) {
      for (const p of plans) {
        if (p.action !== 'create') continue
        try {
          const sent = await sendWelcomeInvitation(
            p.email,
            p.set.first_name ?? null,
            p.set.last_name ?? null,
            p.set.role === 'admin'
          )
          if (sent) invited++
          else console.error(`[Import] Invitation non envoyée pour ${p.email} (transport SMTP indisponible ?)`)
        } catch (err) {
          console.error(`[Import] Invitation échouée pour ${p.email}:`, err)
        }
      }
    }
  }

  return { summary: { ...summary, invited }, rows }
}
