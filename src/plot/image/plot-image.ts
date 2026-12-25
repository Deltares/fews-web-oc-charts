import { validateKeys } from '../../core/validation.js'
import { reactive, settle } from '../../core/runtime.js'
import { createTextMeasurer } from '../../layout/layout.js'
import { defaultTheme } from '../../theme/theme.js'
import { createImagePlot, type Plot, type PolarPlot, type SkewTPlot } from '../create-plot.js'
import type { LegendEntry } from '../plugins/legend/legend.js'
import { svgElement, svgNamespace } from '../rendering/svg.js'
import {
  fontFaceRules,
  imageFontFamilies,
  validateFonts,
  type PlotImageFont,
} from './image-fonts.js'
import { renderHeader, type PlotImageLegendItem } from './image-header.js'
import { rasterize } from './rasterize.js'
import { appendStandalone, xmlText } from './standalone-svg.js'

/** The legend of an image, or a function that makes it from the entries of the plot. */
export type PlotImageLegend =
  | boolean
  | readonly PlotImageLegendItem[]
  | ((entries: readonly LegendEntry[]) => readonly PlotImageLegendItem[])

export interface PlotImageOptions {
  /** Width of the whole image in CSS pixels. Defaults to room for the plot at its own width. */
  width?: number
  /**
   * Height of the whole image in CSS pixels. Defaults to room for the plot at its own height. The
   * image becomes higher when the texts above the plot leave it less than 120 pixels.
   */
  height?: number
  /** The colors of the image, whatever the page has. Defaults to `light`. */
  theme?: 'light' | 'dark'
  /** Color of the image around the plot. Defaults to white, or almost black for a dark image. */
  background?: string
  /**
   * CSS variables for this image, such as `--fews-chart-accent`, or a variable of the application
   * that is used as a color. The image starts with the `--fews-chart-*` colors of the page when
   * the plot already has this theme, and with the defaults of the library otherwise.
   */
  variables?: Readonly<Record<string, string>>
  /** Title above the plot; long titles wrap. Defaults to the title of the plot. */
  title?: string
  /** Lines of text below the title, for example where and when the data is from. */
  lines?: readonly string[]
  /**
   * Legend above the plot: `true`, the default, lists the visible marks that have a label. The
   * entries given to a function have the colors of the image, and include hidden marks.
   */
  legend?: PlotImageLegend
  /** Unit or other caption directly above the plot, on the left. */
  unit?: string
  /** Whether to draw the selection of `crossSectionSelect()` with its labels. Default `true`. */
  crossSection?: boolean
  /** Fonts to put in the image. Without them, web fonts are replaced by the next font. */
  fonts?: readonly PlotImageFont[]
}

export interface PlotPngOptions extends PlotImageOptions {
  /** Pixels of the PNG per CSS pixel; at most what the browser can draw. Defaults to 2. */
  scale?: number
}

const PADDING = 12
const MIN_PLOT_HEIGHT = 120
/** For a plot that has no size, such as in a tab that has not been shown yet. */
const FALLBACK_SIZE = { width: 800, height: 400 }

const optionKeys = [
  'width',
  'height',
  'theme',
  'background',
  'variables',
  'title',
  'lines',
  'legend',
  'unit',
  'crossSection',
  'fonts',
]

function validateSize(value: number | undefined, name: string) {
  if (value !== undefined && !(Number.isFinite(value) && value >= 1)) {
    throw new RangeError(`plotImage.${name} must be a finite number of at least 1.`)
  }
}

function validateText(options: PlotImageOptions) {
  for (const key of ['title', 'unit', 'background'] as const) {
    if (options[key] !== undefined && typeof options[key] !== 'string') {
      throw new TypeError(`plotImage.${key} must be a string.`)
    }
  }
  if (options.background !== undefined && !CSS.supports('color', options.background)) {
    throw new TypeError(`plotImage.background "${options.background}" is not a color.`)
  }
  const { lines = [] } = options
  if (!Array.isArray(lines) || lines.some((line) => typeof line !== 'string')) {
    throw new TypeError('plotImage.lines must be an array of strings.')
  }
}

