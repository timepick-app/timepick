/**
 * Contrats wire du fuseau horaire de l'organisation (shape camelCase).
 */

/**
 * Une entrée de la liste admise (`GET /api/admin/settings/timezones` et son
 * miroir setup) : identifiant IANA exact et décalage UTC courant (`±HH:MM`).
 */
export interface AllowedTimezone {
  id: string
  utcOffset: string
}

/**
 * `GET /api/admin/settings/timezone/usage` : données que la valeur du fuseau
 * réinterprète. Au moins un créneau ou un exercice ⇒ changer de fuseau exige
 * une confirmation.
 */
export interface TimezoneUsage {
  slots: number
  exercises: number
}
