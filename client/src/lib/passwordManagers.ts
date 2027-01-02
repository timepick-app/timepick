/**
 * À étaler sur un champ où un gestionnaire de mots de passe n'a rien à proposer
 * (fiche d'une autre personne, nom d'un événement, réglage) : son menu recouvrirait
 * la saisie. Jamais sur un champ où la personne saisit ses propres informations ou
 * un secret qu'elle garde dans son gestionnaire.
 *
 * - Bitwarden ignore `autocomplete="off"` et, par défaut depuis 2026, `data-bwignore` :
 *   il n'écarte un champ que sur son type, son nom, son id ou son texte d'invite.
 *   `name="search"` est le seul indice sans effet sur le type, la validation, le clavier
 *   mobile ou les lecteurs d'écran. Sans effet sur un champ `type="password"`.
 * - Le nom peut se répéter dans un formulaire : aucun n'est envoyé nativement.
 */
export const noPasswordManager = {
  name: 'search',
  autoComplete: 'off',
  'data-1p-ignore': 'true',
  'data-lpignore': 'true',
  'data-form-type': 'other',
} as const
