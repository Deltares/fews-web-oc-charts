import { registerPlugin } from '../plugins.js'
import type { OptionPatch } from '../../../core/options.js'
import { precisionFixed } from 'd3-format'
import { reactive } from '../../../core/runtime.js'
import { validatePlotUpdates } from '../../../core/plot-checks.js'
import { scaleStatus, type ScaleBinding, type ScaleKind } from '../../../scales/scale.js'
import type { PluginDefinition, PlotContext } from '../plugin-definition.js'
import {
  isCrossSectionMark,
  isCrossSectionSelectHandle,
  notifyCrossSectionChange,
  connectCrossSection,
  validateCrossSectionSelectUpdates,
  type CrossSectionMark,
  type CrossSectionPoint,
  type CrossSectionSample,
  type CrossSectionSelectHandle,
  type CrossSectionSelectOptions,
  crossSectionSelect as createCrossSectionSelectHandle,
} from './cross-section-select.js'
import { isLineMark } from '../../marks/line/line.js'
import { isSeriesMark } from '../../marks/line/series.js'
import { displayInspectionValue } from '../../interaction/inspection.js'
import { svgElement } from '../../rendering/svg.js'
import { applyFont } from '../../../theme/theme.js'
import { plotLabelBoxes } from '../label-boxes.js'
import { renderCrossSectionLabels } from './cross-section-labels.js'
import { pointSampleAt, type RowSample } from '../../interaction/time-sampling.js'
import { markDefinition } from '../../marks/marks.js'
import { isTooltipMark, markName } from '../tooltip/tooltip-model.js'

interface CrossSectionValidationContext {
  readonly marks: readonly object[]
  scaleKind(name: string): ScaleKind | undefined
  direction(this: void, name: string): string
}

function selectedMarks(
  options: Readonly<CrossSectionSelectOptions>,
  marks: readonly object[],
): CrossSectionMark[] {
  if (options.marks === 'none') return []
  if (options.marks === 'all') return marks.filter(isCrossSectionMark)
  return [...options.marks]
}

function validateOptions(
  options: Readonly<CrossSectionSelectOptions>,
  value: number | undefined,
  context: CrossSectionValidationContext,
) {
  const xKind = context.scaleKind(options.x)
  if (!xKind || context.direction(options.x) !== 'x' || xKind === 'band') {
    throw new Error(`crossSectionSelect.x requires a continuous x-direction scale "${options.x}".`)
  }
  if (xKind === 'log' && value !== undefined && value <= 0) {
    throw new RangeError('crossSectionSelect value must be positive for a log x scale.')
  }
  if (xKind === 'time' && value !== undefined && Math.abs(value) > 8.64e15) {
    throw new RangeError('crossSectionSelect value must be within the JavaScript Date range.')
  }
  for (const mark of selectedMarks(options, context.marks)) {
    if (!context.marks.includes(mark)) {
      throw new Error('crossSectionSelect.marks must be included in plot.marks.')
    }
    if (
      !context.scaleKind(mark.x) ||
      context.direction(mark.x) !== 'x' ||
      context.scaleKind(mark.x) === 'band' ||
      !context.scaleKind(mark.y) ||
      context.scaleKind(mark.y) === 'band' ||
      context.direction(mark.y) !== 'y'
    ) {
      throw new Error('crossSectionSelect marks require continuous Cartesian x and y scales.')
    }
  }
}

function marksForRender(
  options: Readonly<CrossSectionSelectOptions>,
  marks: readonly object[],
): CrossSectionMark[] {
  return selectedMarks(options, marks)
}

/**
 * The point on a mark's drawn line at `value`, between `high` and the point before it: a straight
 * line on screen, so the same fraction of the way along x and along y, also on a log scale.
 */
function interpolated(
  value: number,
  high: number,
  xAt: (index: number) => unknown,
  yAt: (index: number) => unknown,
  xProject: (value: number) => number,
  logY: boolean,
): { index: number; xValue: number; yValue: unknown } | undefined {
  const [x1, y1] = [xAt(high), yAt(high)]
  if (x1 === value) return { index: high, xValue: value, yValue: y1 }
  if (high === 0) return undefined
  const [x0, y0] = [xAt(high - 1), yAt(high - 1)]
  if (typeof x0 !== 'number' || typeof x1 !== 'number') return undefined
  if (typeof y0 !== 'number' || typeof y1 !== 'number') return undefined
  const [p0, p1] = [xProject(x0), xProject(x1)]
  const fraction = p1 === p0 ? 0 : (xProject(value) - p0) / (p1 - p0)
  const yValue = logY ? y0 * (y1 / y0) ** fraction : y0 + (y1 - y0) * fraction
  return { index: high - 1, xValue: value, yValue }
}

