/**
 * Durée en minutes entières → « 12h30 » (heures & présences, AD-3).
 *
 * Seul formateur d'heures réalisées du client : toute surface qui affiche un
 * total d'heures le formate ici, pour qu'un même total s'affiche partout à
 * l'identique. Les minutes sont l'unité canonique ; aucune conversion en
 * heures décimales ici. Notation sans espace (« 42h », « 4h30 ») : une durée
 * se lit d'un bloc et ne se confond pas avec un horaire, toujours « 09:00 ».
 *
 * - `0` → « 0h » ; `60` → « 1h » ; `45` → « 0h45 » ; `2290` → « 38h10 ».
 */
export function formatMinutes(minutes: number): string {
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest === 0 ? `${hours}h` : `${hours}h${String(rest).padStart(2, '0')}`
}
