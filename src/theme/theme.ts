import { registerContrastTheme, type ColorContrast } from './color-contrast.js'

export type ThemeMode = 'auto' | 'light' | 'dark'

/** Text roles with their own font tokens; each falls back to the base font tokens. */
export type FontRole = 'tick' | 'axisLabel' | 'title' | 'legend' | 'tooltip' | 'timeLabel'

export interface FontTokens {
  /** A font-family list usable in CSS and canvas fonts, never `inherit` or `var()`. */
  readonly family: string
  /** Size in CSS pixels. */
  readonly size: number
  readonly weight: string
  /** CSS `font-variant-numeric`, e.g. `tabular-nums` so digits line up. */
  readonly variantNumeric: string
}

export interface ThemeTokens {
  readonly colorContrast?: ColorContrast
  readonly background: string
  readonly foreground: string
  readonly grid: string
  readonly accent: string
  /** The tint drawn over the plot background after the current time, when there is one. */
  readonly futureTint?: FutureTint
  readonly tooltipBackground: string
  readonly tooltipColor: string
  readonly fontFamily: string
  readonly fontSize: number
  /** Fonts per text role, resolved from `--fews-chart-<role>-font-*` and the base tokens. */
  readonly fonts: Readonly<Record<FontRole, FontTokens>>
}

const fontRoles: Readonly<Record<FontRole, string>> = {
  tick: 'tick',
  axisLabel: 'axis-label',
  title: 'title',
  legend: 'legend',
  tooltip: 'tooltip',
  timeLabel: 'time-label',
}

/** Roles whose digits line up by default, so tick and tooltip values align in columns. */
const tabularRoles: ReadonlySet<FontRole> = new Set(['tick', 'tooltip', 'timeLabel'])

function roleDefault(role: FontRole, base: FontTokens): FontTokens {
  const tabular = tabularRoles.has(role) && base.variantNumeric === 'normal'
  if (!tabular && role !== 'timeLabel') return base
  return Object.freeze({
    ...base,
    ...(tabular && { variantNumeric: 'tabular-nums' }),
    // Without a badge, only the weight sets these labels apart from the other texts.
    ...(role === 'timeLabel' && { weight: '600' }),
  })
}

export function roleFonts(base: FontTokens): Readonly<Record<FontRole, FontTokens>> {
  const fonts = Object.fromEntries(
    (Object.keys(fontRoles) as FontRole[]).map((role) => [role, roleDefault(role, base)]),
  )
  return Object.freeze(fonts) as Record<FontRole, FontTokens>
}

const cssWideKeywords = /^(?:inherit|initial|unset|revert|revert-layer)$/i

function parseFontSize(value: string, name: string) {
  const size = Number.parseFloat(value)
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)(?:px)?$/.test(value) || !Number.isFinite(size) || size <= 0) {
    throw new Error(`--fews-chart-${name} must be a positive pixel size.`)
  }
  return size
}

function parseFontWeight(value: string, name: string) {
  const numeric = Number(value)
  const keyword = /^(?:normal|bold|bolder|lighter)$/i.test(value)
  if (!keyword && !(Number.isFinite(numeric) && numeric >= 1 && numeric <= 1000)) {
    throw new Error(`--fews-chart-${name} must be normal, bold, bolder, lighter or 1-1000.`)
  }
  return value
}

function parseVariantNumeric(value: string, name: string) {
  if (typeof CSS !== 'undefined' && !CSS.supports('font-variant-numeric', value)) {
    throw new Error(`--fews-chart-${name} must be a valid font-variant-numeric value.`)
  }
  return value
}

/**
 * Resolves the base font and the font of every role. Font families fall back to the
 * host's computed `font-family`, so a chart uses the page font without any tokens.
 */
