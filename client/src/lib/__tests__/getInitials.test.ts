import { describe, it, expect } from 'vitest'
import { getInitials } from '../getInitials'

describe('getInitials', () => {
  it.each([
    ['compose les deux initiales quand prénom et nom sont fournis', 'Sophie', 'Martin', 'SM'],
    ['rend une seule initiale pour un mononyme (lastName vide)', 'Cher', '', 'C'],
    ['rend une seule initiale pour un mononyme (lastName null)', 'Cher', null, 'C'],
    ['rend une seule initiale pour un mononyme (lastName undefined)', 'Cher', undefined, 'C'],
    ['prend le premier caractère brut des noms composés (Jean-Pierre → J, pas JP)', 'Jean-Pierre', 'Dupont-Leblanc', 'JD'],
    ['met les accents en majuscules (uppercasing Unicode)', 'Élodie', 'Ångström', 'ÉÅ'],
    ['met en majuscules une saisie en minuscules accentuée', 'élodie', 'ångström', 'ÉÅ'],
    ['retombe sur « ? » quand prénom et nom sont vides', '', '', '?'],
    ['retombe sur « ? » quand prénom est vide et nom null', '', null, '?'],
    ['ignore les espaces de tête', '  Sophie', '  Martin', 'SM'],
    ['retombe sur « ? » quand les champs ne contiennent que des espaces', '   ', '   ', '?'],
  ])('%s', (_label, firstName, lastName, expected) => {
    expect(getInitials(firstName, lastName)).toBe(expected)
  })
})