function validateOptions(options: PlotImageOptions) {
  validateKeys(options, optionKeys, 'plotImage')
  validateSize(options.width, 'width')
  validateSize(options.height, 'height')
  validateText(options)
  if (options.theme !== undefined && options.theme !== 'light' && options.theme !== 'dark') {
    throw new TypeError('plotImage.theme must be light or dark.')
  }
  if (options.crossSection !== undefined && typeof options.crossSection !== 'boolean') {
    throw new TypeError('plotImage.crossSection must be boolean.')
  }
  for (const name of Object.keys(options.variables ?? {})) {
    if (!name.startsWith('--')) {
      throw new TypeError(`plotImage.variables: "${name}" must start with "--".`)
    }
  }
  if (options.fonts) validateFonts(options.fonts)
}

/** The visible series and layers. Those of a group or a mark with layers get its name in front. */
function visibleItems(entries: readonly LegendEntry[], prefix = ''): PlotImageLegendItem[] {
  return entries.flatMap(({ label, symbol, visibility, children }) => {
    if (visibility === 'hidden') return []
    const name = `${prefix}${label}`
    return children.length ? visibleItems(children, `${name}: `) : [{ label: name, symbol }]
  })
}

function legendItems(legend: PlotImageLegend, entries: readonly LegendEntry[]) {
  if (typeof legend === 'boolean') return legend ? visibleItems(entries) : []
  const items = typeof legend === 'function' ? legend(entries) : legend
  if (!Array.isArray(items) || items.some((item) => typeof item?.label !== 'string')) {
    throw new TypeError('plotImage.legend must have entries with a label.')
  }
  return items as readonly PlotImageLegendItem[]
}

const colorVariables = [
  'background',
  'foreground',
  'grid',
  'accent',
  'future-tint',
  'future-tint-opacity',
  'time-marker-color',
  'tooltip-background',
  'tooltip-color',
].map((name) => `--fews-chart-${name}`)

const fontRoles = ['', 'tick-', 'axis-label-', 'title-', 'legend-', 'tooltip-']

/**
 * The element that the drawing for the image is made in. It has the styles of the plot, but takes
 * no room, and it is gone before the browser paints.
 */
function createStage(
  plot: Plot,
  theme: 'light' | 'dark',
  variables: Readonly<Record<string, string>>,
  fontFamily: (families: string) => string,
) {
  const parent = plot.element.parentElement
  // Text has no width inside an element that is not displayed.
  const container = parent?.getClientRects().length ? parent : document.body
  const inherited = getComputedStyle(parent ?? document.body)
  const stage = document.createElement('div')
  stage.setAttribute('aria-hidden', 'true')
  Object.assign(stage.style, {
    position: 'fixed',
    top: '0',
    left: '0',
    pointerEvents: 'none',
    colorScheme: theme,
    direction: 'ltr',
    fontFamily: fontFamily(inherited.fontFamily),
    fontStyle: 'normal',
    letterSpacing: 'normal',
    wordSpacing: 'normal',
    textTransform: 'none',
  })
  for (const role of fontRoles) {
    // There is no presentation attribute for this, so the text must not be measured with it.
    stage.style.setProperty(`--fews-chart-${role}font-variant-numeric`, 'normal')
    const name = `--fews-chart-${role}font-family`
    const value = inherited.getPropertyValue(name).trim()
    if (value) stage.style.setProperty(name, fontFamily(value))
  }
  const mode = plot.options.get().resolved.theme
  const prefersDark = matchMedia('(prefers-color-scheme: dark)').matches
  const isDark = mode === 'dark' || (mode === 'auto' && prefersDark)
  if (isDark !== (theme === 'dark')) {
    for (const name of colorVariables) stage.style.setProperty(name, 'initial')
  }
  for (const [name, value] of Object.entries(variables)) stage.style.setProperty(name, value)
  container.append(stage)
  return stage
}

interface PlotImage {
  readonly root: SVGSVGElement
  readonly width: number
  readonly height: number
  /** The `@font-face` rules of the fonts in the image. */
  readonly fontFaces?: string
}