function resolveFonts(style: CSSStyleDeclaration, defaults: ThemeTokens) {
  const token = (name: string) => {
    const value = style.getPropertyValue(`--fews-chart-${name}`).trim()
    return cssWideKeywords.test(value) ? '' : value
  }
  const font = (prefix: string, fallback: FontTokens): FontTokens => {
    const size = token(`${prefix}font-size`)
    const weight = token(`${prefix}font-weight`)
    const variant = token(`${prefix}font-variant-numeric`)
    return Object.freeze({
      family: token(`${prefix}font-family`) || fallback.family,
      size: size ? parseFontSize(size, `${prefix}font-size`) : fallback.size,
      weight: weight ? parseFontWeight(weight, `${prefix}font-weight`) : fallback.weight,
      variantNumeric: variant
        ? parseVariantNumeric(variant, `${prefix}font-variant-numeric`)
        : fallback.variantNumeric,
    })
  }
  const hostFamily = cssWideKeywords.test(style.fontFamily) ? '' : style.fontFamily.trim()
  const base = font('', {
    family: hostFamily || defaults.fontFamily,
    size: defaults.fontSize,
    weight: 'normal',
    variantNumeric: 'normal',
  })
  const fonts = Object.fromEntries(
    Object.entries(fontRoles).map(([role, prefix]) => [
      role,
      font(`${prefix}-`, roleDefault(role as FontRole, base)),
    ]),
  ) as Record<FontRole, FontTokens>
  return { base, fonts: Object.freeze(fonts) }
}

/** Canvas `font` shorthand for measuring text in this font. */
export function canvasFont(font: FontTokens, weight = font.weight) {
  return `${weight} ${font.size}px ${font.family}`
}

/** Applies a role font to SVG text (as presentation attributes) or an HTML element. */
export function applyFont(element: SVGElement | HTMLElement, font: FontTokens) {
  if (element instanceof SVGElement) {
    element.setAttribute('font-family', font.family)
    element.setAttribute('font-size', String(font.size))
    element.setAttribute('font-weight', font.weight)
  } else {
    element.style.fontFamily = font.family
    element.style.fontSize = `${font.size}px`
    element.style.fontWeight = font.weight
  }
  element.style.fontVariantNumeric = font.variantNumeric
}

export interface FutureTint {
  readonly color: string
  readonly opacity: number
}

export const FUTURE_TINT_OPACITY = 0.08

const light: ThemeTokens = {
  colorContrast: 'none',
  background: '#ffffff',
  foreground: '#525252',
  grid: '#e5e5e5',
  accent: '#0077bb',
  tooltipBackground: '#fff',
  tooltipColor: '#222',
  fontFamily: 'sans-serif',
  fontSize: 12,
  fonts: roleFonts({ family: 'sans-serif', size: 12, weight: 'normal', variantNumeric: 'normal' }),
}
const dark: ThemeTokens = {
  ...light,
  background: '#0a0a0a',
  foreground: '#a3a3a3',
  grid: '#262626',
  accent: '#66c2ff',
  tooltipBackground: '#000',
  tooltipColor: '#e5e5e5',
}

/** The tokens of a plot without any `--fews-chart-*` variables. */
export function defaultTheme(mode: ThemeMode, prefersDark: boolean): ThemeTokens {
  return mode === 'dark' || (mode === 'auto' && prefersDark) ? dark : light
}

export function resolveTheme(
  element: Element,
  mode: ThemeMode,
  prefersDark: boolean,
  colorContrast: ColorContrast = 'none',
  tinted = false,
): ThemeTokens {
  const defaults = defaultTheme(mode, prefersDark)
  const style = getComputedStyle(element)
  const token = (name: string, fallback: string) =>
    style.getPropertyValue(`--fews-chart-${name}`).trim() || fallback
  const { base, fonts } = resolveFonts(style, defaults)
  const accent = token('accent', defaults.accent)
  const opacity = token('future-tint-opacity', String(FUTURE_TINT_OPACITY))
  const futureTint = tinted
    ? {
        color: token('future-tint', accent),
        opacity: Number.parseFloat(opacity) / (opacity.endsWith('%') ? 100 : 1),
      }
    : undefined
  const tokens: ThemeTokens = Object.freeze({
    colorContrast,
    background: token('background', defaults.background),
    foreground: token('foreground', defaults.foreground),
    grid: token('grid', defaults.grid),
    accent,
    futureTint,
    tooltipBackground: token('tooltip-background', defaults.tooltipBackground),
    tooltipColor: token('tooltip-color', defaults.tooltipColor),
    fontFamily: base.family,
    fontSize: base.size,
    fonts,
  })
  registerContrastTheme(tokens, element)
  return tokens
}

export function watchTheme(observedElement: Element | undefined, changed: () => void): () => void {
  const media = matchMedia('(prefers-color-scheme: dark)')
  media.addEventListener('change', changed)
  const observer = observedElement ? new MutationObserver(changed) : undefined
  if (observedElement) {
    observer?.observe(observedElement, { attributes: true, attributeFilter: ['class', 'style'] })
  }
  return () => {
    media.removeEventListener('change', changed)
    observer?.disconnect()
  }
}
