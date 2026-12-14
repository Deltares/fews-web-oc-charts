import type { AxisHandle, AxisOptions } from './axis.js'
import type { PlotLayout } from '../../layout/layout.js'
import type { ScaleBinding, ScaleValue } from '../../scales/scale.js'
import { applyFont, type FontTokens, type ThemeTokens } from '../../theme/theme.js'
import { formatZonedTickLabels } from '../../time/zoned-time.js'
import { renderClassicAxis } from './classic-axis.js'
import { renderClassicPolarAxes } from './classic-polar-axis.js'
import { COMPACT_AXIS_BAND, renderCompactAxis } from './compact-axis.js'
import { resolveDisplay, toDisplay } from '../../scales/units.js'
import { scaleUnitCaption } from '../units.js'

import { svgElement } from '../rendering/svg.js'
export { svgElement, svgNamespace } from '../rendering/svg.js'

export function tickFormatter(
  binding: ScaleBinding,
  axis: AxisHandle,
): (value: ScaleValue) => string {
  const options = axis.options.get().resolved
  const config = binding.scale.options.get().resolved
  const display = resolveDisplay(config.unit)
  if (display) {
    // Ticks read in the display unit (#292); `format` then receives the display value.
    const formatter = new Intl.NumberFormat(config.locale, { maximumSignificantDigits: 6 })
    // Mapping a tick back and forth leaves float drift; a tick that is zero in display reads 0.
    const ends = binding.scale.domain.get().map((value) => toDisplay(Number(value), display))
    const span = Math.abs((ends.at(-1) ?? 0) - (ends[0] ?? 0))
    const shown = (value: ScaleValue) => {
      if (typeof value !== 'number') return value
      const converted = toDisplay(value, display)
      return Math.abs(converted) <= span * 1e-12 ? 0 : converted
    }
    return options.format
      ? (value) => options.format!(shown(value))
      : (value) => {
          const converted = shown(value)
          return typeof converted === 'string' ? converted : formatter.format(converted)
        }
  }
  if (options.format) return options.format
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

/**
 * The unit an axis caption shows: the axis's own `unit`, else (#292) the display unit and datum
 * of a scale that declares a `unit`.
 */
export function axisUnitText(axis: AxisHandle, binding: ScaleBinding | undefined): string {
  return axis.options.get().resolved.unit || scaleUnitCaption(binding?.scale)
}

export interface AxisTickLabel {
  value: ScaleValue
  primary: string
  secondary: string
}

/**
 * Explicit values (#318) inside the scale's current (zoomed) domain; others are neither drawn
 * nor measured. Checked in value space, so it holds before the scale's range is laid out.
 */
function visibleValues(binding: ScaleBinding, values: readonly ScaleValue[]): ScaleValue[] {
  const domain = binding.scale.domain.get()
  if (binding.scale.kind === 'band') return values.filter((value) => domain.includes(value))
  const ends = domain.map(Number)
  const low = Math.min(...ends)
  const high = Math.max(...ends)
  const slack = (high - low) * 1e-9
  return values.filter(
    (value) => typeof value === 'number' && value >= low - slack && value <= high + slack,
  )
}

/**
 * Where tick lines are drawn: the axis's `tickValues` (#318) inside the scale's range, else the
 * scale's computed ticks.
 */
export function axisTickValues(binding: ScaleBinding, axis: AxisHandle): readonly ScaleValue[] {
  const options = axis.options.get().resolved
  if (options.tickValues) return visibleValues(binding, options.tickValues)
  const timeZone = options.timeZone ?? binding.scale.options.get().resolved.timeZone
  return binding.ticks(options.tickCount, timeZone)
}

/** The labelled values: the axis's visible `labelValues` (#318), else the tick values. */
export function axisLabelValues(binding: ScaleBinding, axis: AxisHandle): readonly ScaleValue[] {
  const labelValues = axis.options.get().resolved.labelValues
  return labelValues ? visibleValues(binding, labelValues) : axisTickValues(binding, axis)
}

export function axisTickLabels(binding: ScaleBinding, axis: AxisHandle): readonly AxisTickLabel[] {
  const options = axis.options.get().resolved
  const config = binding.scale.options.get().resolved
  const timeZone = options.timeZone ?? config.timeZone
  const ticks = axisLabelValues(binding, axis)
  const horizontal = options.position === 'top' || options.position === 'bottom'
  if (binding.scale.kind === 'time' && !options.format && horizontal) {
    const labels = formatZonedTickLabels(
      timeZone,
      options.locale ?? config.locale,
      ticks.map(Number),
      binding.scale.domain.get().map(Number),
      options.tickCount,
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

export function renderAxes(
  axesLayer: SVGGElement,
  gridLayer: SVGGElement,
  axes: readonly AxisHandle[],
  bindings: Readonly<Record<string, ScaleBinding>>,
  regions: PlotLayout,
  theme: ThemeTokens,
  /** The measured thickness of an axis; used where the layout reserves no band (inset). */
  thickness: (axis: AxisHandle) => number = () => 0,
) {
  axesLayer.replaceChildren()
  gridLayer.replaceChildren()
  axes.forEach((axis, index) => {
    const group = svgElement('g', {
      'data-scale': axis.scale,
      'data-position': axis.options.get().resolved.position,
      fill: 'currentColor',
    })
    const style = axis.options.get().resolved.style
    if (style === 'classic') {
      renderClassicAxis(group, gridLayer, axis, bindings[axis.scale], regions, bindings, theme)
    } else if (style === 'compact') {
      const binding = bindings[axis.scale]
      // Connected first, so the labels are measured in the font CSS gives them.
      axesLayer.append(group)
      const band = regions.axes[index] ?? insetBand(regions.plot, axis, COMPACT_AXIS_BAND)
      renderCompactAxis({ group, gridLayer }, axis, binding, regions.plot, band, theme, {
        ticks: axisTickValues(binding, axis),
        labels: axisLabelValues(binding, axis),
        unit: axisUnitText(axis, binding),
      })
    } else {
      renderCartesianAxis(
        { group: group, gridLayer: gridLayer },
        axis,
        bindings[axis.scale],
        regions,
        regions.axes[index] ?? insetBand(regions.plot, axis, thickness(axis)),
        theme,
        bindings,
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

function renderCartesianTickLine(
  group: SVGGElement,
  pixel: number,
  { horizontal, sign, baseline }: CartesianAxisGeometry,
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
}

function renderCartesianTickLabel(
  group: SVGGElement,
  { primary, secondary }: AxisTickLabel,
  pixel: number,
  options: Readonly<AxisOptions>,
  { horizontal, sign, baseline, textAnchor, dominantBaseline }: CartesianAxisGeometry,
  font: FontTokens,
) {
  const x = horizontal ? pixel : baseline
  const y = horizontal ? baseline : pixel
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
  unit: string,
) {
  const caption = [options.label, unit && `(${unit})`].filter(Boolean).join(' ')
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

/**
 * Explicit tick lines and labels (#318) are independent sets; both are already limited to the
 * scale's range by `axisTickValues` and `axisLabelValues`.
 */
function renderExplicitTicks(
  { group, gridLayer }: { readonly group: SVGGElement; readonly gridLayer: SVGGElement },
  axis: AxisHandle,
  binding: ScaleBinding,
  plot: PlotLayout['plot'],
  geometry: CartesianAxisGeometry,
  theme: ThemeTokens,
  labels: readonly AxisTickLabel[],
) {
  const options = axis.options.get().resolved
  const pixelOf = (value: ScaleValue) => binding.project(value) + binding.bandwidth / 2
  for (const value of axisTickValues(binding, axis)) {
    const pixel = pixelOf(value)
    renderCartesianTickLine(group, pixel, geometry)
    if (options.grid) renderCartesianGridLine(gridLayer, pixel, plot, geometry.horizontal, options)
  }
  for (const tick of labels) {
    renderCartesianTickLabel(group, tick, pixelOf(tick.value), options, geometry, theme.fonts.tick)
  }
}

function renderCartesianAxis(
  { group, gridLayer }: { readonly group: SVGGElement; readonly gridLayer: SVGGElement },
  axis: AxisHandle,
  binding: ScaleBinding,
  regions: PlotLayout,
  band: PlotLayout['plot'],
  theme: ThemeTokens,
  bindings: Readonly<Record<string, ScaleBinding>>,
) {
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
  const pixelOf = (value: ScaleValue) => binding.project(value) + binding.bandwidth / 2
  const labels = axisTickLabels(binding, axis)
  if (options.tickValues || options.labelValues) {
    renderExplicitTicks({ group, gridLayer }, axis, binding, plot, geometry, theme, labels)
  } else {
    for (const tick of labels) {
      const pixel = pixelOf(tick.value)
      renderCartesianTickLine(group, pixel, geometry)
      renderCartesianTickLabel(group, tick, pixel, options, geometry, theme.fonts.tick)
      if (options.grid) {
        renderCartesianGridLine(gridLayer, pixel, plot, horizontal, options)
      }
    }
  }
  renderCartesianCaption(
    group,
    options,
    plot,
    band,
    geometry,
    theme.fonts.axisLabel,
    axisUnitText(axis, binding),
  )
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
  bindings: Readonly<Record<string, ScaleBinding>>,
) {
  for (const axis of axes) {
    const options = axis.options.get().resolved
    const unit = axisUnitText(axis, bindings[axis.scale])
    const caption = [options.label, unit && `(${unit})`].filter(Boolean).join(' ')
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
  renderPolarCaptions(axisGroup, axes, geometry, theme.fonts.axisLabel, bindings)
  axisGroup.setAttribute('font-size', String(theme.fonts.tick.size))
}
