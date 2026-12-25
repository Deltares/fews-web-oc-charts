import type { ScaleBinding } from '../../scales/scale.js'
import { barEndpoints, barLayers, isBarMark, type BarMark } from '../marks/bar/bar.js'
import { barRowSpan } from '../marks/bar/bar-geometry.js'
import { stepInterval } from '../marks/ensemble/ensemble-curve.js'
import { isEnsembleMark, type EnsembleMark } from '../marks/ensemble/ensemble.js'
import { isLineMark, type LineMark, type LineValues } from '../marks/line/line.js'
import { isSeriesMark, type SeriesMark } from '../marks/line/series.js'
import type { MarkHit } from '../marks/mark-definition.js'
import {
  isStackedAreaMark,
  stackedAreaEndpoints,
  type StackedAreaMark,
} from '../marks/stacked-area/stacked-area.js'
import { isStaticMarkVisible } from '../marks/static-legend.js'
import { regularStep } from '../plugins/cross-section-select/missing-values.js'
import { compositeHitAt } from './composite-hit-testing.js'
import { ensembleHitAt, ensembleRowCheck } from './ensemble-hit-testing.js'
import { pointHitAt } from './point-hit-testing.js'

/**
 * What a series has at an inspected time: a `value`, or none because its last value is earlier
 * (`ended`), its first value is later (`notStarted`), or values are missing there (`gap`).
 */
export type TimeSampleState = 'value' | 'ended' | 'notStarted' | 'gap'

/** Rows of a mark in ascending time. */
export interface TimeRows {
  readonly length: number
  xAt(index: number): number
  /** Whether the row has a value that can be drawn. */
  valid(index: number): boolean
  /** The time over which the row is drawn, for bars and step curves. */
  span?(index: number): readonly [number, number]
}

export interface RowSample {
  readonly state: TimeSampleState
  /** The row with the current value; undefined unless `state` is 'value'. */
  readonly index: number | undefined
  /** The nearest valid rows at or before, and at or after, the inspected time. */
  readonly last: number | undefined
  readonly next: number | undefined
}

/** The part of a mark that is inspected as one series: the mark, or one of its layers. */
export interface TimeSample {
  readonly state: TimeSampleState
  readonly hit: MarkHit | undefined
  readonly lastX: number | undefined
  readonly nextX: number | undefined
  readonly layer: { readonly id: string; readonly label: string | undefined } | undefined
}

export interface TimeSamplingContext {
  readonly scales: Readonly<Record<string, ScaleBinding>>
  readonly point: { readonly x: number; readonly y: number }
}

type TimeSampledMark = LineMark | SeriesMark | BarMark | StackedAreaMark | EnsembleMark

/** Pointer coordinates are whole pixels, so a sample this near can be meant exactly. */
const POINTER_PRECISION = 0.5

/** The radius of a marker in pixels: this far outside a series the pointer is still on its end. */
const END_REACH = 4

/** An interval this much longer than the usual step has rows missing in it. */
const LONG_STEP = 1.5

function firstAtOrAfter(time: number, rows: TimeRows) {
  let low = 0
  let high = rows.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (rows.xAt(middle) < time) low = middle + 1
    else high = middle
  }
  return low
}

function nearestRow(time: number, before: number, after: number, rows: TimeRows) {
  return rows.xAt(after) - time < time - rows.xAt(before) ? after : before
}

/**
 * The row drawn at `time`: `null` when that is a row without a value, and `undefined` when
 * nothing is drawn there. Only bars and step curves are drawn over a time span.
 */
function drawnRow(time: number, near: readonly number[], rows: TimeRows, precision: number) {
  if (!rows.span) return undefined
  const covering = near
    .filter((index) => {
      const [from, to] = rows.span!(index)
      return time >= from - precision && time <= to + precision
    })
    .sort((a, b) => Math.abs(rows.xAt(a) - time) - Math.abs(rows.xAt(b) - time))
  return covering.find((index) => rows.valid(index)) ?? (covering.length ? null : undefined)
}

/** The nearest valid rows at or before, and at or after, `time`. */
function validAround(time: number, low: number, rows: TimeRows) {
  let after = low
  while (after < rows.length && !rows.valid(after)) after += 1
  let before = low < rows.length && rows.xAt(low) === time ? low : low - 1
  while (before >= 0 && !rows.valid(before)) before -= 1
  return {
    last: before >= 0 ? before : undefined,
    next: after < rows.length ? after : undefined,
  }
}

