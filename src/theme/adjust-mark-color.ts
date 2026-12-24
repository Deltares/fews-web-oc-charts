import { validateKeys } from '../core/validation.js'
import { registerContrastTheme, resolveMarkColor, type ColorContrast } from './color-contrast.js'
import { defaultTheme, type ThemeMode } from './theme.js'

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
}

const contextKeys = ['background', 'tooltipBackground', 'theme', 'colorContrast']

/** Values that mean something else, or nothing, outside the element they are used on. */
const contextual = /\bvar\(|\bcurrentcolor\b|^(?:inherit|initial|unset|revert|revert-layer)$/i

function requireStandalone(value: string, name: string) {
  if (typeof value !== 'string') throw new TypeError(`adjustMarkColor: ${name} must be a string.`)
  if (contextual.test(value.trim())) {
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
  if (colorContrast === 'none') return color
  requireStandalone(color, 'color')
  requireStandalone(background, 'background')
  if (tooltipBackground !== undefined) requireStandalone(tooltipBackground, 'tooltipBackground')

  const defaults = defaultTheme(theme, matchMedia('(prefers-color-scheme: dark)').matches)
  const tokens = {
    ...defaults,
    colorContrast,
    background: background.trim() || defaults.background,
    tooltipBackground: tooltipBackground?.trim() || defaults.tooltipBackground,
  }
  // Only converts modern color notations; nothing is read from this element.
  registerContrastTheme(tokens, document.documentElement)
  return resolveMarkColor(color, tokens)
}
