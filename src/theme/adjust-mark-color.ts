import { validateKeys } from '../core/validation.js'
import { registerContrastTheme, resolveMarkColor, type ColorContrast } from './color-contrast.js'
import { defaultTheme, FUTURE_TINT_OPACITY, type ThemeMode } from './theme.js'

/** The settings of the plot whose mark color is wanted. */
export interface MarkColorContext {
  /**
   * The plot background, as in `--fews-chart-background`. An empty string is the default
   * background of the theme, like an unset variable.
   */
  background: string
  /** As in `--fews-chart-tooltip-background`. Defaults to the tooltip background of the theme. */
  tooltipBackground?: string
  /** The `theme` of the plot, for the default backgrounds. Defaults to `auto`, like the plot. */
  theme?: ThemeMode
  /** Defaults to `auto`. With `none` the color is returned unchanged, as in the plot. */
  colorContrast?: ColorContrast
  /**
   * For a plot with `currentTime({ futureTint: true })`. `color` is the value of
   * `--fews-chart-future-tint`, or else of `--fews-chart-accent`, and `opacity` that of
   * `--fews-chart-future-tint-opacity`. Both default as in the plot.
   */
  futureTint?: { color?: string; opacity?: number }
}

const contextKeys = ['background', 'tooltipBackground', 'theme', 'colorContrast', 'futureTint']

/** Keywords for colors of the operating system or browser, including the deprecated ones. */
const systemColors =
  'AccentColor|AccentColorText|ActiveText|ButtonBorder|ButtonFace|ButtonText|Canvas|CanvasText|' +
  'Field|FieldText|GrayText|Highlight|HighlightText|LinkText|Mark|MarkText|SelectedItem|' +
  'SelectedItemText|VisitedText|ActiveBorder|ActiveCaption|AppWorkspace|Background|' +
  'ButtonHighlight|ButtonShadow|CaptionText|InactiveBorder|InactiveCaption|InactiveCaptionText|' +
  'InfoBackground|InfoText|Menu|MenuText|Scrollbar|ThreeDDarkShadow|ThreeDFace|ThreeDHighlight|' +
  'ThreeDLightShadow|ThreeDShadow|Window|WindowFrame|WindowText'

/**
 * Values that mean something else, or nothing, outside the element they are used on. System colors
 * and `light-dark()` follow the `color-scheme` of that element, which can differ from the theme.
 */
const contextual = new RegExp(
  String.raw`\bvar\(|\blight-dark\(|\b(?:currentcolor|${systemColors})\b|` +
    String.raw`^\s*(?:inherit|initial|unset|revert|revert-layer)\s*$`,
  'i',
)
const paintServer = /^url\(/i

const MAX_RESULTS = 1000
const results = new Map<string, string>()

function requireStandalone(value: string, name: string) {
  if (typeof value !== 'string') throw new TypeError(`adjustMarkColor: ${name} must be a string.`)
  // A gradient or pattern is not adjusted, whatever its id is.
  if (!paintServer.test(value.trim()) && contextual.test(value)) {
    throw new Error(
      `adjustMarkColor: ${name} "${value}" depends on an element. Pass its computed color.`,
    )
  }
}

/**
 * The color that a mark of color `color` gets in a plot with `colorContrast: 'auto'`, for use
 * outside a plot, such as in a table or a legend of the application.
 */
export function adjustMarkColor(color: string, context: MarkColorContext): string {
  validateKeys(context, contextKeys, 'adjustMarkColor')
  const { background, tooltipBackground, theme = 'auto', colorContrast = 'auto' } = context
  if (!['auto', 'light', 'dark'].includes(theme)) {
    throw new Error('adjustMarkColor: theme must be auto, light or dark.')
  }
  if (!['none', 'auto'].includes(colorContrast)) {
    throw new Error('adjustMarkColor: colorContrast must be none or auto.')
  }
  if (typeof background !== 'string') {
    throw new TypeError('adjustMarkColor: background must be a string.')
  }
  const { futureTint } = context
  if (futureTint !== undefined) validateKeys(futureTint, ['color', 'opacity'], 'futureTint')
  if (colorContrast === 'none') return color
  requireStandalone(color, 'color')
  requireStandalone(background, 'background')
  if (tooltipBackground !== undefined) requireStandalone(tooltipBackground, 'tooltipBackground')
  if (futureTint?.color !== undefined) requireStandalone(futureTint.color, 'futureTint.color')

  const prefersDark = theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches
  const defaults = defaultTheme(theme, prefersDark)
  const tokens = {
    ...defaults,
    colorContrast,
    futureTint: futureTint && {
      color: futureTint.color?.trim() || defaults.accent,
      opacity: futureTint.opacity ?? FUTURE_TINT_OPACITY,
    },
    background: background.trim() || defaults.background,
    tooltipBackground: tooltipBackground?.trim() || defaults.tooltipBackground,
  }
  // The key holds the resolved backgrounds, so `auto` follows a change of the system theme.
  const key = JSON.stringify([
    color,
    tokens.background,
    tokens.tooltipBackground,
    tokens.futureTint,
  ])
  let result = results.get(key)
  if (result === undefined) {
    // Only converts modern color notations; nothing is read from this element. Plain colors do
    // not need it, so they also work without a document.
    if (typeof document !== 'undefined') registerContrastTheme(tokens, document.documentElement)
    result = resolveMarkColor(color, tokens)
    if (results.size >= MAX_RESULTS) results.delete(results.keys().next().value!)
    results.set(key, result)
  }
  return result
}