interface Sample {
  readonly index: number
  readonly xValue: unknown
  readonly yValue: unknown
  /** The last valid point of a series that ended before the selection. */
  readonly ended?: boolean
}

type ValueAt = (index: number) => unknown

function markValues(mark: CrossSectionMark) {
  const series = isSeriesMark(mark)
  return {
    length: series ? mark.data.length : mark.xValues.length,
    xAt: (index: number) => (series ? mark.data.xAt(index) : mark.xValues[index]),
    yAt: (index: number) => (series ? mark.data.yAt(index) : mark.yValues[index]),
  }
}

/** Index of the first point at or after `value`, or `length` when there is none. */
function firstAtOrAfter(value: number, length: number, xAt: ValueAt) {
  let low = 0
  let high = length
  while (low < high) {
    const middle = (low + high) >>> 1
    const x = xAt(middle)
    if (typeof x !== 'number' || x < value) low = middle + 1
    else high = middle
  }
  return low
}

const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

/** What the plot shows: the sample itself, or one that stands in for a missing value. */
function drawnSample(
  { index, last, state }: RowSample,
  low: number,
  points: ReturnType<typeof markValues>,
  { interpolate, missing }: Readonly<CrossSectionSelectOptions>,
  onLine: () => Sample | undefined,
): Sample | undefined {
  const at = (row: number): Sample => ({
    index: row,
    xValue: points.xAt(row),
    yValue: points.yAt(row),
  })
  if (missing === 'last') {
    if (interpolate) return onLine()
    // The point at or after the selection, else the last one, stepping back past missing values.
    const row = Math.min(low, points.length - 1)
    if (row >= 0 && finite(points.yAt(row))) return at(row)
    return last === undefined ? undefined : at(last)
  }
  if (index !== undefined) {
    const sample = interpolate ? onLine() : undefined
    return finite(sample?.yValue) ? sample : at(index)
  }
  return missing === 'ended' && state === 'ended' ? { ...at(last!), ended: true } : undefined
}

type NumericSample = Sample & { readonly xValue: number; readonly yValue: number }

/** Whether the sample is numeric and has a place on the mark's scales. */
function projectable(
  sample: Sample | undefined,
  xScale: ScaleBinding,
  yScale: ScaleBinding,
): sample is NumericSample {
  if (!sample) return false
  const { xValue, yValue } = sample
  if (!finite(yValue) || typeof xValue !== 'number') return false
  if (xScale.scale.kind === 'log' && xValue <= 0) return false
  return yScale.scale.kind !== 'log' || yValue > 0
}

function inDomain(value: number, { scale }: ScaleBinding) {
  const domain = scale.domain.get()
  return value >= Number(domain[0]) && value <= Number(domain[1])
}

/** The label text: `formatValue`, else the mark's `digits` or a precision from the y domain. */
function labelText(
  mark: CrossSectionMark,
  sample: { readonly index: number; readonly xValue: number; readonly yValue: number },
  yScale: ScaleBinding,
  formatValue: CrossSectionSelectOptions['formatValue'],
) {
  const domain = yScale.scale.domain.get()
  const interval = Math.abs(Number(domain[1]) - Number(domain[0])) / 100
  const digits =
    mark.digits ?? (interval > 0 ? Math.max(0, Math.min(15, precisionFixed(interval))) : 2)
  const defaultText = sample.yValue.toFixed(digits)
  if (!formatValue) return defaultText
  const text = formatValue(sample.yValue, {
    mark,
    x: sample.xValue,
    index: sample.index,
    defaultText,
  })
  if (typeof text !== 'string') {
    throw new TypeError('crossSectionSelect.formatValue must return a string.')
  }
  return text
}

interface FoundSample {
  /** Undefined when nothing is drawn for the series. */
  readonly point: CrossSectionPoint | undefined
  /** Makes the entry for `samples`; only on request, because it can have to format a value. */
  readonly sample: () => CrossSectionSample
}

