/** HTML échappé par défaut : seule une valeur `Html` est insérée telle quelle. */
export class Html {
  constructor(readonly value: string) {}
}

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

type Part = Html | Html[] | string | number

const render = (part: Part): string => {
  if (part instanceof Html) return part.value
  if (Array.isArray(part)) return part.map(render).join('')
  return String(part).replace(/[&<>"']/g, (char) => ENTITIES[char])
}

export const html = (strings: TemplateStringsArray, ...parts: Part[]): Html =>
  new Html(strings.reduce((out, text, i) => out + render(parts[i - 1]) + text))
