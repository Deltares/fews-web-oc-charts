import type { AxisHandle, AxisOptions } from './axis.js'
import type { PlotLayout } from '../../layout/layout.js'
import { createTextMeasurer } from '../../layout/layout.js'
import type { ScaleBinding, ScaleValue } from '../../scales/scale.js'
import { resolveDisplay, toDisplay } from '../../scales/units.js'
import type { ThemeTokens } from '../../theme/theme.js'
import { formatZonedTickLabels } from '../../time/zoned-time.js'
import { svgElement } from '../rendering/svg.js'

/**
 * Compact axis geometry (#318), from Tempo's map lens: a 13 px band with 8 px labels whose
 * baseline sits 1 px inside the band's outer edge, 2.5 px ticks and a 0.75 px baseline.
 */
export const COMPACT_AXIS_BAND = 13
const LABEL_SIZE = 8
const LABEL_INSET = 1
const TICK_LENGTH = 2.5
const STROKE_WIDTH = 0.75
/** The least room between two labels; closer inner labels are dropped. */
const LABEL_GAP = 2

type Plot = PlotLayout['plot']
type Anchor = 'start' | 'middle' | 'end'

export interface CompactLabel {
  readonly value: ScaleValue
  readonly text: string
  readonly x: number
  readonly width: number
  readonly anchor: Anchor
}

interface Candidate {
  readonly value: ScaleValue
  readonly text: string
  readonly x: number
}

/**
 * Label text (#318): on a scale with a display conversion (#292) the display value with exactly
 * `digits` decimals, in the axis's (else the scale's) locale; else the default number format;
 * on time scales the zoned primary label. `format` receives the display value.
 */
function labelTexts(
  binding: ScaleBinding,
  options: Readonly<AxisOptions>,
  values: readonly ScaleValue[],
): string[] {
  const config = binding.scale.options.get().resolved
  const locale = options.locale ?? config.locale
  const format = options.format
  if (binding.scale.kind === 'time') {
    if (format) return values.map((value) => format(value))
    const labels = formatZonedTickLabels(
      options.timeZone ?? config.timeZone,
      locale,
      values.map(Number),
      binding.scale.domain.get().map(Number),
      options.tickCount,
    )
    return labels.map((label) => label.primary)
  }
  const display = resolveDisplay(config.unit)
  if (display) {
    const number = new Intl.NumberFormat(locale, {
      minimumFractionDigits: display.digits,
      maximumFractionDigits: display.digits,
    })
    return values.map((value) => {
      if (typeof value !== 'number') return format ? format(value) : value
      const shown = toDisplay(value, display)
      if (format) return format(shown)
      // A value that rounds to zero reads 0, never -0.
      const rounded = Number(shown.toFixed(display.digits))
      return number.format(rounded === 0 ? 0 : shown)
    })
  }
  if (format) return values.map((value) => format(value))
  const number = new Intl.NumberFormat(locale, { maximumSignificantDigits: 6 })
  // As on default axes with a display unit (#292): a value within float drift of zero, relative
  // to the domain's span, and -0 read 0.
  const ends = binding.scale.domain.get().map(Number)
  const drift = Math.abs((ends.at(-1) ?? 0) - (ends[0] ?? 0)) * 1e-12
  return values.map((value) => {
    if (typeof value === 'string') return value
    return number.format(Math.abs(value) <= drift ? 0 : value)
  })
}

function span({ x, width, anchor }: Omit<CompactLabel, 'value' | 'text'>): [number, number] {
  if (anchor === 'start') return [x, x + width]
  if (anchor === 'end') return [x - width, x]
  return [x - width / 2, x + width / 2]
}

function overlaps(left: CompactLabel, right: CompactLabel) {
  return span(left)[1] + LABEL_GAP > span(right)[0]
}

/**
 * Every label is centred on its tick unless that would cross the plot's left or right edge;
 * then it is left- or right-aligned at its tick, so labels stay inside the plot width.
 */
