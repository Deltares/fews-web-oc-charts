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
   * How a mark's value at the selection is found. Off (the default): the first point at or after
   * the selection, as for values that hold until their time. On: the point on the drawn line, and
   * none outside the line's points or next to a missing value.
   */
  interpolate: boolean
  /**
   * What to show for a series without a value at the selection. `last` (the default) falls back
   * to the last valid point, as if its value were current. The other modes show a value only when
   * a valid point lies within `tolerance` of the selection. For a series that ended before the
   * selection, `ended` then shows an open marker at its last valid point with a muted label, and
   * `hide` shows nothing. A gap, and a series that has not started yet, show nothing in both.
   */
  missing: CrossSectionMissing
  /**
   * How far from the selection a valid point still counts as current, in x units (milliseconds on
   * a time scale), inclusive. Defaults to less than one local step of each series. Not used by
   * `missing: 'last'`.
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

export interface CrossSectionSelectHandle {
  readonly options: ReadonlySignal<OptionStateSnapshot<CrossSectionSelectOptions>>
  /** The selected value; undefined when nothing is selected. */
  readonly value: ReadonlySignal<number | undefined>
  readonly currentData: ReadonlySignal<readonly CrossSectionPoint[]>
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
const valueSubscribers = new WeakMap<
  CrossSectionSelectHandle,
  (points: readonly CrossSectionPoint[]) => void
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
  const currentData = reactive.signal<readonly CrossSectionPoint[]>(Object.freeze([]))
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
    value: {
      get: () => value.get(),
      get version() {
        return value.version
      },
    },
    currentData: {
      get: () => currentData.get(),
      get version() {
        return currentData.version
      },
    },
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
  valueSubscribers.set(handle, (points) => currentData.set(points))
  handleCallbacks.set(handle, callback)
  return handle
}

export function publishCrossSectionData(
  handle: CrossSectionSelectHandle,
  points: readonly CrossSectionPoint[],
) {
  valueSubscribers.get(handle)?.(points)
}

export function notifyCrossSectionChange(handle: CrossSectionSelectHandle) {
  const value = handle.value.get()
  if (value !== undefined) handleCallbacks.get(handle)?.(value)
}

export function isCrossSectionMark(value: object): value is CrossSectionMark {
  return isLineMark(value) || isSeriesMark(value)
}
