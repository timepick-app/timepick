import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// ============================================================================
// Cercle d'un bouton radio NON COCHÉ : contraste CALCULÉ depuis les classes
// réelles de `radio-group.tsx` et les jetons de `index.css`, dans les deux
// thèmes. Actif, il atteint le seuil des composants d'interface (WCAG 1.4.11,
// 3:1 ; ancien `border-input` : 1,27:1). Désactivé (revue de la maquette du
// 2026-12-04), il reste visible (ancien `border-input` atténué deux fois :
// 1,06:1).
// ============================================================================

const indexCss = readFileSync(resolve(import.meta.dirname, '..', '..', '..', 'index.css'), 'utf8')
const radioSource = readFileSync(resolve(import.meta.dirname, '..', 'radio-group.tsx'), 'utf8')
const checkboxSource = readFileSync(resolve(import.meta.dirname, '..', 'checkbox.tsx'), 'utf8')

function srgbToLinear(channel: number): number {
  const c = channel / 255
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

type Rgb = [number, number, number]

const luminance = ([r, g, b]: Rgb) => 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b)

function contrastRatio(a: Rgb, b: Rgb): number {
  const [la, lb] = [luminance(a), luminance(b)]
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

/** Jeton shadcn `H S% L%` → RVB. */
function hslToRgb(token: string): Rgb {
  const [h, s, l] = token.split(/\s+/).map((part) => Number.parseFloat(part))
  const sat = s / 100
  const light = l / 100
  const k = (n: number) => (n + h / 30) % 12
  const a = sat * Math.min(light, 1 - light)
  const f = (n: number) => light - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))
  return [f(0) * 255, f(8) * 255, f(4) * 255]
}

const composite = (fg: Rgb, alpha: number, bg: Rgb): Rgb => fg.map((c, i) => c * alpha + bg[i] * (1 - alpha)) as Rgb

const themes = {
  clair: indexCss.match(/:root\s*\{([^{}]*)\}/)?.[1] ?? '',
  sombre: indexCss.match(/\.dark\s*\{([^{}]*)\}/)?.[1] ?? '',
}

function token(block: string, name: string): Rgb {
  const value = block.match(new RegExp(`--${name}:\\s*([^;]+);`))?.[1]?.trim()
  if (!value) throw new Error(`jeton --${name} introuvable`)
  return hslToRgb(value)
}

/** Classe de bordure de l'item hors variantes ; sous `disabled:`, celle qui la remplace, sinon la même. */
function borderToken(prefix: '' | 'disabled:'): string {
  const match = radioSource.match(new RegExp(`(?:^|[\\s"])${prefix}border-([a-z-]+)(?=[\\s"])`))
  if (match) return match[1]
  if (prefix) return borderToken('')
  throw new Error('aucune classe border-* dans radio-group.tsx')
}

function disabledOpacity(): number {
  const match = radioSource.match(/disabled:opacity-(\d+)/)
  return match ? Number(match[1]) / 100 : 1
}

describe('RadioGroupItem : cercle non coché visible (contraste calculé)', () => {
  it.each(Object.entries(themes))('thème %s : actif au moins 3:1, désactivé au moins 1,9:1', (_name, block) => {
    const background = token(block, 'background')
    const enabled = contrastRatio(token(block, borderToken('')), background)
    const disabled = contrastRatio(composite(token(block, borderToken('disabled:')), disabledOpacity(), background), background)

    expect(enabled).toBeGreaterThanOrEqual(3)
    expect(disabled).toBeGreaterThanOrEqual(1.9)
  })
})

describe('Checkbox : case non cochée visible (contraste calculé)', () => {
  const border = checkboxSource.match(/(?:^|[\s"])border-([a-z-]+)(?=[\s"])/)?.[1]
  it.each(Object.entries(themes))('thème %s : bord au moins 3:1 (WCAG 1.4.11)', (_name, block) => {
    if (!border) throw new Error('aucune classe border-* dans checkbox.tsx')
    expect(contrastRatio(token(block, border), token(block, 'background'))).toBeGreaterThanOrEqual(3)
  })
})
