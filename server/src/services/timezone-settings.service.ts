import { currentTimezoneId, ERROR_CODES, type AllowedTimezone, type TimezoneUsage } from '@timepick/shared'
import { query } from '../db'
import { ValidationError } from '../errors/ValidationError'
import { DEFAULT_ORG_TIMEZONE, setOrgTimezone, utcOffsetOf } from '../utils/orgTimezone'

/**
 * Fuseau de l'organisation : liste admise, chargement au démarrage, écriture.
 *
 * Seul module qui lit ou écrit la clé `app_config.organization_timezone`
 * (absente ⇒ `Europe/Paris`, aucune migration). Le reste du serveur lit le
 * fuseau dans le cache de `utils/orgTimezone`, que ce service remplace après
 * succès de l'écriture en base.
 */

const TIMEZONE_KEY = 'organization_timezone'

let allowedIds: Promise<readonly string[]> | undefined

/**
 * Liste admise, triée : les fuseaux canoniques connus d'`Intl` (ICU du
 * serveur) sous leur nom IANA actuel (`Asia/Calcutta` d'ICU → `Asia/Kolkata`),
 * plus `UTC`, que `supportedValuesOf` omet, restreints aux noms que
 * PostgreSQL connaît à l'identique (comparaison sensible à la casse) — les
 * helpers SQL injectent le fuseau dans `AT TIME ZONE`, les helpers JS dans
 * `Intl` : un fuseau admis doit être compris des deux. Le nom actuel est connu
 * de tout PostgreSQL, l'ancien seulement de ceux qui embarquent les liens
 * hérités du tzdata. Les autres alias (liens IANA comme `America/Montreal`) en
 * sont exclus. Calculée une fois par process : ni l'ICU de Node ni la base tz
 * de PostgreSQL ne changent à chaud.
 */
function allowedTimezoneIds(): Promise<readonly string[]> {
  allowedIds ??= computeAllowedTimezoneIds().catch((error: unknown) => {
    allowedIds = undefined
    throw error
  })
  return allowedIds
}

async function computeAllowedTimezoneIds(): Promise<readonly string[]> {
  const candidates = [...new Set([...Intl.supportedValuesOf('timeZone').map(currentTimezoneId), 'UTC'])]
  const result = await query<{ name: string }>(
    `SELECT name FROM pg_timezone_names WHERE name = ANY($1::text[])`,
    [candidates],
  )
  const knownByPostgres = new Set(result.rows.map((row) => row.name))
  return candidates.filter((id) => knownByPostgres.has(id)).sort()
}

/** Liste admise, chaque fuseau avec son décalage UTC à l'instant `now`. */
export async function listAllowedTimezones(now: Date = new Date()): Promise<AllowedTimezone[]> {
  const ids = await allowedTimezoneIds()
  return ids.map((id) => ({ id, utcOffset: utcOffsetOf(id, now) }))
}

/**
 * Écrit le fuseau de l'organisation puis remplace le cache, dans cet ordre :
 * un échec d'écriture laisse le cache intact. Refuse tout ce qui n'est pas un
 * élément exact de la liste admise (`europe/paris`, alias, injection) en `400`
 * `TIMEZONE_NOT_ALLOWED`.
 */
export async function saveOrganizationTimezone(timezone: string): Promise<string> {
  const allowed = await allowedTimezoneIds()
  if (!allowed.includes(timezone)) {
    throw new ValidationError(
      "Ce fuseau horaire n'est pas proposé par TimePick : le fuseau actuel est conservé. Choisissez-en un dans la liste.",
      ERROR_CODES.TIMEZONE_NOT_ALLOWED,
    )
  }

  await query(
    `INSERT INTO app_config (key, value) VALUES ($1, $2)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [TIMEZONE_KEY, timezone],
  )
  setOrgTimezone(timezone)
  return timezone
}

/**
 * Nombre de créneaux et d'exercices de l'instance : ce que la valeur du fuseau
 * réinterprète (heures affichées, bornes `DATE` des exercices). Sert à décider
 * si un changement de fuseau doit être confirmé (FR82, AD-8).
 */
export async function getTimezoneUsage(): Promise<TimezoneUsage> {
  const result = await query<{ slots: number; exercises: number }>(
    `SELECT (SELECT COUNT(*) FROM slots)::int AS slots,
            (SELECT COUNT(*) FROM exercises)::int AS exercises`,
  )
  return result.rows[0]
}

/**
 * Charge le fuseau en mémoire ; appelé par `index.ts` avant `listen`. Clé
 * absente ⇒ `Europe/Paris`. Un ancien nom ICU enregistré (`Asia/Calcutta`)
 * est chargé sous son nom actuel, même zone donc mêmes heures ; la base n'est
 * réécrite qu'au prochain enregistrement. Une valeur stockée hors de la liste
 * admise (base modifiée à la main) empêche le démarrage : la remplacer en
 * silence par le défaut décalerait toutes les heures de l'instance sans le dire.
 */
export async function loadOrganizationTimezone(): Promise<void> {
  const result = await query<{ value: string }>(`SELECT value FROM app_config WHERE key = $1`, [TIMEZONE_KEY])
  const stored = result.rows[0]?.value
  if (stored === undefined) {
    setOrgTimezone(DEFAULT_ORG_TIMEZONE)
    return
  }
  const timezone = currentTimezoneId(stored)
  if (!(await allowedTimezoneIds()).includes(timezone)) {
    throw new Error(
      `app_config.${TIMEZONE_KEY} = ${JSON.stringify(stored)} n'est pas un fuseau admis ; corriger la valeur ou supprimer la ligne (défaut ${DEFAULT_ORG_TIMEZONE}).`,
    )
  }
  setOrgTimezone(timezone)
}
