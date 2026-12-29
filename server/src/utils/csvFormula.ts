/**
 * Injection de formule CSV : un tableur peut exécuter une cellule commençant
 * par `=`, `+`, `-`, `@`, une tabulation ou un retour chariot. Une apostrophe en
 * tête la fait lire comme du texte ; l'import la retire.
 *
 * Les apostrophes déjà présentes devant un tel caractère comptent aussi : sans
 * cela, l'aller-retour en retirerait une qui appartient à la valeur.
 */
const FORMULA_START = /^'*[=+\-@\t\r]/
const PROTECTED_START = /^'+[=+\-@\t\r]/

export const protectFromFormula = (value: string): string => (FORMULA_START.test(value) ? `'${value}` : value)

/** Inverse de `protectFromFormula`. */
export const unprotectFromFormula = (value: string): string => (PROTECTED_START.test(value) ? value.slice(1) : value)
