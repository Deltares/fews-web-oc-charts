import { rgb, type RGBColor } from 'd3-color'
import type { FutureTint, ThemeTokens } from './theme.js'

export type ColorContrast = 'none' | 'auto'

type Channels = readonly [number, number, number]
const contexts = new WeakMap<ThemeTokens, Element>()
const caches = new WeakMap<ThemeTokens, Map<string, string>>()

export function registerContrastTheme(tokens: ThemeTokens, element: Element) {
  contexts.set(tokens, element)
}

function linear(value: number) {
  value /= 255
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
}

function luminance(color: Channels) {
  return 0.2126 * linear(color[0]) + 0.7152 * linear(color[1]) + 0.0722 * linear(color[2])
}

function contrast(color: Channels, background: Channels, alpha: number) {
  const blended = color.map((channel, i) => channel * alpha + background[i] * (1 - alpha))
  const first = luminance([blended[0], blended[1], blended[2]])
  const second = luminance(background)
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05)
}

function parseColor(value: string): RGBColor {
  const color = rgb(value)
  if (![color.r, color.g, color.b].every(Number.isFinite) && color.opacity !== 0) {
    throw new Error(`Cannot adjust contrast for color "${value}".`)
  }
  return color
}

function oklab(color: Channels): Channels {
  const [r, g, b] = color.map(linear)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ]
}

function fromOklab(lightness: number, a: number, b: number): Channels {
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ]
}

function inGamut(color: Channels) {
  return color.every((channel) => channel >= -1e-7 && channel <= 1 + 1e-7)
}

function gamutMap(lightness: number, a: number, b: number): Channels {
  let color = fromOklab(lightness, a, b)
  if (!inGamut(color)) {
    let low = 0
    let high = 1
    // Scaling a and b together reduces OKLCH chroma without rotating the hue.
    for (let i = 0; i < 24; i++) {
      const scale = (low + high) / 2
      if (inGamut(fromOklab(lightness, a * scale, b * scale))) low = scale
      else high = scale
    }
    color = fromOklab(lightness, a * low, b * low)
  }
  const encode = (value: number) =>
    Math.round(255 * (value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055))
  return [encode(color[0]), encode(color[1]), encode(color[2])]
}

const LIGHTNESS_STEPS = 256
const toChannels = (color: RGBColor): Channels => [color.r, color.g, color.b]

/**
 * Adjusts lightness in OKLCH, reducing chroma only to stay within sRGB, until the color reaches
 * the minimum contrast against every background. If no lightness does, the last backgrounds are
 * given up first; the first background always counts.
 */
export function improveColorContrast(
  color: string,
  background: string | readonly string[],
  minimum: number,
): string {
  if (!Number.isFinite(minimum) || minimum < 1 || minimum > 21) {
    throw new RangeError('Minimum color contrast must be between 1 and 21.')
  }
  const source = parseColor(color).clamp()
  if (source.opacity === 0) return color
  const backdrops = [background].flat().map((value) => {
    const backdrop = parseColor(value).clamp()
    if (backdrop.opacity !== 1) {
      throw new Error('Automatic color contrast requires an opaque theme background.')
    }
    return toChannels(backdrop)
  })
  const ratio = (channels: Channels, against: readonly Channels[]) =>
    Math.min(...against.map((backdrop) => contrast(channels, backdrop, source.opacity)))
  const channels = toChannels(source)
  if (ratio(channels, backdrops) >= minimum) return color
  const [lightness, a, b] = oklab(channels)

  /** The nearest passing lightness in the direction of `end` (black or white). */
  function search(end: 0 | 1, against: readonly Channels[]) {
    let failing = lightness
    for (let step = 1; step <= LIGHTNESS_STEPS; step++) {
      let passing = lightness + ((end - lightness) * step) / LIGHTNESS_STEPS
      let result = gamutMap(passing, a, b)
      if (ratio(result, against) < minimum) {
        failing = passing
        continue
      }
      for (let i = 0; i < 20; i++) {
        const middle = (passing + failing) / 2
        const next = gamutMap(middle, a, b)
        if (ratio(next, against) >= minimum) {
          passing = middle
          result = next
        } else failing = middle
      }
      return { result, distance: Math.abs(passing - lightness) }
    }
    return undefined
  }

  const nearest = (against: readonly Channels[]) =>
    [search(0, against), search(1, against)]
      .filter((candidate) => candidate !== undefined)
      .sort((left, right) => left.distance - right.distance)
      .at(0)?.result
  // Transparency can keep every lightness below the target: then black or white is the best.
  const best = () =>
    [gamutMap(0, a, b), gamutMap(1, a, b)].sort(
      (left, right) => ratio(right, backdrops.slice(0, 1)) - ratio(left, backdrops.slice(0, 1)),
    )[0]
  // Give up the last background first, then the second, and the first never.
  const fallbacks = [
    backdrops,
    backdrops.slice(0, -1),
    [backdrops[0], ...backdrops.slice(2)],
    backdrops.slice(0, 1),
  ].filter((subset) => subset.length > 0)
  let adjusted: Channels | undefined
  for (const subset of fallbacks) adjusted ??= nearest(subset)
  const [r, g, blue] = adjusted ?? best()
  return rgb(r, g, blue, source.opacity).formatRgb()
}

