import {
  createOptionState,
  type OptionPatch,
  type OptionStateSnapshot,
} from '../../core/options.js'
import { optionSignal } from '../../core/runtime.js'
import type { ReadonlySignal } from '../../core/reactive.js'
import { finiteNonnegative, validateKeys } from '../../core/validation.js'
import type { ScaleValue } from '../../scales/scale.js'
import { setSemantics, splitSemantics, type AxisSemanticOptions } from '../semantics.js'

export type AxisSide = 'top' | 'right' | 'bottom' | 'left' | 'angular' | 'radial'
export type AxisStyle = 'default' | 'classic' | 'compact'

export interface AxisOptions {
  /**
   * `default` and `classic` axes, or `compact` (#318): a 13 px band outside the top or bottom of
   * the plot with 8 px labels, 2.5 px ticks and a 0.75 px baseline along the plot edge, for small
   * plots such as a map lens. Compact axes draw no caption; colours follow `currentColor` and the
   * `fews-chart-compact-axis` class, the font family is inherited.
   */
  style: AxisStyle
  crossAt?: { scale: string; value: ScaleValue }
  id?: string
  position: AxisSide
  label: string
  /** Caption unit text. Empty: the scale's display unit and datum when it declares a `unit`. */
  unit: string
  grid: boolean
  /**
   * SVG dash pattern for this axis's gridlines, e.g. `'2'` for the FEWS dotted grid.
   * Undefined draws solid hairlines. The classic zero line stays solid.
   */
  gridDasharray?: string
  tickCount: number
  labelAngle: number
  locale?: string
  timeZone?: string
  /**
   * Formats a tick label. On a scale with a display conversion (`scale.unit.display`, #292) it
   * receives the display value, not the scale value.
   */
  format?: (value: ScaleValue) => string
  /**
   * Where tick lines are drawn, in the scale's state (before the display conversion, #292), e.g.
   * every bin edge. Replaces the computed ticks; values outside the (zoomed) domain are skipped.
   * Default and compact cartesian axes only.
   */
  tickValues?: readonly ScaleValue[]
  /**
   * Which values get a label, in the scale's state; a value need not have a tick line. Defaults
   * to the tick values. Default and compact cartesian axes only.
   */
  labelValues?: readonly ScaleValue[]
  /**
   * Compact axes only: `after-last` appends the unit (the axis's `unit`, else the scale's display
   * unit and datum) to the last label, e.g. `2.5 m`. The last label is the rightmost one, so on a
   * reversed scale it is the smallest value. Default `hidden`.
   */
  unitPosition?: 'hidden' | 'after-last'
}

/**
 * Contract keys accepted by `axis()` and `update()` beside `AxisOptions` (#291). `semantics` is
 * validated, copied and carried, never rendered, and replaced as a whole by `update()`.
 */
export interface AxisSemanticsInput {
  semantics?: AxisSemanticOptions
}

export interface AxisHandle {
  readonly scale: string
  readonly options: ReadonlySignal<OptionStateSnapshot<AxisOptions>>
  update(patch: OptionPatch<AxisOptions> & AxisSemanticsInput): void
}

const handles = new WeakSet<object>()
const validators = new WeakMap<AxisHandle, Set<(options: Readonly<AxisOptions>) => void>>()
export const isAxisHandle = (value: object): value is AxisHandle => handles.has(value)

export function validateAxisUpdates(
  handle: AxisHandle,
  validate: (options: Readonly<AxisOptions>) => void,
): () => void {
  const consumers = validators.get(handle)
  if (!consumers) throw new Error('Expected an axis handle.')
  consumers.add(validate)
  return () => {
    consumers.delete(validate)
  }
}

function validateCrossAt(crossAt: AxisOptions['crossAt']) {
  if (crossAt === undefined) return
  validateKeys(crossAt, ['scale', 'value'], 'axis.crossAt')
  if (typeof crossAt.scale !== 'string' || !crossAt.scale) {
    throw new Error('axis.crossAt.scale must name a plot scale.')
  }
  const value = crossAt.value
  if (typeof value !== 'string' && !(typeof value === 'number' && Number.isFinite(value))) {
    throw new TypeError('axis.crossAt.value must be a finite number or string.')
  }
}

function validateTimeFormat(options: Readonly<AxisOptions>) {
  if (options.locale !== undefined && typeof options.locale !== 'string') {
    throw new Error('axis.locale must be a string.')
  }
  if (options.timeZone !== undefined && typeof options.timeZone !== 'string') {
    throw new Error('axis.timeZone must be a string.')
  }
  if (options.locale !== undefined || options.timeZone !== undefined) {
    new Intl.DateTimeFormat(options.locale, { timeZone: options.timeZone }).resolvedOptions()
  }
}

