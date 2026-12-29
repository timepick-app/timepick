/**
 * Nombre suivi du mot accordé : `counted(2, 'membre')` → « 2 membres ». En français,
 * le pluriel commence à deux (« 0 membre »).
 */
export const counted = (n: number, singular: string, plural = `${singular}s`): string =>
  `${n} ${n > 1 ? plural : singular}`
