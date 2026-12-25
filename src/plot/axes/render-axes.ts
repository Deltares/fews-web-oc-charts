import { isBlankAxis, type AxisHandle, type AxisOptions } from './axis.js'
import type { PlotLayout } from '../../layout/layout.js'
import type { ScaleBinding, ScaleValue } from '../../scales/scale.js'
import { applyFont, type FontTokens, type ThemeTokens } from '../../theme/theme.js'
import { formatZonedTickLabels, zonedTicks, zoneOffset } from '../../time/zoned-time.js'
import { renderClassicAxis } from './classic-axis.js'
import { renderClassicPolarAxes } from './classic-polar-axis.js'
import {
  fitTickLabels,
  labelLines,
  tickMemory,
  type AxisTickLabel,
  type TickFitting,
  type TickMemory,
} from './fit-ticks.js'

import { svgElement } from '../rendering/svg.js'
export { svgElement, svgNamespace } from '../rendering/svg.js'

export function tickFormatter(
  binding: ScaleBinding,
  axis: AxisHandle,
): (value: ScaleValue) => string {
  const options = axis.options.get().resolved
  if (options.format) return options.format
  const config = binding.scale.options.get().resolved
  if (binding.scale.kind === 'time') {
    const formatter = new Intl.DateTimeFormat(options.locale ?? config.locale, {
      timeZone: options.timeZone ?? config.timeZone,
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      timeZoneName: 'shortOffset',
    })
    return (value) => formatter.format(Number(value))
  }
  const formatter = new Intl.NumberFormat(config.locale, { maximumSignificantDigits: 6 })
  return (value) => (typeof value === 'string' ? value : formatter.format(value))
}

export function axisTickLabels(
  binding: ScaleBinding,
  axis: AxisHandle,
  count: number | 'day' = axis.options.get().resolved.tickCount,
): readonly AxisTickLabel[] {
  if (isBlankAxis(axis, binding.scale)) return []
  const options = axis.options.get().resolved
  const config = binding.scale.options.get().resolved
  const timeZone = options.timeZone ?? config.timeZone
  const domain = binding.scale.domain.get().map(Number)
  const ticks =
    count === 'day'
      ? zonedTicks(timeZone, domain[0], domain[1], count)
      : binding.ticks(count, timeZone)
  const horizontal = options.position === 'top' || options.position === 'bottom'
  if (binding.scale.kind === 'time' && !options.format && horizontal) {
    const labels = formatZonedTickLabels(
      timeZone,
      options.locale ?? config.locale,
      ticks.map(Number),
      domain,
      count,
    )
    return ticks.map((value, index) => ({
      value,
      primary: labels[index].primary,
      secondary: labels[index].secondary,
    }))
  }
  const format = tickFormatter(binding, axis)
  return ticks.map((value) => ({ value, primary: format(value), secondary: '' }))
}

type Fit = Pick<TickFitting, 'measure' | 'memory'>

/** What a step of an axis depends on; panning changes none of it. */
function stepKey(axis: AxisHandle, binding: ScaleBinding, font: FontTokens) {
  const [from, to] = binding.scale.domain.get().map(Number)
  const [start, end] = binding.range.get()
  const { timeZone, locale } = binding.scale.options.get().resolved
  const options = axis.options.get().resolved
  return JSON.stringify([
    // Not the version of the options: applications pass the same format as a new function.
    String(options.format),
    options.tickCount,
    options.labelAngle,
    options.timeZone,
    options.locale,
    (to - from).toPrecision(9),
    Math.round(end - start),
    font,
    timeZone,
    locale,
  ])
}

export interface AxisMeasures {
  /** The measured thickness of an axis; used where the layout reserves no band (inset). */
  thickness?: (axis: AxisHandle) => number
  /** The width of a tick label; with it, axes keep their labels apart. */
  label?: (text: string) => number
  /** The steps that axes took, kept between renders. */
  memories?: WeakMap<AxisHandle, TickMemory>
}

