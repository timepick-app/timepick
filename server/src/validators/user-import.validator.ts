import { z } from 'zod'

/** Regex téléphone — miroir de user.validator.ts (cohérence create/update). */
export const PHONE_RE = /^\+?[0-9\s\-]{10,20}$/

/** Colonnes DB importables (hors clé `email`), par nom d'en-tête normalisé (minuscule). */
export const IMPORTABLE_COLUMNS = [
  'first_name',
  'last_name',
  'phone',
  'role',
  'profession',
  'informations',
] as const
export type ImportableColumn = (typeof IMPORTABLE_COLUMNS)[number]

/**
 * Titres de colonnes reconnus, en français comme en anglais. Clés sans accent, en
 * minuscules, `_` et `-` lus comme des espaces (voir `columnOf`).
 */
const COLUMN_BY_TITLE: Record<string, ImportableColumn | 'email' | 'groups'> = {
  email: 'email',
  'e mail': 'email',
  mail: 'email',
  courriel: 'email',
  'adresse email': 'email',
  'adresse e mail': 'email',
  'adresse mail': 'email',
  'first name': 'first_name',
  prenom: 'first_name',
  'last name': 'last_name',
  nom: 'last_name',
  'nom de famille': 'last_name',
  phone: 'phone',
  telephone: 'phone',
  tel: 'phone',
  role: 'role',
  profession: 'profession',
  informations: 'informations',
  groups: 'groups',
  groupes: 'groups',
  groupe: 'groups',
}

/** Colonne désignée par un titre du fichier ; `undefined` si le titre n'est pas reconnu. */
export function columnOf(title: string): ImportableColumn | 'email' | 'groups' | undefined {
  const key = title
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[\s_-]+/g, ' ')
    .trim()
  return Object.prototype.hasOwnProperty.call(COLUMN_BY_TITLE, key) ? COLUMN_BY_TITLE[key] : undefined
}

/** Validation de la clé naturelle email. */
export const importEmailSchema = z
  .string()
  .trim()
  .min(1, "L'e-mail est requis")
  .email("Format d'e-mail invalide")

/** Longueurs max par colonne texte (miroir des validators create/update). */
export const MAX_LEN: Record<string, number> = {
  first_name: 100,
  last_name: 100,
  profession: 150,
  informations: 5000,
}