function anchorLabels(
  candidates: readonly Candidate[],
  unit: string,
  measure: (text: string) => number,
  plot: Plot,
): CompactLabel[] {
  return candidates.map((candidate, index) => {
    const last = index === candidates.length - 1
    const text = last && unit ? `${candidate.text} ${unit}` : candidate.text
    const width = measure(text)
    let anchor: Anchor = 'middle'
    if (candidate.x - width / 2 < plot.x) anchor = 'start'
    else if (candidate.x + width / 2 > plot.x + plot.width) anchor = 'end'
    return { value: candidate.value, text, x: candidate.x, width, anchor }
  })
}

/**
 * Places compact labels (#318): end labels win, inner labels whose anchored box would overlap a
 * kept label are dropped, and no label moves off its tick (only its anchor changes at an edge). If the two ends overlap, the last one is dropped and
 * the next one becomes the end (and carries the unit).
 */
export function placeCompactLabels(
  candidates: readonly Candidate[],
  unit: string,
  measure: (text: string) => number,
  plot: Plot,
): CompactLabel[] {
  let remaining = [...candidates].sort((left, right) => left.x - right.x)
  for (;;) {
    const labels = anchorLabels(remaining, unit, measure, plot)
    if (labels.length < 2) return labels
    const first = labels[0]
    const last = labels.at(-1)!
    if (overlaps(first, last)) {
      remaining = remaining.slice(0, -1)
      continue
    }
    const kept = [first]
    for (const label of labels.slice(1, -1)) {
      if (!overlaps(kept.at(-1)!, label) && !overlaps(label, last)) kept.push(label)
    }
    kept.push(last)
    return kept
  }
}

const fallbackMeasurer = createTextMeasurer()
/** Label widths per computed font and text; cleared when it grows past 512 entries. */
const widths = new Map<string, number>()

/**
 * Measures label text in the font CSS gives the labels (family, weight, style, stretch, letter
 * and word spacing, inherited or set on the `fews-chart-compact-axis` classes), with a probe
 * label in the connected axis group. Widths are cached per font and text, so a redraw with the
 * same labels does no text layout. A detached group falls back to the theme font.
 */
let textLayouts = 0

/** The page's font set, where the environment has one. */
const fontSet = () => (typeof document === 'undefined' ? undefined : document.fonts)

const fontRedraws = new Set<() => void>()
function fontsLoaded() {
  // Widths measured in a fallback font are stale once a web font arrives.
  widths.clear()
  for (const redraw of fontRedraws) redraw()
}

/**
 * Redraws a plot with compact axes when web fonts finish loading (`document.fonts`
 * `loadingdone`), after clearing the width cache. One listener is shared by all plots and
 * removed when the last one stops watching. Returns the stop function.
 */
export function watchCompactFonts(redraw: () => void): () => void {
  const fonts = fontSet()
  if (!fonts) return () => undefined
  if (fontRedraws.size === 0) fonts.addEventListener('loadingdone', fontsLoaded)
  fontRedraws.add(redraw)
  return () => {
    if (!fontRedraws.delete(redraw) || fontRedraws.size > 0) return
    fonts.removeEventListener('loadingdone', fontsLoaded)
  }
}

/** How many plots watch font loading; for tests of the shared listener. */
export function compactFontWatchers() {
  return fontRedraws.size
}

/** How many label widths needed text layout so far; for tests of the width cache. */
export function compactTextLayouts() {
  return textLayouts
}

function labelMeasurer(
  group: SVGGElement,
  theme: ThemeTokens,
): { measure: (text: string) => number; dispose: () => void } {
  const fallbackFont = `normal ${LABEL_SIZE}px ${theme.fontFamily}`
  const fallback = (text: string) => fallbackMeasurer.measure(text, fallbackFont)
  if (!group.isConnected) return { measure: fallback, dispose: () => undefined }
  const probe = svgElement('text', {
    class: 'fews-chart-compact-axis__label',
    visibility: 'hidden',
  })
  group.append(probe)
  const style = getComputedStyle(probe)
  const font = [
    style.fontFamily,
    style.fontWeight,
    style.fontStyle,
    style.fontStretch,
    style.fontSize,
    style.fontVariantNumeric,
    style.letterSpacing,
    style.wordSpacing,
  ].join('|')
  const measure = (text: string) => {
    const key = `${font}\0${text}`
    const cached = widths.get(key)
    if (cached !== undefined) return cached
    probe.textContent = text
    textLayouts += 1
    const width = probe.getComputedTextLength()
    // Not rendered (e.g. a hidden host): measure in the theme font, uncached.
    if (text && width === 0) return fallback(text)
    // While web fonts load, the computed font may still render in a fallback: don't keep it.
    if (fontSet()?.status === 'loading') return width
    if (widths.size >= 512) widths.clear()
    widths.set(key, width)
    return width
  }
  return { measure, dispose: () => probe.remove() }
}

