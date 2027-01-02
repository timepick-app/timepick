import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { HOUR_TYPE_COLORS } from '@timepick/shared'
import { categoryDotMeta } from '../category-dot.meta'
import { categoryTintClasses } from '../category-dot'

// ============================================================================
// Contrastes de la série catégorielle CALCULÉS depuis les sources (règle 1
// de vérification d'interface : toute grandeur à seuil se calcule ; AD-12) :
// jetons `--category-*` relus dans index.css pour les deux thèmes, teinte
// relue dans la classe `categoryTintClasses`, classes du bloc neutre relues
// dans hour-block.tsx.
//
// - pastille, badge de type et bloc d'heure (fond teinté) : texte à l'encre
//   ≥ 4,5:1 ; bordure (couleur pleine) ≥ 3:1 (WCAG 1.4.11) sur la
//   page, la carte et la teinte ;
// - absence et heure refusée (bloc neutre) : texte ≥ 4,5:1 ; son contour gris est décoratif,
//   la mention écrite porte le sens.
// ============================================================================

const AA_TEXT = 4.5
const AA_NON_TEXT = 3

const here = import.meta.dirname
const indexCss = readFileSync(resolve(here, '..', '..', '..', 'index.css'), 'utf8')
const blockSource = readFileSync(resolve(here, '..', 'hour-block.tsx'), 'utf8')

function srgbToLinear(byte: number): number {
  const channel = byte / 255
  return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
}

function luminance(hex: string): number {
  const rgb = Number.parseInt(hex.slice(1), 16)
  return 0.2126 * srgbToLinear((rgb >> 16) & 0xff) + 0.7152 * srgbToLinear((rgb >> 8) & 0xff) + 0.0722 * srgbToLinear(rgb & 0xff)
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

function hslToHex(token: string): string {
  const [h, s, l] = token.split(/\s+/).map((part) => Number.parseFloat(part))
  const sat = s / 100
  const light = l / 100
  const k = (n: number) => (n + h / 30) % 12
  const a = sat * Math.min(light, 1 - light)
  const f = (n: number) => light - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))
  return `#${[0, 8, 4].map((n) => Math.round(f(n) * 255).toString(16).padStart(2, '0')).join('')}`
}

function composite(fg: string, alpha: number, bg: string): string {
  const f = Number.parseInt(fg.slice(1), 16)
  const b = Number.parseInt(bg.slice(1), 16)
  const channel = (shift: number) => Math.round(((f >> shift) & 0xff) * alpha + ((b >> shift) & 0xff) * (1 - alpha))
  return `#${[16, 8, 0].map((shift) => channel(shift).toString(16).padStart(2, '0')).join('')}`
}

/** Premier bloc `:root { … }` (thème clair) ou `.dark { … }`. */
function themeBlock(selector: ':root' | '.dark'): string {
  const escaped = selector.replace('.', '\\.')
  return indexCss.match(new RegExp(`${escaped}\\s*\\{([^{}]*)\\}`))?.[1] ?? ''
}

function token(block: string, name: string): string {
  const value = block.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1]?.trim()
  if (!value) throw new Error(`jeton ${name} introuvable`)
  return hslToHex(value)
}

/** Part de la couleur dans la teinte, relue dans `color-mix(… var(--category) NN%, hsl(var(--card)))`. */
function tintAlpha(): number {
  const match = categoryTintClasses.match(/var\(--category\)_(\d+)%,hsl\(var\(--card\)\)/)
  if (!match) throw new Error('teinte color-mix sur --card introuvable dans categoryTintClasses')
  return Number.parseInt(match[1], 10) / 100
}

/** Classes du bloc neutre relues dans hour-block.tsx : fond `bg-<jeton>/NN` et texte. */
function neutralClasses(): { bg: string; alpha: number; text: string } {
  const classes = blockSource.match(/neutral:\s*"([^"]+)"/)?.[1]
  const bg = classes?.match(/\bbg-([a-z-]+)\/(\d+)/)
  const text = classes?.match(/\btext-([a-z-]+)/)?.[1]
  if (!bg || !text) throw new Error(`classes de neutral introuvables dans hour-block.tsx : ${classes}`)
  return { bg: bg[1], alpha: Number.parseInt(bg[2], 10) / 100, text }
}

const THEMES = [':root', '.dark'] as const

describe('série catégorielle — contrastes CALCULÉS (AD-12, NFR-HD3)', () => {
  it.each(THEMES)('%s : couleur pleine (bordure de pastille, de badge et de bloc) ≥ 3:1 sur la page, la carte et sa teinte', (theme) => {
    const block = themeBlock(theme)
    const card = token(block, '--card')
    for (const key of HOUR_TYPE_COLORS) {
      const fill = token(block, `--category-${key}`)
      const backgrounds = {
        '--background': token(block, '--background'),
        '--card': card,
        'sa teinte': composite(fill, tintAlpha(), card),
      }
      for (const [label, bg] of Object.entries(backgrounds)) {
        const ratio = contrast(fill, bg)
        expect(ratio, `${theme} ${key} sur ${label} ${bg} = ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(AA_NON_TEXT)
      }
    }
  })

  it.each(THEMES)('%s : texte à l’encre ≥ 4,5:1 sur la teinte (pastille, badge de type, bloc d’heure)', (theme) => {
    const block = themeBlock(theme)
    const text = token(block, '--foreground')
    for (const key of HOUR_TYPE_COLORS) {
      const tint = composite(token(block, `--category-${key}`), tintAlpha(), token(block, '--card'))
      const ratio = contrast(text, tint)
      expect(ratio, `${theme} ${key} : texte sur ${tint} = ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(AA_TEXT)
    }
  })

  it.each(THEMES)('%s : bloc neutre (refus, absence) : texte et mention ≥ 4,5:1 sur son fond, sans opacité', (theme) => {
    const block = themeBlock(theme)
    const { bg, alpha, text } = neutralClasses()
    const background = composite(token(block, `--${bg}`), alpha, token(block, '--card'))
    for (const name of [text, 'foreground']) {
      const ratio = contrast(token(block, `--${name}`), background)
      expect(ratio, `${theme} : --${name} sur ${background} = ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(AA_TEXT)
    }
    expect(blockSource).not.toMatch(/opacity/)
  })

  it('les valeurs annoncées par la méta (manifeste) sont celles des jetons', () => {
    const raw = (theme: ':root' | '.dark', key: string) =>
      themeBlock(theme).match(new RegExp(`--category-${key}:\\s*([^;]+);`))?.[1]?.trim()
    for (const variant of categoryDotMeta.variants) {
      expect(variant.cssHint).toBe(`clair ${raw(':root', variant.name)} · sombre ${raw('.dark', variant.name)}`)
    }
  })

  it('aucune couleur de bloc d’heure n’est plus écrite dans index.css (portée par HourBlock)', () => {
    expect(indexCss).not.toMatch(/\.tp-hours-(booking|absent|entry)\s*\{/)
  })
})
