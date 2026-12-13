import type { AxisHandle, AxisOptions } from './axis.js'
import type { PlotLayout } from '../../layout/layout.js'
import { createTextMeasurer } from '../../layout/layout.js'
import type { ScaleBinding, ScaleValue } from '../../scales/scale.js'
import { formatDisplayNumber, resolveDisplay, toDisplay } from '../../scales/units.js'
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

/** Label text: the display conversion with its `digits` (#292), or the zoned time label. */
function labelTexts(
  binding: ScaleBinding,
  options: Readonly<AxisOptions>,
  values: readonly ScaleValue[],
): string[] {
  const config = binding.scale.options.get().resolved
  const format = options.format
  if (binding.scale.kind === 'time') {
    if (format) return values.map((value) => format(value))
    const labels = formatZonedTickLabels(
      options.timeZone ?? config.timeZone,
      options.locale ?? config.locale,
      values.map(Number),
      binding.scale.domain.get().map(Number),
      options.tickCount,
    )
    return labels.map((label) => label.primary)
  }
  const display = resolveDisplay(config.unit)
  if (display) {
    return values.map((value) => {
      if (typeof value !== 'number') return format ? format(value) : value
      const shown = toDisplay(value, display)
      return format ? format(shown) : formatDisplayNumber(shown, display.digits)
    })
  }
  if (format) return values.map((value) => format(value))
  const number = new Intl.NumberFormat(config.locale, { maximumSignificantDigits: 6 })
  return values.map((value) => (typeof value === 'string' ? value : number.format(value)))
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
 * The first label is left-aligned and the last right-aligned at their ticks, so ends at the
 * plot edges stay inside the plot; a single label is centred unless that would cross an edge.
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
    if (candidates.length === 1) {
      if (candidate.x - width / 2 < plot.x) anchor = 'start'
      else if (candidate.x + width / 2 > plot.x + plot.width) anchor = 'end'
    } else if (index === 0) anchor = 'start'
    else if (last) anchor = 'end'
    return { value: candidate.value, text, x: candidate.x, width, anchor }
  })
}

/**
 * Places compact labels (#318): end labels win, inner labels that would overlap a kept label are
 * dropped, and no label moves off its tick. If the two ends overlap, the last one is dropped and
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

const measurer = createTextMeasurer()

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
  theme: ThemeTokens,
  input: CompactAxisInput,
) {
  const options = axis.options.get().resolved
  const top = options.position === 'top'
  const sign = top ? -1 : 1
  const edge = top ? plot.y : plot.y + plot.height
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
  const font = `normal ${LABEL_SIZE}px ${theme.fontFamily}`
  const unit = options.unitPosition === 'after-last' ? input.unit : ''
  const y = edge + sign * (COMPACT_AXIS_BAND - LABEL_INSET)
  for (const label of placeCompactLabels(
    candidates,
    unit,
    (text) => measurer.measure(text, font),
    plot,
  )) {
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