/** Finds what a series has at the selection; undefined for a hidden series. */
function findSample(
  mark: CrossSectionMark,
  value: number,
  inView: boolean,
  context: PlotContext,
  options: Readonly<CrossSectionSelectOptions>,
): FoundSample | undefined {
  const xScale = context.scales[mark.x]
  const yScale = context.scales[mark.y]
  if (!xScale || !yScale) return undefined
  const nearby = pointSampleAt(mark, value, { x: xScale, y: yScale }, options.tolerance)
  if (!nearby) return undefined
  const points = markValues(mark)
  const { length, xAt, yAt } = points
  const low = firstAtOrAfter(value, length, xAt)
  const drawn = drawnSample(nearby, low, points, options, () => {
    if (low >= length) return undefined
    const logY = yScale.scale.kind === 'log'
    return interpolated(value, low, xAt, yAt, (x) => xScale.project(x), logY)
  })
  const found = projectable(drawn, xScale, yScale) ? drawn : undefined
  const { state } = nearby
  // The end of the series can be scrolled out of view, unlike the selection itself.
  const shown =
    inView &&
    found !== undefined &&
    inDomain(found.yValue, yScale) &&
    (!found.ended || inDomain(found.xValue, xScale))
  const id = isLineMark(mark) ? mark.id : mark.options.get().resolved.id
  const text = (current: NumericSample) => labelText(mark, current, yScale, options.formatValue)
  const point: CrossSectionPoint | undefined = shown
    ? Object.freeze({
        id,
        mark,
        index: found.index,
        x: xScale.project(found.xValue),
        y: yScale.project(found.yValue),
        value: text(found),
        data: Object.freeze({ x: found.xValue, y: found.yValue }),
        ...(found.ended && { ended: true }),
      })
    : undefined
  const outside = { ended: nearby.last, notStarted: nearby.next, value: undefined, gap: undefined }
  const end = outside[state]
  const sample = () =>
    Object.freeze({
      id,
      name: nameOf(mark, context),
      mark,
      state,
      x: found?.xValue ?? (end === undefined ? undefined : Number(xAt(end))),
      y: found?.yValue,
      value: point?.value ?? (found && text(found)),
      shown,
    })
  return { point, sample }
}

/** The name that a tooltip without own `marks` shows. */
function nameOf(mark: CrossSectionMark, context: PlotContext) {
  const marks = context.options.get().resolved.marks.filter(isTooltipMark)
  const legend = markDefinition(mark).legend?.(mark, context.theme.get())
  return markName(mark, marks.indexOf(mark), legend)
}

/** Whether a value has a place on the scale; a time scale without data has no meaningful one. */
const hasPlace = ({ scale }: ScaleBinding) =>
  scale.kind !== 'time' || !scaleStatus(scale).empty.get()

