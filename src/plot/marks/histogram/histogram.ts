import {
  createOptionState,
  type OptionPatch,
  type OptionStateSnapshot,
} from '../../../core/options.js'
import type { ReadonlySignal } from '../../../core/reactive.js'
import { optionSignal, untracked } from '../../../core/runtime.js'
import { validateKeys } from '../../../core/validation.js'
import { setSemantics, splitSemantics, type MarkSemanticsInput } from '../../semantics.js'
import { setMarkUnit, splitMarkUnit, type MarkUnitInput } from '../../units.js'
import {
  createTable,
  isTableStore,
  validateTableUpdates,
  type TableStore,
  type TableView,
} from '../../../data-store/table.js'
import { bar, type BarMark, type BarOptions } from '../bar/bar.js'

export interface HistogramOptions extends Pick<
  BarOptions,
  | 'renderer'
  | 'id'
  | 'x'
  | 'scales'
  | 'orientation'
  | 'visible'
  | 'label'
  | 'legendGroup'
  | 'fill'
  | 'opacity'
  | 'stroke'
  | 'strokeWidth'
> {
  /** Exact equal-width bin count, or complete, strictly increasing bin edges. */
  bins: number | readonly number[]
  /** Sample domain for a bin count; explicit bin edges define their own domain. */
  domain?: readonly [number, number]
  normalization: 'count' | 'probability' | 'density'
}

export interface HistogramBin {
  readonly start: number
  readonly end: number
  readonly count: number
  readonly value: number
}

export interface HistogramMark {
  readonly id: string | undefined
  readonly x: string
  readonly y: string
  readonly data: TableStore
  readonly bins: readonly HistogramBin[]
  readonly options: ReadonlySignal<OptionStateSnapshot<HistogramOptions>>
  update(patch: OptionPatch<HistogramOptions> & MarkSemanticsInput & MarkUnitInput): void
}

const handles = new WeakSet<object>()
const validators = new WeakMap<HistogramMark, Set<(candidate: BarMark) => void>>()
const bars = new WeakMap<
  HistogramMark,
  { bins: readonly HistogramBin[]; version: number; mark: BarMark }
>()
export const isHistogramMark = (value: object): value is HistogramMark => handles.has(value)

function validateBinning(data: TableView, options: Readonly<HistogramOptions>) {
  if (data.kind(options.x) !== 'number')
    throw new Error('histogram.x requires a numeric/time table column.')
  if (typeof options.bins === 'number') {
    if (!Number.isSafeInteger(options.bins) || options.bins < 1)
      throw new RangeError('histogram.bins must be a positive safe integer.')
  } else if (!Array.isArray(options.bins) || options.bins.length < 2) {
    throw new RangeError('histogram.bins requires at least two explicit edges.')
  }
  const edges = typeof options.bins === 'number' ? options.domain : options.bins
  if (options.domain !== undefined) {
    if (typeof options.bins !== 'number')
      throw new Error('histogram.domain and explicit bin edges are mutually exclusive.')
    if (!Array.isArray(options.domain) || options.domain.length !== 2)
      throw new RangeError('histogram.domain requires two ascending finite values.')
  }
  if (
    edges?.some((edge, index) => !Number.isFinite(edge) || (index > 0 && edge <= edges[index - 1]))
  )
    throw new RangeError('Histogram edges must be finite and strictly increasing.')
  if (!['count', 'probability', 'density'].includes(options.normalization))
    throw new Error('histogram.normalization must be count, probability or density.')
}

function binEdges(data: TableView, options: Readonly<HistogramOptions>): readonly number[] {
  if (typeof options.bins !== 'number') return options.bins
  const count = options.bins
  let low = options.domain?.[0] ?? Infinity
  let high = options.domain?.[1] ?? -Infinity
  if (!options.domain) {
    for (let row = 0; row < data.length; row += 1) {
      const value = Number(data.valueAt(options.x, row))
      if (!Number.isFinite(value)) continue
      low = Math.min(low, value)
      high = Math.max(high, value)
    }
    if (low > high) return []
    if (low === high) {
      const padding = Math.max(0.5, Math.abs(low) * 0.01)
      low -= padding
      high += padding
    }
  }
  return Array.from({ length: count + 1 }, (_, index) => {
    const ratio = index / count
    if (index === 0) return low
    if (index === count) return high
    return low * (1 - ratio) + high * ratio
  })
}

function binCounts(data: TableView, x: string, edges: readonly number[]) {
  const counts = new Float64Array(edges.length - 1)
  let total = 0
  for (let row = 0; row < data.length; row += 1) {
    const value = Number(data.valueAt(x, row))
    if (!Number.isFinite(value) || value < edges[0] || value > edges.at(-1)!) continue
    // Right bisect puts an interior edge in the following bin; the final edge stays in the last.
    let low = 1
    let high = edges.length - 1
    while (low < high) {
      const middle = Math.floor((low + high) / 2)
      if (value < edges[middle]) high = middle
      else low = middle + 1
    }
    counts[low - 1] += 1
    total += 1
  }
  return { counts, total }
}