export function renderAxes(
  axesLayer: SVGGElement,
  gridLayer: SVGGElement,
  axes: readonly AxisHandle[],
  bindings: Readonly<Record<string, ScaleBinding>>,
  regions: PlotLayout,
  theme: ThemeTokens,
  measures: AxisMeasures = {},
) {
  const { thickness = () => 0, label: measure, memories } = measures
  const fitOf = (axis: AxisHandle): Fit | undefined => {
    if (!measure) return undefined
    const binding = bindings[axis.scale]
    // Log steps are not distances, and band scales have no steps.
    const remembers = memories && binding.scale.kind !== 'log' && binding.scale.kind !== 'band'
    const memory = remembers
      ? tickMemory(memories, axis, stepKey(axis, binding, theme.fonts.tick))
      : undefined
    return { measure, memory }
  }
  axesLayer.replaceChildren()
  gridLayer.replaceChildren()
  axes.forEach((axis, index) => {
    const group = svgElement('g', {
      'data-scale': axis.scale,
      'data-position': axis.options.get().resolved.position,
      fill: 'currentColor',
    })
    if (axis.options.get().resolved.style === 'classic') {
      renderClassicAxis(group, gridLayer, axis, regions, bindings, theme, fitOf(axis))
    } else {
      renderCartesianAxis(
        { group: group, gridLayer: gridLayer },
        axis,
        regions,
        regions.axes[index] ?? insetBand(regions.plot, axis, thickness(axis)),
        theme,
        bindings,
        fitOf(axis),
      )
    }
    axesLayer.append(group)
  })
}

interface CartesianAxisGeometry {
  horizontal: boolean
  sign: 1 | -1
  baseline: number
  textAnchor: string
  dominantBaseline: string
}

function cartesianGeometry(position: string, band: PlotLayout['plot']): CartesianAxisGeometry {
  const horizontal = position === 'top' || position === 'bottom'
  const sign = position === 'top' || position === 'left' ? -1 : 1
  const horizontalBaseline = position === 'top' ? band.y + band.height : band.y
  const verticalBaseline = position === 'left' ? band.x + band.width : band.x
  const baseline = horizontal ? horizontalBaseline : verticalBaseline
  let textAnchor = 'middle'
  let dominantBaseline = 'middle'
  if (horizontal) {
    dominantBaseline = sign > 0 ? 'hanging' : 'auto'
  } else {
    textAnchor = sign < 0 ? 'end' : 'start'
  }
  return { horizontal, sign, baseline, textAnchor, dominantBaseline }
}

/**
 * Inset layouts reserve no bands: the axis draws in the margin, in a band of its measured
 * thickness beside the plot edge, so the caption sits just outside the tick labels.
 */
function insetBand(plot: PlotLayout['plot'], axis: AxisHandle, thickness: number) {
  const position = axis.options.get().resolved.position
  if (position === 'top' || position === 'bottom') {
    const y = position === 'top' ? plot.y - thickness : plot.y + plot.height
    return { x: plot.x, y, width: plot.width, height: thickness }
  }
  const x = position === 'left' ? plot.x - thickness : plot.x + plot.width
  return { x, y: plot.y, width: thickness, height: plot.height }
}

function rotatedText(
  text: string,
  x: number,
  y: number,
  angle: number | undefined,
  attributes: Record<string, string | number>,
): SVGTextElement {
  const element = svgElement('text', { x, y, ...attributes })
  if (angle) element.setAttribute('transform', `rotate(${angle} ${x} ${y})`)
  element.textContent = text
  return element
}