/** The distance from a row to the nearest other time in the rows; infinite for a lone time. */
function nearestStep(index: number, rows: TimeRows) {
  const time = rows.xAt(index)
  let before = index - 1
  while (before >= 0 && rows.xAt(before) === time) before -= 1
  let after = index + 1
  while (after < rows.length && rows.xAt(after) === time) after += 1
  return Math.min(
    before >= 0 ? time - rows.xAt(before) : Infinity,
    after < rows.length ? rows.xAt(after) - time : Infinity,
  )
}

/** Whether `time` is outside the values but still on the first or last one, `index`. */
function touchesEnd(time: number, index: number, rows: TimeRows, reach: number) {
  const distance = Math.abs(rows.xAt(index) - time)
  return distance <= reach && distance <= nearestStep(index, rows) / 2
}

/** Of rows with the same time as `index`, looking in one direction, the first with a value. */
function validAtSameTime(index: number, direction: 1 | -1, rows: TimeRows) {
  const time = rows.xAt(index)
  let row = index
  while (row >= 0 && row < rows.length && rows.xAt(row) === time) {
    if (rows.valid(row)) return row
    row += direction
  }
  return undefined
}

/** The row that counts between the rows `low - 1` and `low`; undefined in a gap. */
function currentRow(time: number, low: number, rows: TimeRows) {
  const row = nearestRow(time, low - 1, low, rows)
  const nearest = validAtSameTime(row, row === low ? 1 : -1, rows)
  if (nearest === undefined) return undefined
  const interval = rows.xAt(low) - rows.xAt(low - 1)
  const step = regularStep(low, rows) ?? interval
  const incomplete = interval > step * LONG_STEP
  return incomplete && Math.abs(rows.xAt(nearest) - time) > step / 2 ? undefined : nearest
}

/**
 * Finds what is current at `time`. Between two rows that is the nearest one, so a value is never
 * further away than half a step. Before the first and after the last value there is none, except
 * within `reach` of it, at most half a step. When rows are missing in a series with a usual step,
 * each remaining row counts for half that step.
 */
export function sampleRows(time: number, rows: TimeRows, precision = 0, reach = 0): RowSample {
  const low = firstAtOrAfter(time, rows)
  const { last, next } = validAround(time, low, rows)
  const result = (state: TimeSampleState, index?: number): RowSample => ({
    state,
    index,
    last,
    next,
  })

  const valid = [last, next].filter((index) => index !== undefined)
  const exact = valid
    .filter((index) => Math.abs(rows.xAt(index) - time) <= precision)
    .sort((a, b) => Math.abs(rows.xAt(a) - time) - Math.abs(rows.xAt(b) - time))
  if (exact.length) return result('value', exact[0])

  const adjacent = [low - 1, low].filter((index) => index >= 0 && index < rows.length)
  const drawn = drawnRow(time, [...new Set([...adjacent, ...valid])], rows, precision)
  if (typeof drawn === 'number') return result('value', drawn)
  const end = last === undefined || next === undefined ? (last ?? next) : undefined
  if (end !== undefined && touchesEnd(time, end, rows, reach)) return result('value', end)
  if (last === undefined) return result(next === undefined ? 'gap' : 'notStarted')
  if (next === undefined) return result('ended')
  if (drawn === null) return result('gap')

  const nearest = currentRow(time, low, rows)
  return nearest === undefined ? result('gap') : result('value', nearest)
}

interface OrderedRows {
  readonly length: number
  /** Rows with a time in ascending order; undefined when all rows are already so. */
  readonly rows: readonly number[] | undefined
}

const orders = new WeakMap<LineValues, OrderedRows>()

/** Static lines may have rows without a time, or in any order. */
function orderedRows(values: LineValues): readonly number[] | undefined {
  const cached = orders.get(values)
  if (cached?.length === values.length) return cached.rows
  const time = (index: number) => values[index] as number
  const rows: number[] = []
  let ordered = true
  for (let index = 0; index < values.length; index += 1) {
    if (!Number.isFinite(values[index])) continue
    if (rows.length && time(index) < time(rows.at(-1)!)) ordered = false
    rows.push(index)
  }
  if (!ordered) rows.sort((a, b) => time(a) - time(b))
  const result = ordered && rows.length === values.length ? undefined : rows
  orders.set(values, { length: values.length, rows: result })
  return result
}

function sample(
  rows: TimeRows,
  context: { readonly time: number; readonly precision: number; readonly reach: number },
  hitAt: (index: number) => MarkHit | undefined,
  layer?: TimeSample['layer'],
): TimeSample {
  const { state, index, last, next } = sampleRows(
    context.time,
    rows,
    context.precision,
    context.reach,
  )
  return {
    state,
    hit: index === undefined ? undefined : hitAt(index),
    lastX: last === undefined ? undefined : rows.xAt(last),
    nextX: next === undefined ? undefined : rows.xAt(next),
    layer,
  }
}

