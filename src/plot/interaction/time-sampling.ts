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
  /** The nearest valid row from `index` on, in one direction. Default: by trying each row. */
  validFrom?(index: number, direction: 1 | -1): number | undefined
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

type PointMark = LineMark | SeriesMark
type TimeSampledMark = PointMark | BarMark | StackedAreaMark | EnsembleMark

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

function firstValid(index: number, direction: 1 | -1, rows: TimeRows) {
  if (rows.validFrom) return rows.validFrom(index, direction)
  let row = index
  while (row >= 0 && row < rows.length && !rows.valid(row)) row += direction
  return row >= 0 && row < rows.length ? row : undefined
}

/** The nearest valid rows at or before, and at or after, `time`. */
function validAround(time: number, low: number, rows: TimeRows) {
  const before = low < rows.length && rows.xAt(low) === time ? low : low - 1
  return { last: firstValid(before, -1, rows), next: firstValid(low, 1, rows) }
}

/** The distance from a row to the nearest other time in the rows; infinite for a lone time. */
function nearestStep(index: number, rows: Pick<TimeRows, 'length' | 'xAt'>) {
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
function touchesEnd(
  time: number,
  index: number,
  rows: Pick<TimeRows, 'length' | 'xAt'>,
  reach: number,
) {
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

/** Like `sampleRows`, but the nearest valid row counts up to a fixed distance, inclusive. */
function sampleWithin(time: number, rows: TimeRows, tolerance: number): RowSample {
  const { last, next } = validAround(time, firstAtOrAfter(time, rows), rows)
  const both = last !== undefined && next !== undefined
  const index = both ? nearestRow(time, last, next, rows) : (last ?? next)
  if (index !== undefined && Math.abs(rows.xAt(index) - time) <= tolerance) {
    return { state: 'value', index, last, next }
  }
  const state = last === undefined ? 'notStarted' : 'ended'
  return { state: both || index === undefined ? 'gap' : state, index: undefined, last, next }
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

/** Rows without a value that are tried one by one before all of them are looked up at once. */
const MAX_TRIES = 16

interface ValidRows {
  readonly version: unknown
  readonly length: number
  /** Per row the nearest valid one at or before it (-1: none), and at or after it (length). */
  readonly before: Int32Array
  readonly after: Int32Array
}

const validRows = new WeakMap<PointMark, ValidRows>()

function lookUpValidRows(length: number, version: unknown, valid: TimeRows['valid']): ValidRows {
  const before = new Int32Array(length)
  const after = new Int32Array(length)
  let nearest = -1
  for (let index = 0; index < length; index += 1) {
    if (valid(index)) nearest = index
    before[index] = nearest
  }
  nearest = length
  for (let index = length - 1; index >= 0; index -= 1) {
    if (before[index] === index) nearest = index
    after[index] = nearest
  }
  return { version, length, before, after }
}

/** Finds valid rows without passing a long run of missing values again for every time. */
function validSearch(
  mark: PointMark,
  length: number,
  version: unknown,
  valid: TimeRows['valid'],
): NonNullable<TimeRows['validFrom']> {
  return (index, direction) => {
    let row = index
    for (let tries = 0; tries < MAX_TRIES; tries += 1) {
      if (row < 0 || row >= length) return undefined
      if (valid(row)) return row
      row += direction
    }
    if (row < 0 || row >= length) return undefined
    let cached = validRows.get(mark)
    if (cached?.version !== version || cached?.length !== length) {
      cached = lookUpValidRows(length, version, valid)
      validRows.set(mark, cached)
    }
    const found = (direction === 1 ? cached.after : cached.before)[row]
    return found >= 0 && found < length ? found : undefined
  }
}

interface PointRows {
  readonly rows: TimeRows
  /** The index in the mark's data of a row. */
  dataIndex(this: void, row: number): number
}

/** The points of a line or series in ascending time; undefined when it is hidden. */
function pointRows(mark: PointMark, y: ScaleBinding): PointRows | undefined {
  // A log scale has no place for zero and below.
  const positive = y.scale.kind === 'log'
  const drawable = (value: unknown) =>
    typeof value === 'number' && Number.isFinite(value) && (!positive || value > 0)
  if (isSeriesMark(mark)) {
    mark.options.get()
    const { data } = mark
    const { version, length } = data
    if (!mark.visible) return undefined
    const valid = (index: number) => drawable(data.yAt(index))
    const validFrom = validSearch(mark, length, `${version} ${positive}`, valid)
    return { rows: { length, xAt: data.xAt, valid, validFrom }, dataIndex: (row) => row }
  }
  if (!isStaticMarkVisible(mark)) return undefined
  const order = orderedRows(mark.xValues)
  const dataIndex = order ? (row: number) => order[row] : (row: number) => row
  const length = order?.length ?? mark.xValues.length
  const valid = (row: number) => drawable(mark.yValues[dataIndex(row)])
  return {
    rows: {
      length,
      xAt: (row) => mark.xValues[dataIndex(row)] as number,
      valid,
      validFrom: validSearch(mark, length, positive, valid),
    },
    dataIndex,
  }
}

/** `POINTER_PRECISION` and `END_REACH` in x units, around a position in pixels. */
function pixelReach(x: ScaleBinding, position: number) {
  const time = Number(x.invert(position))
  const duration = (px: number) => Math.abs(Number(x.invert(position + px)) - time)
  return { precision: duration(POINTER_PRECISION), reach: duration(END_REACH) }
}

/** Dates are whole milliseconds, so a fraction is only rounding, as of a time from a pixel. */
const TIME_PRECISION = 0.5

/**
 * What a line or series has at exactly `time`, with indices in its data; undefined when it is
 * hidden. The rule is that of the tooltip, without its tolerances in pixels: those are for a
 * pointer, and would make the state depend on the zoom. A `tolerance` replaces the rule by a
 * fixed distance.
 */
export function pointSampleAt(
  mark: PointMark,
  time: number,
  { x, y }: { readonly x: ScaleBinding; readonly y: ScaleBinding },
  tolerance?: number,
): RowSample | undefined {
  const points = pointRows(mark, y)
  if (!points) return undefined
  const { rows, dataIndex } = points
  const precision = x.scale.kind === 'time' ? TIME_PRECISION : 0
  const { state, index, last, next } =
    tolerance === undefined
      ? sampleRows(time, rows, precision)
      : sampleWithin(time, rows, tolerance)
  const inData = (row: number | undefined) => (row === undefined ? undefined : dataIndex(row))
  return { state, index: inData(index), last: inData(last), next: inData(next) }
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

function pointSamples(mark: PointMark, context: Sampling): readonly TimeSample[] {
  const points = pointRows(mark, context.y)
  if (!points) return []
  const { rows, dataIndex } = points
  return [
    sample(rows, context, (row) => pointHitAt(mark, dataIndex(row), context, context.point, 'x')),
  ]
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
  const sampling: Sampling = { ...context, x, y, time, ...pixelReach(x, context.point.x) }
  if (isBarMark(mark) || isStackedAreaMark(mark)) return compositeSamples(mark, sampling)
  if (isEnsembleMark(mark)) return ensembleSamples(mark, sampling)
  return pointSamples(mark, sampling)
}