function renderCartesianTick(
  group: SVGGElement,
  { primary, secondary }: AxisTickLabel,
  pixel: number,
  options: Readonly<AxisOptions>,
  { horizontal, sign, baseline, textAnchor, dominantBaseline }: CartesianAxisGeometry,
  font: FontTokens,
) {
  const x = horizontal ? pixel : baseline
  const y = horizontal ? baseline : pixel
  group.append(
    svgElement('line', {
      x1: x,
      y1: y,
      x2: x + (horizontal ? 0 : sign * 5),
      y2: y + (horizontal ? sign * 5 : 0),
      stroke: 'currentColor',
    }),
  )
  const labelX = x + (horizontal ? 0 : sign * 9)
  const labelY = y + (horizontal ? sign * 9 : 0)
  const textAttributes = { 'text-anchor': textAnchor, 'dominant-baseline': dominantBaseline }
  const label = rotatedText(primary, labelX, labelY, options.labelAngle, textAttributes)
  applyFont(label, font)
  group.append(label)
  if (secondary) {
    const contextY = labelY + sign * font.size
    const context = rotatedText(secondary, labelX, contextY, options.labelAngle, {
      ...textAttributes,
      'data-tick-context': '',
    })
    applyFont(context, font)
    group.append(context)
  }
}

function gridDash(options: Readonly<AxisOptions>): Record<string, string> {
  return options.gridDasharray ? { 'stroke-dasharray': options.gridDasharray } : {}
}

function renderCartesianGridLine(
  gridLayer: SVGGElement,
  pixel: number,
  plot: PlotLayout['plot'],
  horizontal: boolean,
  options: Readonly<AxisOptions>,
) {
  gridLayer.append(
    svgElement('line', {
      x1: horizontal ? pixel : plot.x,
      x2: horizontal ? pixel : plot.x + plot.width,
      y1: horizontal ? plot.y : pixel,
      y2: horizontal ? plot.y + plot.height : pixel,
      stroke: 'inherit',
      ...gridDash(options),
    }),
  )
}

function renderCartesianCaption(
  group: SVGGElement,
  options: Readonly<AxisOptions>,
  plot: PlotLayout['plot'],
  band: PlotLayout['plot'],
  { horizontal, sign }: CartesianAxisGeometry,
  font: FontTokens,
) {
  const caption = [options.label, options.unit && `(${options.unit})`].filter(Boolean).join(' ')
  if (!caption) return
  const xOffset = sign < 0 ? font.size : band.width - font.size
  const yOffset = sign > 0 ? band.height - font.size : font.size
  const x = horizontal ? plot.x + plot.width / 2 : band.x + xOffset
  const y = horizontal ? band.y + yOffset : plot.y + plot.height / 2
  const text = rotatedText(caption, x, y, horizontal ? undefined : -90, {
    'text-anchor': 'middle',
    'dominant-baseline': 'middle',
    'data-axis-caption': '',
  })
  applyFont(text, font)
  group.append(text)
}

function tickFitting(
  binding: ScaleBinding,
  axis: AxisHandle,
  fit: Fit,
  font: FontTokens,
): TickFitting {
  const options = axis.options.get().resolved
  const timeZone = options.timeZone ?? binding.scale.options.get().resolved.timeZone
  const [from, to] = binding.scale.domain.get().map(Number)
  const number = (value: ScaleValue) =>
    Math.floor((Number(value) + zoneOffset(timeZone, Number(value)) * 60_000) / 864e5)
  // A shorter domain can lack a midnight.
  const daily = binding.scale.kind === 'time' && to - from > 2 * 864e5
  return {
    ...fit,
    count: options.tickCount,
    ticks: (count: number) => axisTickLabels(binding, axis, count),
    position: (value: ScaleValue) => binding.project(value),
    ...labelLines(options, font.size, binding.scale.kind),
    days: daily ? { ticks: () => axisTickLabels(binding, axis, 'day'), number } : undefined,
  }
}

/**
 * The ticks of an axis with labels that keep apart. A log scale keeps all its ticks and only thins
 * the labels, unless the labels are at other values than those ticks.
 */
