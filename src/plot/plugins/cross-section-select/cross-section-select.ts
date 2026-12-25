import {
  createOptionState,
  type OptionPatch,
  type OptionStateSnapshot,
} from '../../../core/options.js'
import type { ReadonlySignal } from '../../../core/reactive.js'
import { optionSignal, reactive } from '../../../core/runtime.js'
import { validateKeys } from '../../../core/validation.js'
import { isLineMark, type LineMark } from '../../marks/line/line.js'
import { isSeriesMark, type SeriesMark } from '../../marks/line/series.js'
import type { TimeSampleState } from '../../interaction/time-sampling.js'

export type CrossSectionMark = LineMark | SeriesMark
export type CrossSectionMarkFilter = 'all' | 'none' | readonly CrossSectionMark[]
/** What to show for a series without a value at the selection. */
export type CrossSectionMissing = 'last' | 'ended' | 'hide'
/** The color of the value labels. */
export type CrossSectionLabelColor = 'series' | 'neutral'

export interface CrossSectionSelectOptions {
  x: string
  marks: CrossSectionMarkFilter
  draggable: boolean
  /**
   * How a mark's value at the selection is found. On: the point on the drawn line. Off (the
   * default): one of its points, as `missing` tells.
   */
  interpolate: boolean
  /**
   * What to show for a series without a value at the selection. `last` (the default) shows the
   * first point at or after the selection, and falls back to the last valid point, as if its
   * value were current. The other modes find the value like the tooltip does: the nearest one, at
   * most half a step away, and none before the start or after the end of the series, except within
   * 4 pixels. For a series that ended before the selection, `ended` then shows an open marker at
   * its last valid point with a muted label, and `hide` shows nothing. A gap, and a series that
   * has not started yet, show nothing in both.
   */
  missing: CrossSectionMissing
  /**
   * How far from the selection the nearest valid point still counts as current, in x units
   * (milliseconds on a time scale), inclusive. By default the rule of the tooltip counts. Does not
   * change what `missing: 'last'` draws.
   */
  tolerance?: number
  /**
   * `series` (the default) colors the text of the value labels like the series. `neutral` uses the
   * tooltip text color, with a small mark in the series color in front of the value.
   */
  labelColor: CrossSectionLabelColor
  /**
   * Whether to draw the value labels. Without them, e.g. in a small plot, the markers, the
   * selected value below the line and `currentData` stay. Default: true.
   */
  showLabels: boolean
  /** Formats the selected x value in the callout. */
  format?: (value: number) => string
  /** Formats each mark's sample value in its label and in `currentData`. */
  formatValue?: CrossSectionValueFormatter
  /** Formats the x value of the last valid point in the label of a series that ended. */
  formatEndedAt?: (value: number, context: CrossSectionEndedContext) => string
  /**
   * Called with the selected value while the line is dragged, at most once per animation frame,
   * and with the final value just before the release callback. Not called by `setValue`.
   */
  onDrag?: (value: number) => void
}

export interface CrossSectionValueContext {
  readonly mark: CrossSectionMark
  /** The sample's x value: the selection itself when interpolated. */
  readonly x: number
  /** Index of the sample, or of the point before it when interpolated. */
  readonly index: number
  /** The default text: the value with the mark's `digits`, or the y-axis precision. */
  readonly defaultText: string
}

export interface CrossSectionEndedContext {
  readonly mark: CrossSectionMark
  /** The default text: the date and time of the x scale, or the number. */
  readonly defaultText: string
}

export type CrossSectionValueFormatter = (
  value: number,
  context: CrossSectionValueContext,
) => string

export interface CrossSectionPoint {
  readonly id: string | undefined
  readonly mark: CrossSectionMark
  readonly index: number
  readonly x: number
  readonly y: number
  readonly value: string
  readonly data: Readonly<{ x: number; y: number }>
  /** True for the last valid point of a series that ended before the selection. */
  readonly ended?: boolean
}

/**
 * What a series has at the selection: a `value`, or none because its last value is earlier
 * (`ended`), its first is later (`notStarted`), or values are missing there (`gap`).
 */
export type CrossSectionSampleState = TimeSampleState