function inside(pixel: number, plot: Plot) {
  return pixel >= plot.x - 0.5 && pixel <= plot.x + plot.width + 0.5
}

export interface CompactAxisInput {
  /** Tick line values, in the scale's state. */
  readonly ticks: readonly ScaleValue[]
  /** Labelled values, in the scale's state. */
  readonly labels: readonly ScaleValue[]
  /** The unit text, appended to the last label with `unitPosition: 'after-last'`. */
  readonly unit: string
}

/**
 * Draws a compact top or bottom axis (#318) in a 13 px band outside the plot. Strokes and fills
 * are `currentColor`, so the `fews-chart-compact-axis` class (or the plot's colour) themes it;
 * only the font size is set, the font family is inherited.
 */
export function renderCompactAxis(
  { group, gridLayer }: { readonly group: SVGGElement; readonly gridLayer: SVGGElement },
  axis: AxisHandle,
  binding: ScaleBinding,
  plot: Plot,
  band: Plot,
  theme: ThemeTokens,
  input: CompactAxisInput,
) {
  const options = axis.options.get().resolved
  const top = options.position === 'top'
  const sign = top ? -1 : 1
  // The band's inner edge: the plot edge, or the outer edge of an axis drawn inside this one.
  const edge = top ? band.y + band.height : band.y
  group.setAttribute('class', 'fews-chart-compact-axis')
  group.dataset.axisStyle = 'compact'
  group.setAttribute('font-size', String(LABEL_SIZE))
  group.append(
    svgElement('line', {
      class: 'fews-chart-compact-axis__baseline',
      x1: plot.x,
      x2: plot.x + plot.width,
      y1: edge + sign * 0.5,
      y2: edge + sign * 0.5,
      stroke: 'currentColor',
      'stroke-width': STROKE_WIDTH,
    }),
  )
  const pixelOf = (value: ScaleValue) => binding.project(value) + binding.bandwidth / 2
  for (const value of input.ticks) {
    const x = pixelOf(value)
    if (!inside(x, plot)) continue
    group.append(
      svgElement('line', {
        class: 'fews-chart-compact-axis__tick',
        x1: x,
        x2: x,
        y1: edge,
        y2: edge + sign * TICK_LENGTH,
        stroke: 'currentColor',
        'stroke-width': STROKE_WIDTH,
      }),
    )
    if (options.grid) {
      gridLayer.append(
        svgElement('line', {
          x1: x,
          x2: x,
          y1: plot.y,
          y2: plot.y + plot.height,
          stroke: 'inherit',
          ...(options.gridDasharray ? { 'stroke-dasharray': options.gridDasharray } : {}),
        }),
      )
    }
  }
  const texts = labelTexts(binding, options, input.labels)
  const candidates = input.labels
    .map((value, index) => ({ value, text: texts[index], x: pixelOf(value) }))
    .filter((candidate) => candidate.text && inside(candidate.x, plot))
  const unit = options.unitPosition === 'after-last' ? input.unit : ''
  const y = edge + sign * (COMPACT_AXIS_BAND - LABEL_INSET)
  const { measure, dispose } = labelMeasurer(group, theme)
  const placed = placeCompactLabels(candidates, unit, measure, plot)
  dispose()
  for (const label of placed) {
    const text = svgElement('text', {
      class: 'fews-chart-compact-axis__label',
      x: label.x,
      y,
      'text-anchor': label.anchor,
      ...(top ? { 'dominant-baseline': 'hanging' } : {}),
    })
    text.textContent = label.text
    group.append(text)
  }
}