interface Sampling extends TimeSamplingContext {
  readonly x: ScaleBinding
  readonly y: ScaleBinding
  readonly time: number
  /** `POINTER_PRECISION` and `END_REACH` in time. */
  readonly precision: number
  readonly reach: number
}

function pointSamples(mark: LineMark | SeriesMark, context: Sampling): readonly TimeSample[] {
  let rows: TimeRows
  let row = (index: number) => index
  const hit = (index: number) => pointHitAt(mark, index, context, context.point, 'x')
  if (isSeriesMark(mark)) {
    mark.options.get()
    const _version = mark.data.version
    if (!mark.visible) return []
    rows = {
      length: mark.data.length,
      xAt: mark.data.xAt,
      valid: (index) => hit(index) !== undefined,
    }
  } else {
    if (!isStaticMarkVisible(mark)) return []
    const order = orderedRows(mark.xValues)
    if (order) row = (index) => order[index]
    rows = {
      length: order?.length ?? mark.xValues.length,
      xAt: (index) => mark.xValues[row(index)] as number,
      valid: (index) => hit(row(index)) !== undefined,
    }
  }
  return [sample(rows, context, (index) => hit(row(index)))]
}

function compositeSamples(mark: BarMark | StackedAreaMark, context: Sampling) {
  const options = mark.options.get().resolved
  const _version = mark.data.version
  if (!options.visible) return []
  const bars = isBarMark(mark)
  const layout = bars ? barEndpoints(mark) : stackedAreaEndpoints(mark)
  const layers = bars ? barLayers(mark.options.get().resolved) : mark.options.get().resolved.layers
  return layout.layers.flatMap((endpoint) => {
    const layer = layers.find((candidate) => candidate.id === endpoint.id)
    if (!layer || layer.visible === false) return []
    const rows: TimeRows = {
      length: mark.data.length,
      xAt: (index) => Number(mark.data.valueAt(options.x, index)),
      valid: (index) =>
        Number.isFinite(endpoint.lowerAt(index)) &&
        Number.isFinite(endpoint.upperAt(index)) &&
        Number.isFinite(mark.data.valueAt(layer.y, index)),
      span: bars
        ? (index) => {
            const [from, to] = barRowSpan(mark, context.x, index)!.map((px) =>
              Number(context.x.invert(px)),
            )
            return from < to ? [from, to] : [to, from]
          }
        : undefined,
    }
    const single = bars && !mark.options.get().resolved.layers
    return [
      sample(
        rows,
        context,
        (index) => compositeHitAt(mark, endpoint.id, index, context.scales, context.point),
        { id: layer.id, label: single ? layer.label : layer.label || layer.id },
      ),
    ]
  })
}

function ensembleSamples(mark: EnsembleMark, context: Sampling): readonly TimeSample[] {
  const options = mark.options.get().resolved
  const store = mark.data
  const _version = store.version
  if (!options.visible) return []
  const { curve } = options
  const rows: TimeRows = {
    length: store.length,
    xAt: (index) => store.xAt(index),
    valid: ensembleRowCheck(mark),
    span: curve === 'linear' ? undefined : (index) => stepInterval(store, curve, index),
  }
  return [
    sample(rows, context, (index) =>
      ensembleHitAt(mark, index, context.scales, context.point, 'x'),
    ),
  ]
}

function isTimeSampled(mark: object): mark is TimeSampledMark {
  return (
    isLineMark(mark) ||
    isSeriesMark(mark) ||
    isBarMark(mark) ||
    isStackedAreaMark(mark) ||
    isEnsembleMark(mark)
  )
}

/**
 * What a mark has at the time under `point`, one sample per series in it; none for a hidden mark.
 * Returns undefined for a mark that is not a series in time.
 */
export function timeSamples(
  mark: { readonly x: string; readonly y: string },
  context: TimeSamplingContext,
): readonly TimeSample[] | undefined {
  const x = context.scales[mark.x]
  const y = context.scales[mark.y]
  if (!x || !y || x.scale.kind !== 'time' || !isTimeSampled(mark)) return undefined
  const time = Number(x.invert(context.point.x))
  if (!Number.isFinite(time)) return undefined
  const duration = (px: number) => Math.abs(Number(x.invert(context.point.x + px)) - time)
  const sampling: Sampling = {
    ...context,
    x,
    y,
    time,
    precision: duration(POINTER_PRECISION),
    reach: duration(END_REACH),
  }
  if (isBarMark(mark) || isStackedAreaMark(mark)) return compositeSamples(mark, sampling)
  if (isEnsembleMark(mark)) return ensembleSamples(mark, sampling)
  return pointSamples(mark, sampling)
}
