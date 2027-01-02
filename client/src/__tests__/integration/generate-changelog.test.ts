import { describe, it, expect } from 'vitest'
// @ts-expect-error script JS sans types, hors du projet client
import { stripInternalMentions } from '../../../../scripts/generate-changelog.js'

describe('generate-changelog : mentions internes de la note publique', () => {
  it.each([
    ['le curseur montre le focus (recette de l’icône, étape 9)', 'le curseur montre le focus'],
    ['refus plus sûrs (revue de l’icône)', 'refus plus sûrs'],
    ['réglage de l’icône (lot 3)', 'réglage de l’icône'],
    ['saisie des heures (story 29.9)', 'saisie des heures'],
    ['saisie des heures (29.4b)', 'saisie des heures'],
    // Parenthèses utiles au lecteur : conservées.
    ['import d’un lot (lot de 20 membres)', 'import d’un lot (lot de 20 membres)'],
    ['capacité (facultative) du créneau', 'capacité (facultative) du créneau'],
    ['reprise des heures (revues par un admin)', 'reprise des heures (revues par un admin)'],
  ])('%s', (description, expected) => {
    expect(stripInternalMentions(description)).toBe(expected)
  })
})
