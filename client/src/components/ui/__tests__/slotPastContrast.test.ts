import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// ============================================================================
// Créneau passé des calendriers public et admin (`.slot-past`) : le texte doit
// rester lisible. Contraste CALCULÉ depuis la règle d'index.css (voile de la
// carte peint au-dessus du fond du créneau, texte à l'encre) et les jetons
// `--slot-*` du thème clair. Avant correction : opacité 0,45 sur tout
// l'événement, texte blanc perçu à 1,65:1.
// ============================================================================

const AA_TEXT = 4.5

const indexCss = readFileSync(resolve(import.meta.dirname, '..', '..', '..', 'index.css'), 'utf8')
const lightTheme = indexCss.match(/:root\s*\{([^{}]*)\}/)?.[1] ?? ''

type Rgb = [number, number, number]

function srgbToLinear(channel: number): number {
  const c = channel / 255
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

const luminance = ([r, g, b]: Rgb) => 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b)

function contrastRatio(a: Rgb, b: Rgb): number {
  const [la, lb] = [luminance(a), luminance(b)]
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

function hslToRgb(value: string): Rgb {
  const [h, s, l] = value.split(/\s+/).map((part) => Number.parseFloat(part))
  const sat = s / 100
  const light = l / 100
  const k = (n: number) => (n + h / 30) % 12
  const a = sat * Math.min(light, 1 - light)
  const f = (n: number) => light - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))
  return [f(0) * 255, f(8) * 255, f(4) * 255]
}

function token(name: string): Rgb {
  const value = lightTheme.match(new RegExp(`--${name}:\\s*([^;]+);`))?.[1]?.trim()
  if (!value) throw new Error(`jeton --${name} introuvable`)
  return hslToRgb(value)
}

const composite = (fg: Rgb, alpha: number, bg: Rgb): Rgb => fg.map((c, i) => c * alpha + bg[i] * (1 - alpha)) as Rgb

/** Règle du créneau passé : voile `hsl(var(--card) / α)` et couleur du texte. */
function pastRule(): { veil: number; text: string } {
  const rule = indexCss.match(/\.tp-calendar \.fc-event\.slot-past:not\(\.slot-cancelled\)\s*\{([^}]*)\}/)?.[1]
  if (!rule) throw new Error('règle .slot-past absente d’index.css')
  const veil = rule.match(/linear-gradient\(hsl\(var\(--card\) \/ ([\d.]+)\)/)?.[1]
  const text = rule.match(/\bcolor:\s*hsl\(var\(--([\w-]+)\)\);/)?.[1]
  if (!veil || !text) throw new Error('voile ou couleur de texte introuvable dans .slot-past')
  expect(rule).not.toMatch(/opacity/)
  return { veil: Number(veil), text }
}

describe('créneau passé : texte lisible sur le fond voilé, aucune opacité sur le texte', () => {
  const { veil, text } = pastRule()
  it.each(['slot-available', 'slot-partial', 'slot-full'])('texte sur un créneau passé %s ≥ 4,5:1', (slot) => {
    const background = composite(token('card'), veil, token(slot))
    expect(contrastRatio(token(text), background)).toBeGreaterThanOrEqual(AA_TEXT)
  })
})