const MUTED_OPACITY = 0.75

/** Softer tooltip text, or the tooltip color itself when softening would drop it below 4.5:1. */
export function mutedTooltipColor(tokens: ThemeTokens): string {
  const text = parseColor(resolvedColor(tokens.tooltipColor, tokens)).clamp()
  const background = parseColor(resolvedColor(tokens.tooltipBackground, tokens)).clamp()
  const opacity = text.opacity * MUTED_OPACITY
  return contrast(toChannels(text), toChannels(background), opacity) >= 4.5
    ? rgb(text.r, text.g, text.b, opacity).formatRgb()
    : tokens.tooltipColor
}

/** White text on a colored background, or black when that reads better. */
export function readableTextColor(background: string, tokens: ThemeTokens): string {
  const { r, g, b } = parseColor(resolvedColor(background, tokens)).clamp()
  const against: Channels = [r, g, b]
  const white = contrast([255, 255, 255], against, 1)
  return white >= 4.5 || white >= contrast([0, 0, 0], against, 1) ? '#fff' : '#000'
}

function resolvedColor(value: string, tokens: ThemeTokens): string {
  if (
    value.toLowerCase() === 'currentcolor' &&
    tokens.foreground.toLowerCase() !== 'currentcolor'
  ) {
    return resolvedColor(tokens.foreground, tokens)
  }
  const parsed = rgb(value)
  if ([parsed.r, parsed.g, parsed.b].every(Number.isFinite) || parsed.opacity === 0) return value
  const element = contexts.get(tokens)
  if (!element) throw new Error(`Cannot resolve theme color "${value}" without a plot host.`)
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  const probe = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
  probe.style.fill = value
  if (!probe.style.fill) throw new Error(`Cannot adjust contrast for color "${value}".`)
  svg.style.color = tokens.foreground
  svg.style.display = 'none'
  svg.append(probe)
  element.append(svg)
  try {
    const computed = getComputedStyle(probe).fill
    const color = rgb(computed)
    if ([color.r, color.g, color.b].every(Number.isFinite) || color.opacity === 0) return computed
    // Canvas converts modern CSS colors (including OKLCH) to sRGB.
    const context = document.createElement('canvas').getContext('2d')
    if (!context) throw new Error('Automatic color contrast requires a 2D rendering context.')
    context.fillStyle = computed
    context.fillRect(0, 0, 1, 1)
    const [r, g, b, alpha] = context.getImageData(0, 0, 1, 1).data
    return rgb(r, g, b, alpha / 255).formatRgb()
  } finally {
    svg.remove()
  }
}