function validateValues(values: readonly ScaleValue[] | undefined, name: string) {
  if (values === undefined) return
  if (!Array.isArray(values)) throw new TypeError(`axis.${name} must be an array.`)
  for (const value of values) {
    if (typeof value !== 'string' && !(typeof value === 'number' && Number.isFinite(value))) {
      throw new TypeError(`axis.${name} must contain finite numbers or strings.`)
    }
  }
}

function validateExplicitTicks(options: Readonly<AxisOptions>) {
  validateValues(options.tickValues, 'tickValues')
  validateValues(options.labelValues, 'labelValues')
  if (options.tickValues === undefined && options.labelValues === undefined) return
  if (options.style === 'classic') {
    throw new Error('axis.tickValues and axis.labelValues require style default or compact.')
  }
  if (options.position === 'angular' || options.position === 'radial') {
    throw new Error('axis.tickValues and axis.labelValues require a cartesian position.')
  }
}

function validateCompact(options: Readonly<AxisOptions>) {
  if (options.position !== 'top' && options.position !== 'bottom') {
    throw new Error(
      'axis.style compact requires position top or bottom; a compact y axis is not available.',
    )
  }
  if (options.crossAt) throw new Error('axis.style compact does not support crossAt.')
  if (options.labelAngle !== 0) throw new Error('axis.style compact requires labelAngle 0.')
  if (
    options.unitPosition !== undefined &&
    !['hidden', 'after-last'].includes(options.unitPosition)
  ) {
    throw new Error('axis.unitPosition must be hidden or after-last.')
  }
}

export function axis(
  scale: string,
  input: OptionPatch<AxisOptions> & AxisSemanticsInput = {},
): AxisHandle {
  if (typeof scale !== 'string' || scale.length === 0) throw new Error('axis.scale must be a name.')
  const keys = [
    'style',
    'crossAt',
    'id',
    'position',
    'label',
    'unit',
    'grid',
    'gridDasharray',
    'tickCount',
    'labelAngle',
    'locale',
    'timeZone',
    'format',
    'tickValues',
    'labelValues',
    'unitPosition',
  ]
  const consumers = new Set<(options: Readonly<AxisOptions>) => void>()
  const { options: initial, semantics } = splitSemantics(input, 'axis', 'axis')
  validateKeys(initial, keys, 'axis')
  const state = createOptionState<AxisOptions>(initial, {
    defaults: () => ({
      style: 'default',
      position: 'left',
      label: '',
      unit: '',
      grid: false,
      tickCount: 6,
      labelAngle: 0,
    }),
    validate(options) {
      if (!['default', 'classic', 'compact'].includes(options.style)) {
        throw new Error('axis.style must be default, classic or compact.')
      }
      validateCrossAt(options.crossAt)
      if (!['top', 'right', 'bottom', 'left', 'angular', 'radial'].includes(options.position)) {
        throw new Error('axis.position must be a cartesian side, angular or radial.')
      }
      finiteNonnegative(options.tickCount, 'axis.tickCount')
      if (!Number.isInteger(options.tickCount) || options.tickCount === 0) {
        throw new Error('axis.tickCount must be a positive integer.')
      }
      if (!Number.isFinite(options.labelAngle)) throw new Error('axis.labelAngle must be finite.')
      if (typeof options.label !== 'string' || typeof options.unit !== 'string') {
        throw new TypeError('axis.label and axis.unit must be strings.')
      }
      if (typeof options.grid !== 'boolean') throw new Error('axis.grid must be boolean.')
      if (
        options.gridDasharray !== undefined &&
        (typeof options.gridDasharray !== 'string' || !options.gridDasharray.trim())
      ) {
        throw new TypeError('axis.gridDasharray must be a non-empty string.')
      }
      if (options.id !== undefined && (typeof options.id !== 'string' || !options.id)) {
        throw new Error('axis.id must be a nonempty string.')
      }
      if (options.format !== undefined && typeof options.format !== 'function') {
        throw new Error('axis.format must be a function.')
      }
      validateTimeFormat(options)
      validateExplicitTicks(options)
      if (options.style === 'compact') validateCompact(options)
      else if (options.unitPosition !== undefined) {
        throw new Error('axis.unitPosition requires style compact.')
      }
      for (const validate of consumers) validate(options)
    },
  })
  const optionState = optionSignal(state)
  const options = optionState.snapshot
  const handle: AxisHandle = {
    scale,
    options,
    update(request) {
      const split = splitSemantics(request, 'axis', 'axis')
      const patch = split.options
      validateKeys(patch, keys, 'axis')
      if (Object.hasOwn(patch, 'id') && patch.id !== state.getSnapshot().resolved.id) {
        throw new Error('axis.id is immutable; replace the axis handle instead.')
      }
      if (state.update(patch)) optionState.publish()
      if (split.present) setSemantics(handle, split.semantics)
    },
  }
  handles.add(handle)
  validators.set(handle, consumers)
  setSemantics(handle, semantics)
  return Object.freeze(handle)
}