function fittedTicks(
  binding: ScaleBinding,
  axis: AxisHandle,
  fit: Fit,
  font: FontTokens,
): readonly AxisTickLabel[] {
  const fitted = fitTickLabels(tickFitting(binding, axis, fit, font))
  if (binding.scale.kind !== 'log') return fitted
  const all = axisTickLabels(binding, axis)
  const values = new Set(all.map(({ value }) => value))
  if (!fitted.every(({ value }) => values.has(value))) return fitted
  const labelled = new Set(fitted.map(({ value }) => value))
  return all.map((tick) => (labelled.has(tick.value) ? tick : { ...tick, primary: '' }))
}

function renderCartesianAxis(
  { group, gridLayer }: { readonly group: SVGGElement; readonly gridLayer: SVGGElement },
  axis: AxisHandle,
  regions: PlotLayout,
  band: PlotLayout['plot'],
  theme: ThemeTokens,
  bindings: Readonly<Record<string, ScaleBinding>>,
  fit: Fit | undefined,
) {
  const binding = bindings[axis.scale]
  const options = axis.options.get().resolved
  const plot = regions.plot
  const geometry = cartesianGeometry(options.position, band)
  if (options.crossAt) {
    geometry.baseline = bindings[options.crossAt.scale].project(options.crossAt.value)
  }
  const { horizontal, baseline } = geometry
  group.append(
    svgElement('line', {
      x1: horizontal ? plot.x : baseline,
      x2: horizontal ? plot.x + plot.width : baseline,
      y1: horizontal ? baseline : plot.y,
      y2: horizontal ? baseline : plot.y + plot.height,
      stroke: 'currentColor',
    }),
  )
  const fitted = binding.scale.kind !== 'band' && !isBlankAxis(axis, binding.scale)
  const ticks =
    fitted && fit
      ? fittedTicks(binding, axis, fit, theme.fonts.tick)
      : axisTickLabels(binding, axis)
  for (const tick of ticks) {
    const pixel = binding.project(tick.value) + binding.bandwidth / 2
    renderCartesianTick(group, tick, pixel, options, geometry, theme.fonts.tick)
    if (options.grid) {
      renderCartesianGridLine(gridLayer, pixel, plot, horizontal, options)
    }
  }
  renderCartesianCaption(group, options, plot, band, geometry, theme.fonts.axisLabel)
}

interface PolarAxisGeometry {
  centerX: number
  centerY: number
  innerRadius: number
  outerRadius: number
}

function renderRadialAxis(
  axisGroup: SVGGElement,
  gridLayer: SVGGElement,
  axis: AxisHandle,
  binding: ScaleBinding,
  { centerX, centerY }: PolarAxisGeometry,
  gridStroke: string,
  font: FontTokens,
) {
  const options = axis.options.get().resolved
  for (const tick of axisTickLabels(binding, axis)) {
    const r = binding.project(tick.value)
    if (options.grid) {
      gridLayer.append(
        svgElement('circle', {
          cx: centerX,
          cy: centerY,
          r,
          fill: 'none',
          stroke: gridStroke,
          ...gridDash(options),
        }),
      )
    }
    const label = svgElement('text', {
      x: centerX + 4,
      y: centerY - r - 3,
      'text-anchor': 'start',
    })
    label.textContent = tick.primary
    applyFont(label, font)
    axisGroup.append(label)
  }
}

function renderAngularAxis(
  axisGroup: SVGGElement,
  gridLayer: SVGGElement,
  axis: AxisHandle,
  binding: ScaleBinding,
  { centerX, centerY, innerRadius, outerRadius }: PolarAxisGeometry,
  gridStroke: string,
  font: FontTokens,
) {
  const options = axis.options.get().resolved
  const config = binding.scale.options.get().resolved
  const sign = config.direction === 'anticlockwise' ? -1 : 1
  for (const tick of axisTickLabels(binding, axis)) {
    const angle = config.intercept! + sign * binding.project(tick.value)
    const sin = Math.sin(angle)
    const cos = Math.cos(angle)
    if (options.grid) {
      gridLayer.append(
        svgElement('line', {
          x1: centerX + innerRadius * sin,
          y1: centerY - innerRadius * cos,
          x2: centerX + outerRadius * sin,
          y2: centerY - outerRadius * cos,
          stroke: gridStroke,
          ...gridDash(options),
        }),
      )
    }
    let textAnchor = 'middle'
    if (sin > 0.15) {
      textAnchor = 'start'
    } else if (sin < -0.15) {
      textAnchor = 'end'
    }
    const label = svgElement('text', {
      x: centerX + (outerRadius + 12) * sin,
      y: centerY - (outerRadius + 12) * cos,
      'text-anchor': textAnchor,
      'dominant-baseline': 'middle',
    })
    label.textContent = tick.primary
    applyFont(label, font)
    axisGroup.append(label)
  }
}