/** What the plugin finds at the selection for one series. */
export interface CrossSectionSample {
  readonly id: string | undefined
  /** The mark's `label`, else its id or the default name that a tooltip shows. */
  readonly name: string
  readonly mark: CrossSectionMark
  readonly state: CrossSectionSampleState
  /**
   * The x value of the sample: of the current value, of the last one when the series `ended`, of
   * the first one when it has `notStarted`; undefined in a gap.
   */
  readonly x: number | undefined
  /** The value to mark for the series, also when it is out of view; undefined without one. */
  readonly y: number | undefined
  /** `y` as in the value label. */
  readonly value: string | undefined
  /** Whether the value is in view: false outside the visible x or y range, and without one. */
  readonly shown: boolean
}

export interface CrossSectionSelectHandle {
  readonly options: ReadonlySignal<OptionStateSnapshot<CrossSectionSelectOptions>>
  /** The selected value; undefined when nothing is selected. */
  readonly value: ReadonlySignal<number | undefined>
  /** The points that are drawn. */
  readonly currentData: ReadonlySignal<readonly CrossSectionPoint[]>
  /**
   * One entry per visible series in `marks`, also without a value at the selection; empty when
   * nothing is selected. Changes in the same frame as the plot.
   */
  readonly samples: ReadonlySignal<readonly CrossSectionSample[]>
  update(patch: OptionPatch<CrossSectionSelectOptions>): void
  /**
   * Changes the selected domain value without invoking the drag callback. Without a value,
   * `undefined` or `null`, nothing is drawn.
   */
  setValue(value: number | null | undefined): void
}

const handles = new WeakSet<object>()
const validators = new WeakMap<
  CrossSectionSelectHandle,
  Set<(options: Readonly<CrossSectionSelectOptions>, value: number | undefined) => void>
>()
/** What a plot finds at the selection. */
export interface CrossSectionResult {
  readonly points: readonly CrossSectionPoint[]
  readonly samples: readonly CrossSectionSample[]
}

const connections = new WeakMap<
  CrossSectionSelectHandle,
  (source: ReadonlySignal<CrossSectionResult>) => () => void
>()
const handleCallbacks = new WeakMap<
  CrossSectionSelectHandle,
  ((value: number) => void) | undefined
>()
const optionKeys = [
  'x',
  'marks',
  'draggable',
  'interpolate',
  'missing',
  'tolerance',
  'labelColor',
  'showLabels',
  'format',
  'formatValue',
  'formatEndedAt',
  'onDrag',
]

export function isCrossSectionSelectHandle(value: object): value is CrossSectionSelectHandle {
  return handles.has(value)
}

export function validateCrossSectionSelectUpdates(
  handle: CrossSectionSelectHandle,
  validate: (options: Readonly<CrossSectionSelectOptions>, value: number | undefined) => void,
) {
  const consumers = validators.get(handle)
  if (!consumers) throw new Error('Expected a cross-section select handle.')
  consumers.add(validate)
  return () => consumers.delete(validate)
}

const sameData = (a: CrossSectionPoint['data'], b: CrossSectionPoint['data']) =>
  Object.is(a.x, b.x) && Object.is(a.y, b.y)

function sameItem<T extends object>(left: T, right: T) {
  const keys = Object.keys(left) as (keyof T)[]
  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) =>
      key === 'data'
        ? sameData(left[key] as CrossSectionPoint['data'], right[key] as CrossSectionPoint['data'])
        : Object.is(left[key], right[key]),
    )
  )
}

/** Whether two lists have the same content, so there is nothing to report. */
const sameItems = <T extends object>(left: readonly T[], right: readonly T[]) =>
  left.length === right.length && left.every((item, index) => sameItem(item, right[index]))

export const noResult: CrossSectionResult = Object.freeze({
  points: Object.freeze([]),
  samples: Object.freeze([]),
})

/** A view that keeps the same list, and version, for as long as its content is the same. */
function stableView<T extends object>(read: () => readonly T[]): ReadonlySignal<readonly T[]> {
  let last: readonly T[] = Object.freeze([])
  let version = 0
  const get = () => {
    const next = read()
    if (!sameItems(last, next)) {
      last = next
      version += 1
    }
    return last
  }
  return reactive.register<readonly T[]>(
    {
      get,
      get version() {
        get()
        return version
      },
    },
    sameItems,
  )
}

function validateMarks(value: CrossSectionMarkFilter) {
  if (value === 'all' || value === 'none') return
  if (!Array.isArray(value) || value.some((mark) => !isLineMark(mark) && !isSeriesMark(mark))) {
    throw new TypeError(
      'crossSectionSelect.marks must be all, none, or an array of line/series marks.',
    )
  }
}

function validateValue(value: number | undefined) {
  if (value === undefined) return
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError('crossSectionSelect value must be a finite number.')
  }
}

