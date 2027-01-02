/**
 * « de » accordé devant un nom : `ofName('Alice Martin')` → « d'Alice Martin »,
 * `ofName('Bruno')` → « de Bruno ». « Yves » s'élide (y devant consonne), pas
 * « Yann ». Devant un h, « de » : rien dans l'écriture ne dit s'il est muet
 * (« d'Hélène ») ou aspiré (« de Hassan »).
 */
export function ofName(name: string): string {
  const start = name.trimStart().normalize('NFD').replace(/\p{M}/gu, '')
  return /^([aeiouœæ]|y[^aeiouy\s])/i.test(start) ? `d'${name}` : `de ${name}`
}