/** Makes the drawing in one go, so nothing can change meanwhile and nothing of it is painted. */
function drawImage(plot: Plot, options: PlotImageOptions): PlotImage {
  const { theme = 'light', variables = {}, legend = true, crossSection = true } = options
  const { fonts = [], lines = [], unit = '' } = options
  const { title = plot.options.get().resolved.title } = options
  // Drawings that are still to be done must not be mistaken for those of this image.
  settle()
  const fontFamily = imageFontFamilies(fonts)
  const stage = createStage(plot, theme, variables, fontFamily)
  let image: Plot | undefined
  try {
    const errors: unknown[] = []
    image = createImagePlot(stage, plot, { theme, crossSection })
    const tokens = image.theme.get()
    const shown = plot.size.get()
    const plotSize = shown.width > 0 && shown.height > 0 ? shown : FALLBACK_SIZE
    const width = options.width ?? plotSize.width + 2 * PADDING
    const padding = Math.min(PADDING, width / 20)
    const innerWidth = width - 2 * padding

    const header = svgElement('svg')
    header.style.color = tokens.foreground
    stage.append(header)
    const top = renderHeader(
      header,
      { title, lines, unit, legend: legendItems(legend, image.legend.entries.get()) },
      { x: padding, y: padding, width: innerWidth },
      tokens,
      createTextMeasurer(),
    )
    const wanted = options.height ?? top + plotSize.height + padding
    const plotHeight = Math.max(
      wanted - top - padding,
      Math.min(wanted - 2 * padding, MIN_PLOT_HEIGHT),
      1,
    )
    const height = top + plotHeight + padding
    image.update({ width: innerWidth, height: plotHeight })
    settle((error) => errors.push(error))
    if (errors.length) throw new Error('Cannot draw the plot image.', { cause: errors[0] })

    // An inert document, so that a policy of the page against inline styles does not apply to it.
    const { documentElement } = document.implementation.createDocument(svgNamespace, 'svg')
    const root = documentElement as Element as SVGSVGElement
    root.setAttribute('viewBox', `0 0 ${width} ${height}`)
    root.setAttribute('role', 'img')
    if (title) root.setAttribute('aria-label', xmlText(title))
    const background = root.ownerDocument.createElementNS(svgNamespace, 'rect')
    background.setAttribute('width', String(width))
    background.setAttribute('height', String(height))
    background.setAttribute('fill', options.background ?? defaultTheme(theme, false).background)
    root.append(background)
    image.element.setAttribute('x', String(padding))
    image.element.setAttribute('y', String(top))
    appendStandalone(root, [header, image.element], { fontFamily })
    return { root, width, height }
  } finally {
    image?.destroy()
    stage.remove()
  }
}

async function createImage(plot: Plot, options: PlotImageOptions): Promise<PlotImage> {
  validateOptions(options)
  // The caller can be in the middle of an update or a drawing.
  await Promise.resolve()
  if (plot.destroyed) throw new Error('Cannot make an image of a destroyed plot.')
  const image = reactive.untracked(() => drawImage(plot, options))
  return options.fonts?.length ? { ...image, fontFaces: await fontFaceRules(options.fonts) } : image
}

const escapeXml = (text: string) =>
  xmlText(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

function serialize({ root, fontFaces }: PlotImage, width: number, height: number) {
  root.setAttribute('width', String(width))
  root.setAttribute('height', String(height))
  const svg = new XMLSerializer().serializeToString(root)
  if (!fontFaces) return svg
  // Added as text: a policy against inline styles applies to every style element that a script of
  // the page makes, but not to those in a separate image.
  const start = svg.indexOf('>') + 1
  return `${svg.slice(0, start)}<style>${escapeXml(fontFaces)}</style>${svg.slice(start)}`
}

/**
 * An SVG document that shows what the plot shows now, without the parts for interaction, and that
 * depends on nothing in the page. The plot itself does not change. Rejects when it cannot be made.
 */
export async function plotToSvg(
  plot: Plot | PolarPlot | SkewTPlot,
  options: PlotImageOptions = {},
): Promise<string> {
  const image = await createImage(plot, options)
  return serialize(image, image.width, image.height)
}

/**
 * The same image as `plotToSvg()`, as a PNG. Returns the promise at once, so it can be passed to a
 * `ClipboardItem` within the click, which Safari requires.
 */
export async function plotToPng(
  plot: Plot | PolarPlot | SkewTPlot,
  options: PlotPngOptions = {},
): Promise<Blob> {
  const { scale = 2, ...imageOptions } = options
  if (!Number.isFinite(scale) || scale <= 0) {
    throw new RangeError('plotImage.scale must be a positive finite number.')
  }
  const image = await createImage(plot, imageOptions)
  const width = Math.max(1, Math.round(image.width * scale))
  const height = Math.max(1, Math.round(image.height * scale))
  return rasterize(serialize(image, width, height), width, height)
}