function installCrossSectionSelect(handle: CrossSectionSelectHandle, context: PlotContext) {
  const guide = svgElement('g', {
    'data-layer': 'cross-section-select',
    'aria-hidden': 'true',
  })
  const line = svgElement('line', {
    'data-cross-section-line': '',
    stroke: 'currentColor',
    'stroke-opacity': 0.65,
    'stroke-dasharray': '3 3',
    'vector-effect': 'non-scaling-stroke',
    'pointer-events': 'none',
  })
  const stemLayer = svgElement('g', { 'data-cross-section-stems': '', 'pointer-events': 'none' })
  const pointLayer = svgElement('g', { 'data-cross-section-points': '', 'pointer-events': 'none' })
  const handleGroup = svgElement('g', {
    'data-cross-section-handle': '',
    'data-draggable': 'false',
  })
  const hitLine = svgElement('line', {
    stroke: 'transparent',
    'stroke-width': 12,
    'data-cross-section-hitline': '',
    'pointer-events': 'none',
  })
  const callout = svgElement('g', { 'data-cross-section-callout': '' })
  const calloutBackground = svgElement('rect', {
    rx: 3,
    stroke: 'currentColor',
    'stroke-opacity': 0.4,
    'data-cross-section-hitbox': '',
    'pointer-events': 'none',
  })
  const calloutText = svgElement('text', {
    'data-cross-section-value': '',
    x: 6,
    'dominant-baseline': 'central',
    'pointer-events': 'none',
  })
  callout.append(calloutBackground, calloutText)
  handleGroup.append(hitLine, callout)
  const labelLayer = svgElement('g', {
    'data-cross-section-labels': '',
    'pointer-events': 'none',
  })
  labelLayer.style.filter = 'drop-shadow(0 1px 2.5px rgb(0 0 0 / 25%))'
  guide.append(line, stemLayer, labelLayer, pointLayer, handleGroup)
  context.element.append(guide)

  let activePointer: number | undefined
  let captured = false
  let dragChanged = false
  const binding = () => context.scales[handle.options.get().resolved.x]

  function clearLabelBoxes() {
    const labelBoxes = plotLabelBoxes(context.element)
    labelBoxes.selectedTime.set(undefined)
    labelBoxes.values.set([])
  }

  function hide() {
    clearLabelBoxes()
    guide.setAttribute('display', 'none')
    stemLayer.replaceChildren()
    pointLayer.replaceChildren()
    labelLayer.replaceChildren()
  }

  function findSamples(): readonly FoundSample[] {
    const options = handle.options.get().resolved
    const value = handle.value.get()
    const xBinding = binding()
    if (value === undefined || !xBinding || !hasPlace(xBinding)) return []
    const inView = inDomain(value, xBinding)
    return marksForRender(options, context.options.get().resolved.marks)
      .map((mark) => findSample(mark, value, inView, context, options))
      .filter((item) => item !== undefined)
  }

  let lastFound: readonly FoundSample[] = []
  /** A failing formatter is kept, so that only drawing reports it. */
  const found = context.scope.run(() =>
    reactive.computed<{ readonly series: readonly FoundSample[]; readonly error?: Error }>(() => {
      // A plot that does not draw keeps what it shows.
      if (context.suspended.get()) return { series: lastFound }
      try {
        lastFound = findSamples()
        return { series: lastFound }
      } catch (error) {
        return { series: [], error: error as Error }
      }
    }),
  )
  const points = context.scope.run(() =>
    reactive.computed(() =>
      Object.freeze(
        found
          .get()
          .series.map(({ point }) => point)
          .filter((point) => point !== undefined),
      ),
    ),
  )
  // Not read by the plot itself, so without a reader no values out of view are formatted.
  const samples = context.scope.run(() =>
    reactive.computed(() => Object.freeze(found.get().series.map(({ sample }) => sample()))),
  )

  function render() {
    if (context.suspended.get()) return
    const options = handle.options.get().resolved
    const value = handle.value.get()
    const xBinding = binding()
    const plot = context.regions.get().plot
    const size = context.size.get()
    const theme = context.theme.get()
    const { error } = found.get()
    if (error) throw error
    if (value === undefined || !xBinding || !hasPlace(xBinding) || !inDomain(value, xBinding)) {
      hide()
      return
    }
    const x = xBinding.project(value)
    const labelBoxes = plotLabelBoxes(context.element)
    const now = labelBoxes.now.get()
    const obstacles = [...(now?.fixed ? [now.box] : []), ...labelBoxes.markers.get()]

    guide.removeAttribute('display')
    const bottom = plot.y + plot.height
    line.setAttribute('x1', String(x))
    line.setAttribute('x2', String(x))
    line.setAttribute('y1', String(plot.y))
    line.setAttribute('y2', String(bottom))
    hitLine.setAttribute('x1', String(x))
    hitLine.setAttribute('x2', String(x))
    hitLine.setAttribute('y1', String(plot.y))
    hitLine.setAttribute('y2', String(bottom))

    handleGroup.dataset.draggable = String(options.draggable)
    hitLine.setAttribute('pointer-events', options.draggable ? 'stroke' : 'none')
    calloutBackground.setAttribute('pointer-events', options.draggable ? 'all' : 'none')
    handleGroup.style.cursor = options.draggable ? 'ew-resize' : ''
    handleGroup.style.touchAction = options.draggable ? 'none' : ''

    calloutText.textContent =
      options.format?.(value) ?? displayInspectionValue(value, context, options.x, 2)
    const calloutHeight = theme.fonts.tooltip.size + 10
    calloutBackground.setAttribute('fill', theme.tooltipBackground)
    calloutText.setAttribute('fill', theme.tooltipColor)
    applyFont(calloutText, theme.fonts.tooltip)
    calloutText.setAttribute('y', String(calloutHeight / 2))
    const calloutWidth = calloutText.getComputedTextLength() + 12
    calloutBackground.setAttribute('width', String(calloutWidth))
    calloutBackground.setAttribute('height', String(calloutHeight))
    const calloutX = Math.max(0, Math.min(size.width - calloutWidth, x - calloutWidth / 2))
    const calloutY = Math.max(0, Math.min(size.height - calloutHeight, bottom))
    callout.setAttribute('transform', `translate(${calloutX} ${calloutY})`)
    labelBoxes.selectedTime.set(
      xBinding.scale.kind === 'time'
        ? { x: calloutX, y: calloutY, width: calloutWidth, height: calloutHeight }
        : undefined,
    )

    stemLayer.replaceChildren()
    pointLayer.replaceChildren()
    labelLayer.replaceChildren()
    const drawn = points.get()
    if (!drawn.length) {
      labelBoxes.values.set([])
      return
    }
    const values = renderCrossSectionLabels(drawn, {
      context,
      options,
      theme,
      plot,
      lineX: x,
      obstacles,
      layers: { stems: stemLayer, points: pointLayer, labels: labelLayer },
    })
    labelBoxes.values.set(values)
  }

  let dragFrame: number | undefined
  function reportDrag() {
    dragFrame = undefined
    const value = handle.value.get()
    if (value !== undefined) handle.options.get().resolved.onDrag?.(value)
  }

  function finish(event?: PointerEvent) {
    if (activePointer === undefined || (event && event.pointerId !== activePointer)) return
    const pointerId = activePointer
    activePointer = undefined
    if (captured && context.element.hasPointerCapture(pointerId)) {
      context.element.releasePointerCapture(pointerId)
    }
    captured = false
    if (dragFrame !== undefined) {
      cancelAnimationFrame(dragFrame)
      reportDrag()
    }
    if (dragChanged) notifyCrossSectionChange(handle)
    dragChanged = false
  }

  context.on('pointerdown', (event) => {
    if (
      !handle.options.get().resolved.draggable ||
      activePointer !== undefined ||
      !event.isPrimary ||
      event.button !== 0 ||
      !(event.target instanceof Element) ||
      !event.target.closest('[data-cross-section-handle]')
    ) {
      return
    }
    activePointer = event.pointerId
    dragChanged = false
    if (event.isTrusted) {
      context.element.setPointerCapture(event.pointerId)
      captured = true
    }
    event.preventDefault()
  })
  context.on('pointermove', (event) => {
    if (activePointer !== event.pointerId) return
    const position = context.locate(event)
    const xBinding = binding()
    if (!position || !xBinding) return
    const domain = xBinding.scale.domain.get()
    const next = Math.max(
      Number(domain[0]),
      Math.min(Number(domain[1]), xBinding.invert(position.svgX)),
    )
    if (Number.isFinite(next) && next !== handle.value.get()) {
      handle.setValue(next)
      dragChanged = true
      dragFrame ??= requestAnimationFrame(reportDrag)
      render()
    }
    event.preventDefault()
  })
  context.on('pointerup', finish)
  context.on('pointercancel', finish)
  context.on('lostpointercapture', finish)

  const check = (options: Readonly<CrossSectionSelectOptions>, value: number | undefined) =>
    validateOptions(options, value, {
      marks: context.options.get().resolved.marks,
      scaleKind: (name) => context.scales[name]?.scale.kind,
      direction: context.direction,
    })
  const current = () => check(handle.options.get().resolved, handle.value.get())
  const stopValidation = validatePlotUpdates(
    validateCrossSectionSelectUpdates,
    handle,
    check,
    current,
  )
  current()
  const disconnect = connectCrossSection(handle, {
    points: () => points.get(),
    samples: () => samples.get(),
  })
  context.scope.run(() => reactive.effect(render))
  return {
    destroy() {
      finish()
      stopValidation()
      disconnect()
      clearLabelBoxes()
      guide.remove()
    },
  }
}

