import { validateKeys } from '../../core/validation.js'

/** A font file that goes into the image. The page must use the font too, as it measures the text. */
export interface PlotImageFont {
  /** The family name, as in the `font-family` of the page. */
  family: string
  /** The font file (WOFF2, WOFF, TrueType or OpenType), or a URL that the page may fetch. */
  source: string | Blob
  /** As in `@font-face`: a weight, or a range such as `100 900`. Defaults to `normal`. */
  weight?: string | number
  /** As in `@font-face`. Defaults to `normal`. */
  style?: string
}

export function validateFonts(fonts: readonly PlotImageFont[]) {
  if (!Array.isArray(fonts)) throw new TypeError('plotImage.fonts must be an array.')
  for (const font of fonts as readonly PlotImageFont[]) {
    validateKeys(font, ['family', 'source', 'weight', 'style'], 'plotImage.fonts')
    if (typeof font.family !== 'string' || !font.family.trim()) {
      throw new TypeError('plotImage.fonts: family must be a non-empty string.')
    }
    if (typeof font.source !== 'string' && !(font.source instanceof Blob)) {
      throw new TypeError('plotImage.fonts: source must be a URL or a Blob.')
    }
  }
}

const familyKey = (family: string) =>
  family
    .trim()
    .replace(/^(["'])(.*)\1$/, '$2')
    .toLowerCase()

/** The families in a `font-family` list; a comma can be part of a quoted name. */
const familyList = (families: string) => families.match(/(?:"[^"]*"|'[^']*'|[^,"'])+/g) ?? []

/**
 * An image cannot use the web fonts of the page: it is drawn as a document of its own. This leaves
 * those out of a `font-family` list, except the `embedded` ones, so that the text is measured in
 * the font it will be drawn in.
 */
export function imageFontFamilies(embedded: readonly PlotImageFont[]) {
  const unavailable = new Set(Array.from(document.fonts, ({ family }) => familyKey(family)))
  for (const { family } of embedded) unavailable.delete(familyKey(family))
  const results = new Map<string, string>()
  return (families: string) => {
    let result = results.get(families)
    if (result === undefined) {
      const usable = familyList(families).filter((family) => !unavailable.has(familyKey(family)))
      result =
        usable
          .map((family) => family.trim())
          .filter(Boolean)
          .join(', ') || 'sans-serif'
      results.set(families, result)
    }
    return result
  }
}

function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error ?? new Error('Cannot read the font file.'))
    reader.readAsDataURL(blob)
  })
}

async function fontSource({ family, source }: PlotImageFont): Promise<string> {
  if (typeof source !== 'string') return dataUrl(source)
  // A page that restricts its connections cannot fetch these, and does not need to.
  if (source.startsWith('data:')) return source
  try {
    const response = await fetch(source)
    if (!response.ok) throw new Error(`The server answered with status ${response.status}.`)
    return await dataUrl(await response.blob())
  } catch (cause) {
    throw new Error(`Cannot load the font "${family}" for the plot image.`, { cause })
  }
}

/** The `@font-face` rules for the fonts, with the files in them. */
export async function fontFaceRules(fonts: readonly PlotImageFont[]): Promise<string> {
  const rules = await Promise.all(
    fonts.map(async (font) => {
      const source = await fontSource(font)
      return (
        `@font-face{font-family:${JSON.stringify(font.family)};` +
        `font-weight:${font.weight ?? 'normal'};font-style:${font.style ?? 'normal'};` +
        `src:url(${JSON.stringify(source)})}`
      )
    }),
  )
  return rules.join('')
}
