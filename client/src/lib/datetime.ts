/**
 * Jour civil `YYYY-MM-DD` → `JJ/MM/AAAA`, sans passer par `Date` : une borne
 * d'exercice n'a pas de fuseau, la convertir la décalerait d'un jour hors UTC.
 */
export function formatIsoDay(isoDay: string): string {
  return isoDay.split('-').reverse().join('/')
}
