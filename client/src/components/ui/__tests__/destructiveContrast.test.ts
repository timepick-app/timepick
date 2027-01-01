import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import colors from 'tailwindcss/colors'
import { bannerVariants } from '@/components/ui/banner'
import { buttonVariants } from '@/components/ui/button'

// ============================================================================
// Jeton `--destructive` du thème clair : contraste CALCULÉ depuis index.css
// pour chacun de ses usages de texte, jamais apprécié sur une capture.
// Avant correction : red-500 (#ef4444), 3,76:1 sur blanc pour les messages
// d'erreur de champ (text-xs) — sous le seuil AA 4,5:1.
// ============================================================================

/** WCAG 1.4.3 — texte normal (les messages d'erreur sont en 12 px). */
const AA_TEXT_RATIO = 4.5
/** WCAG 1.4.11 — icône porteuse de sens. */
const AA_ICON_RATIO = 3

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

/** Jeton shadcn `H S% L%` → RVB. */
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

const WHITE: Rgb = [255, 255, 255]

/** Couleur rouge portée par l'utilitaire `<prefix>-red-<teinte>` d'une liste de classes. */
function redOf(classes: string, prefix: string): Rgb {
  const start = `${prefix}-red-`
  const shade = classes.split(/\s+/).find((c) => c.startsWith(start))?.slice(start.length)
  const hex = shade && (colors.red as Record<string, string>)[shade]
  if (!hex) throw new Error(`classe ${start}* introuvable`)
  return [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)) as Rgb
}

describe('Banner destructive et son bouton outline-destructive', () => {
  const banner = bannerVariants({ variant: 'destructive' })
  const button = buttonVariants({ variant: 'outline-destructive' })

  it.each([
    ['clair', ''],
    ['sombre', 'dark:'],
  ])('texte et icône lisibles sur le fond, thème %s', (_theme, theme) => {
    const background = redOf(banner, `${theme}bg`)
    expect(contrastRatio(redOf(banner, `${theme}text`), background)).toBeGreaterThanOrEqual(AA_TEXT_RATIO)
    expect(contrastRatio(redOf(banner, '[&>svg]:text'), background)).toBeGreaterThanOrEqual(AA_ICON_RATIO)
  })

  it('libellé du bouton lisible au repos et au survol, survol distinct du fond', () => {
    const background = redOf(banner, 'bg')
    const hover = redOf(button, 'hover:bg')
    expect(contrastRatio(redOf(button, 'text'), background)).toBeGreaterThanOrEqual(AA_TEXT_RATIO)
    expect(contrastRatio(redOf(button, 'hover:text'), hover)).toBeGreaterThanOrEqual(AA_TEXT_RATIO)
    expect(hover).not.toEqual(background)
  })
})

describe('--destructive (thème clair) : texte lisible sur chacun de ses fonds réels', () => {
  const destructive = token('destructive')
  const background = token('background')

  it('message d’erreur `text-destructive` sur le fond de page', () => {
    expect(contrastRatio(destructive, background)).toBeGreaterThanOrEqual(AA_TEXT_RATIO)
  })

  it.each([5, 10])('`text-destructive` sur un encart `bg-destructive/%i`', (percent) => {
    expect(contrastRatio(destructive, composite(destructive, percent / 100, background))).toBeGreaterThanOrEqual(AA_TEXT_RATIO)
  })

  it('libellé `text-destructive-foreground` d’un bouton `bg-destructive`', () => {
    expect(contrastRatio(token('destructive-foreground'), destructive)).toBeGreaterThanOrEqual(AA_TEXT_RATIO)
  })

  it('numéro blanc de la pastille « aujourd’hui » du calendrier', () => {
    expect(contrastRatio(WHITE, destructive)).toBeGreaterThanOrEqual(AA_TEXT_RATIO)
  })
})