function computeBins(
  data: TableView,
  options: Readonly<HistogramOptions>,
): readonly HistogramBin[] {
  validateBinning(data, options)
  const edges = binEdges(data, options)
  if (!edges.length) return Object.freeze([])
  for (let index = 1; index < edges.length; index += 1) {
    const width = edges[index] - edges[index - 1]
    if (!Number.isFinite(edges[index - 1]) || !Number.isFinite(width) || width <= 0)
      throw new RangeError('Histogram bin widths must be positive, finite and representable.')
  }
  const { counts, total } = binCounts(data, options.x, edges)
  return Object.freeze(
    Array.from(counts, (count, index) => {
      const start = edges[index]
      const end = edges[index + 1]
      const probability = total ? count / total : 0
      let value: number
      if (options.normalization === 'count') value = count
      else if (options.normalization === 'probability') value = probability
      else value = probability / (end - start)
      if (!Number.isFinite(value)) throw new RangeError('Histogram density must be finite.')
      return Object.freeze({ start, end, count, value })
    }),
  )
}

function binTable(bins: readonly HistogramBin[]) {
  return createTable({
    row: bins.map((_, index) => index),
    start: bins.map((bin) => bin.start),
    end: bins.map((bin) => bin.end),
    value: bins.map((bin) => bin.value),
  })
}

function barOptions(options: Readonly<HistogramOptions>): OptionPatch<BarOptions> {
  const { bins: _bins, domain: _domain, normalization: _normalization, ...style } = options
  return {
    ...style,
    x: 'start',
    y: 'value',
    interval: { start: 'start', end: 'end' },
    groupPadding: 0,
    layerPadding: 0,
  }
}

export function histogram(
  data: TableStore,
  input: OptionPatch<HistogramOptions> & MarkSemanticsInput & MarkUnitInput,
): HistogramMark {
  if (!data || !isTableStore(data)) throw new TypeError('histogram requires a createTable store.')
  const keys = [
    'renderer',
    'id',
    'x',
    'scales',
    'orientation',
    'visible',
    'label',
    'legendGroup',
    'fill',
    'opacity',
    'stroke',
    'strokeWidth',
    'bins',
    'domain',
    'normalization',
  ]
  const consumers = new Set<(candidate: BarMark) => void>()
  let cachedKey: string | undefined
  let cachedVersion: number | undefined
  let cachedBins: readonly HistogramBin[]
  function bins(options: Readonly<HistogramOptions>) {
    const key = JSON.stringify([options.x, options.bins, options.domain, options.normalization])
    if (key !== cachedKey || cachedVersion !== data.version) {
      const result = computeBins(data, options)
      cachedKey = key
      cachedVersion = data.version
      cachedBins = result
    }
    return cachedBins
  }
  const { options: semanticFree, semantics } = splitSemantics(input, 'histogram', 'mark')
  const { options: initial, unit } = splitMarkUnit(semanticFree, 'histogram')
  validateKeys(initial, keys, 'histogram')
  const state = createOptionState<HistogramOptions>(initial, {
    defaults: () => ({
      renderer: 'svg',
      x: '',
      scales: { x: '', y: '' },
      orientation: 'vertical',
      visible: true,
      label: '',
      opacity: 1,
      strokeWidth: 0,
      bins: 10,
      normalization: 'count',
    }),
    validate(options) {
      validateBinning(data, options)
      const candidate = bar(binTable(bins(options)), barOptions(options))
      for (const consumer of consumers) consumer(candidate)
    },
  })
  const signals = optionSignal(state)
  const mark: HistogramMark = Object.freeze({
    data,
    options: signals.snapshot,
    get id() {
      return state.getSnapshot().resolved.id
    },
    get x() {
      const options = state.getSnapshot().resolved
      return options.orientation === 'vertical' ? options.scales.x : options.scales.y
    },
    get y() {
      const options = state.getSnapshot().resolved
      return options.orientation === 'vertical' ? options.scales.y : options.scales.x
    },
    get bins() {
      return bins(signals.snapshot.get().resolved)
    },
    update(request: OptionPatch<HistogramOptions> & MarkSemanticsInput & MarkUnitInput) {
      const split = splitSemantics(request, 'histogram', 'mark')
      const unitSplit = splitMarkUnit(split.options, 'histogram')
      const patch = unitSplit.options
      validateKeys(patch, keys, 'histogram')
      if (Object.hasOwn(patch, 'id') && patch.id !== mark.id)
        throw new Error('histogram.id is immutable.')
      if (state.update(patch)) signals.publish()
      if (split.present) setSemantics(mark, split.semantics)
      if (unitSplit.present) setMarkUnit(mark, unitSplit.unit)
    },
  })
  const check = (candidate: TableView) => {
    computeBins(candidate, state.getSnapshot().resolved)
  }
  validateTableUpdates(data, check)
  setSemantics(mark, semantics)
  setMarkUnit(mark, unit)
  handles.add(mark)
  validators.set(mark, consumers)
  return mark
}

export function histogramBar(mark: HistogramMark): BarMark {
  // Only the source table/options are reactive dependencies; the interval table is derived.
  const bins = mark.bins
  const options = mark.options.get().resolved
  const version = mark.options.version
  return untracked(() => {
    let cached = bars.get(mark)
    if (cached?.bins !== bins) {
      cached = { bins, version, mark: bar(binTable(bins), barOptions(options)) }
      bars.set(mark, cached)
    } else if (cached.version !== version) {
      cached.mark.update(barOptions(options))
      cached.version = version
    }
    return cached.mark
  })
}

export function validateHistogramUpdates(
  mark: HistogramMark,
  validate: (candidate: BarMark) => void,
) {
  const entries = validators.get(mark)
  if (!entries) throw new TypeError('Expected a histogram mark.')
  entries.add(validate)
  return () => entries.delete(validate)
}
