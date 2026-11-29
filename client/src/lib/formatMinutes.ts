/**
 * Durée en minutes entières → « 12 h 30 » (heures & présences, AD-3).
 *
 * Seul formateur d'heures réalisées du client : toute surface qui affiche un
 * total d'heures le formate ici, pour qu'un même total s'affiche partout à
 * l'identique. Les minutes sont l'unité canonique ; aucune conversion en
 * heures décimales ici.
 *
 * - `0` → « 0 h » ; `60` → « 1 h » ; `45` → « 0 h 45 » ; `2290` → « 38 h 10 ».
 */
export function formatMinutes(minutes: number): string {
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest === 0 ? `${hours} h` : `${hours} h ${String(rest).padStart(2, '0')}`
}