export const crossSectionSelectDefinition: PluginDefinition<CrossSectionSelectHandle> = {
  name: 'crossSectionSelect',
  is: isCrossSectionSelectHandle,
  validate(handle, context) {
    if (context.coordinateSystem !== 'cartesian') {
      throw new Error('The crossSectionSelect plugin supports Cartesian plots only.')
    }
    if (context.plugins.filter(isCrossSectionSelectHandle).length > 1) {
      throw new Error('A plot can install at most one crossSectionSelect plugin.')
    }
    validateOptions(handle.options.get().resolved, handle.value.get(), {
      marks: context.marks,
      scaleKind: (name) => context.scales[name]?.kind,
      direction: context.direction,
    })
  },
  install: installCrossSectionSelect,
  imageCopy: (handle) =>
    crossSectionSelect(handle.value.get(), undefined, {
      ...handle.options.get().resolved,
      draggable: false,
      onDrag: undefined,
    }),
}

export function crossSectionSelect(
  initialValue: number | null | undefined,
  callback?: (value: number) => void,
  initial: OptionPatch<CrossSectionSelectOptions> = {},
): CrossSectionSelectHandle {
  return registerPlugin(
    createCrossSectionSelectHandle(initialValue, callback, initial),
    crossSectionSelectDefinition,
  )
}