export function crossSectionSelect(
  initialValue: number | null | undefined,
  callback?: (value: number) => void,
  initial: OptionPatch<CrossSectionSelectOptions> = {},
): CrossSectionSelectHandle {
  const first = initialValue ?? undefined
  validateValue(first)
  if (callback !== undefined && typeof callback !== 'function') {
    throw new TypeError('crossSectionSelect callback must be a function.')
  }
  validateKeys(initial, optionKeys, 'crossSectionSelect')
  const consumers = new Set<
    (options: Readonly<CrossSectionSelectOptions>, value: number | undefined) => void
  >()
  const value = reactive.signal(first)
  const sources = reactive.signal<readonly ReadonlySignal<CrossSectionResult>[]>([])
  // Derived, not published by the plot, so subscribers get a change in the frame that draws it.
  const result = () => sources.get().at(-1)?.get() ?? noResult
  const state = createOptionState<CrossSectionSelectOptions>(initial, {
    defaults: () => ({
      x: 'x',
      marks: 'all',
      draggable: false,
      interpolate: false,
      missing: 'last',
      tolerance: undefined,
      labelColor: 'series',
      showLabels: true,
      format: undefined,
      formatValue: undefined,
      formatEndedAt: undefined,
      onDrag: undefined,
    }),
    isAtomicReference: (value) => isLineMark(value) || isSeriesMark(value),
    validate(options) {
      if (typeof options.x !== 'string' || options.x.length === 0) {
        throw new TypeError('crossSectionSelect.x must name an x scale.')
      }
      validateMarks(options.marks)
      if (typeof options.draggable !== 'boolean') {
        throw new TypeError('crossSectionSelect.draggable must be boolean.')
      }
      for (const key of ['interpolate', 'showLabels'] as const) {
        if (typeof options[key] !== 'boolean') {
          throw new TypeError(`crossSectionSelect.${key} must be boolean.`)
        }
      }
      if (!['last', 'ended', 'hide'].includes(options.missing)) {
        throw new TypeError('crossSectionSelect.missing must be last, ended or hide.')
      }
      if (
        options.tolerance !== undefined &&
        !(Number.isFinite(options.tolerance) && options.tolerance >= 0)
      ) {
        throw new TypeError('crossSectionSelect.tolerance must be a non-negative number.')
      }
      if (!['series', 'neutral'].includes(options.labelColor)) {
        throw new TypeError('crossSectionSelect.labelColor must be series or neutral.')
      }
      for (const key of ['format', 'formatValue', 'formatEndedAt', 'onDrag'] as const) {
        if (options[key] !== undefined && typeof options[key] !== 'function') {
          throw new TypeError(`crossSectionSelect.${key} must be a function.`)
        }
      }
      for (const validate of consumers) validate(options, value.get())
    },
  })
  const optionState = optionSignal(state)
  const handle: CrossSectionSelectHandle = Object.freeze({
    options: optionState.snapshot,
    value: reactive.register<number | undefined>({
      get: () => value.get(),
      get version() {
        return value.version
      },
    }),
    currentData: stableView(() => result().points),
    samples: stableView(() => result().samples),
    update(patch: OptionPatch<CrossSectionSelectOptions>) {
      validateKeys(patch, optionKeys, 'crossSectionSelect')
      if (state.update(patch)) optionState.publish()
    },
    setValue(selected: number | null | undefined) {
      const next = selected ?? undefined
      validateValue(next)
      for (const validate of consumers) validate(state.getSnapshot().resolved, next)
      value.set(next)
    },
  })
  handles.add(handle)
  validators.set(handle, consumers)
  connections.set(handle, (source) => {
    sources.update((current) => [...current, source])
    return () => sources.update((current) => current.filter((item) => item !== source))
  })
  handleCallbacks.set(handle, callback)
  return handle
}

/** Lets a handle read what a plot finds; returns a disposer. */
export function connectCrossSection(
  handle: CrossSectionSelectHandle,
  source: ReadonlySignal<CrossSectionResult>,
): () => void {
  const connect = connections.get(handle)
  if (!connect) throw new Error('Expected a cross-section select handle.')
  return connect(source)
}

export function notifyCrossSectionChange(handle: CrossSectionSelectHandle) {
  const value = handle.value.get()
  if (value !== undefined) handleCallbacks.get(handle)?.(value)
}

export function isCrossSectionMark(value: object): value is CrossSectionMark {
  return isLineMark(value) || isSeriesMark(value)
}