function renderPolarCaptions(
  axisGroup: SVGGElement,
  axes: readonly AxisHandle[],
  { centerX, centerY, outerRadius }: PolarAxisGeometry,
  font: FontTokens,
) {
  for (const axis of axes) {
    const options = axis.options.get().resolved
    const caption = [options.label, options.unit && `(${options.unit})`].filter(Boolean).join(' ')
    if (!caption) continue
    const radialCaption = options.position === 'radial'
    const label = svgElement('text', {
      x: radialCaption ? centerX + outerRadius * 0.7 : centerX,
      y: radialCaption ? centerY - outerRadius * 0.7 : centerY - outerRadius - font.size * 2,
      'text-anchor': radialCaption ? 'start' : 'middle',
      'dominant-baseline': 'middle',
      'data-axis-caption': axis.scale,
    })
    label.textContent = caption
    applyFont(label, font)
    axisGroup.append(label)
  }
}

export function renderPolarAxes(
  axesLayer: SVGGElement,
  gridLayer: SVGGElement,
  axes: readonly AxisHandle[],
  bindings: Readonly<Record<string, ScaleBinding>>,
  regions: PlotLayout,
  theme: ThemeTokens,
) {
  axesLayer.replaceChildren()
  gridLayer.replaceChildren()
  if (axes.some((axis) => axis.options.get().resolved.style === 'classic')) {
    renderClassicPolarAxes(axesLayer, gridLayer, axes, bindings, regions, theme)
    return
  }
  const plot = regions.plot
  const angularAxis = axes.find((axis) => axis.options.get().resolved.position === 'angular')
  const radialAxis = axes.find((axis) => axis.options.get().resolved.position === 'radial')
  const angularBinding = angularAxis ? bindings[angularAxis.scale] : undefined
  const radialBinding = radialAxis
    ? bindings[radialAxis.scale]
    : Object.values(bindings).find((binding) => binding.scale.kind === 'radial')
  const geometry: PolarAxisGeometry = {
    centerX: plot.x + plot.width / 2,
    centerY: plot.y + plot.height / 2,
    innerRadius: radialBinding?.range.get()[0] ?? 0,
    outerRadius: radialBinding?.range.get()[1] ?? Math.min(plot.width, plot.height) / 2,
  }
  const gridStroke = `var(--fews-chart-grid, ${theme.grid})`
  const axisGroup = svgElement('g', {
    'data-coordinate-system': 'polar',
    fill: 'currentColor',
  })
  axesLayer.append(axisGroup)

  if (radialAxis && radialBinding) {
    renderRadialAxis(
      axisGroup,
      gridLayer,
      radialAxis,
      radialBinding,
      geometry,
      gridStroke,
      theme.fonts.tick,
    )
  } else {
    axisGroup.append(
      svgElement('circle', {
        cx: geometry.centerX,
        cy: geometry.centerY,
        r: geometry.outerRadius,
        fill: 'none',
        stroke: 'currentColor',
      }),
    )
  }
  if (angularAxis && angularBinding) {
    renderAngularAxis(
      axisGroup,
      gridLayer,
      angularAxis,
      angularBinding,
      geometry,
      gridStroke,
      theme.fonts.tick,
    )
  }
  renderPolarCaptions(axisGroup, axes, geometry, theme.fonts.axisLabel)
  axisGroup.setAttribute('font-size', String(theme.fonts.tick.size))
}