/**
 * What a color is used for. A `mark` is drawn on the plot and repeated as a symbol in tooltips and
 * labels, `text` is a label on the tooltip background, and `plotText` is text on the plot itself.
 */
export type ColorRole = 'mark' | 'text' | 'plotText'

/** The color of a tint over an opaque background. */
function blendTint(under: Channels, tint: FutureTint, tokens: ThemeTokens): Channels | undefined {
  if (/^url\(|^none$/i.test(tint.color.trim()) || !Number.isFinite(tint.opacity)) return undefined
  const over = parseColor(resolvedColor(tint.color, tokens)).clamp()
  const opacity = Math.max(0, Math.min(1, tint.opacity)) * over.opacity
  const [r, g, b] = toChannels(over).map(
    (channel, i) => channel * opacity + under[i] * (1 - opacity),
  )
  return [r, g, b]
}

/** What is behind an unpainted, translucent or gradient plot is unknown. */
function opaqueBackground(tokens: ThemeTokens): string | undefined {
  if (/^none$|^url\(/i.test(tokens.background.trim())) return undefined
  const plot = resolvedColor(tokens.background, tokens)
  return parseColor(plot).opacity === 1 ? plot : undefined
}

/** The nearest shade of a color that is readable as text on the plot, with and without the tint. */
export function readableOnPlot(color: string, tokens: ThemeTokens, tint?: FutureTint): string {
  const plot = opaqueBackground(tokens)
  if (!plot) return color
  const tinted = tint && blendTint(toChannels(parseColor(plot)), tint, tokens)
  const backgrounds = [plot, ...(tinted ? [rgb(...tinted).formatRgb()] : [])]
  return improveColorContrast(resolvedColor(color, tokens), backgrounds, 4.5)
}

/**
 * The plot background under the tint of the future, when that is the harder one to be seen on: a
 * tint that lightens a dark plot. Light plots keep their colors.
 */
function tintedBackground(plot: string, tokens: ThemeTokens): string | undefined {
  const tint = tokens.futureTint
  const under = toChannels(parseColor(plot))
  const blended = tint && blendTint(under, tint, tokens)
  if (!blended) return undefined
  const [r, g, b] = blended.map(Math.ceil)
  const dark = contrast([255, 255, 255], under, 1) > contrast([0, 0, 0], under, 1)
  const lighter = luminance([r, g, b]) > luminance(under)
  return dark && lighter ? rgb(r, g, b).formatRgb() : undefined
}

/** The backgrounds a role is seen on, most important first. */
function backgroundsFor(role: ColorRole, tokens: ThemeTokens): string[] {
  const tooltip = resolvedColor(tokens.tooltipBackground, tokens)
  if (role === 'text') return [tooltip]
  const plot = opaqueBackground(tokens)
  // Only the tooltip can be compared.
  if (!plot) return [tooltip]
  const tinted = tintedBackground(plot, tokens)
  return [...new Set([plot, tooltip, ...(tinted ? [tinted] : [])])]
}

export function resolveMarkColor(
  color: string,
  tokens: ThemeTokens,
  role: ColorRole = 'mark',
): string {
  return tokens.colorContrast === 'auto' ? contrastingColor(color, tokens, role) : color
}

/** The color, or the nearest shade of it that stands out enough, whatever the plot is set to. */
export function contrastingColor(
  color: string,
  tokens: ThemeTokens,
  role: ColorRole = 'mark',
): string {
  if (/^(?:none|context-fill|context-stroke)$|^url\(/i.test(color.trim())) return color
  let cache = caches.get(tokens)
  if (!cache) {
    cache = new Map()
    caches.set(tokens, cache)
  }
  const key = JSON.stringify([color, role])
  let result = cache.get(key)
  if (result === undefined) {
    result = improveColorContrast(
      resolvedColor(color, tokens),
      backgroundsFor(role, tokens),
      role === 'mark' ? 3 : 4.5,
    )
    cache.set(key, result)
  }
  return result
}
