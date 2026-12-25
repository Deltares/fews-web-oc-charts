import {
  createOptionState,
  type OptionPatch,
  type OptionStateSnapshot,
} from '../../core/options.js'
import { optionSignal } from '../../core/runtime.js'
import type { ReadonlySignal } from '../../core/reactive.js'
import { finiteNonnegative, validateKeys } from '../../core/validation.js'
import { scaleStatus, type ScaleHandle, type ScaleValue } from '../../scales/scale.js'
import { setSemantics, splitSemantics, type AxisSemanticOptions } from '../semantics.js'

export type AxisSide = 'top' | 'right' | 'bottom' | 'left' | 'angular' | 'radial'
export interface AxisOptions {
  style: 'default' | 'classic'
  crossAt?: { scale: string; value: ScaleValue }
  id?: string
  position: AxisSide
  label: string
  unit: string
  grid: boolean
  /**
   * SVG dash pattern for this axis's gridlines, e.g. `'2'` for the FEWS dotted grid.
   * Undefined draws solid hairlines. The classic zero line stays solid.
   */
  gridDasharray?: string
  tickCount: number
  /**
   * What to draw while the scale has neither data nor a configured `domain` or `defaultDomain`.
   * 'domain' (the default) shows its fallback domain, such as 0 to 1. 'blank' leaves out the
   * ticks, their labels and the gridlines; the axis line and its label stay. 'blank-always' does
   * so for every scale without data, also one with a configured domain.
   */
  whenEmpty: 'domain' | 'blank' | 'blank-always'
  labelAngle: number
  locale?: string
  timeZone?: string
  format?: (value: ScaleValue) => string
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

/** Whether the axis leaves out its ticks, because its scale has no data. */
export function isBlankAxis(axis: AxisHandle, scale: ScaleHandle): boolean {
  const { whenEmpty } = axis.options.get().resolved
  if (whenEmpty === 'domain') return false
  const { empty, noData } = scaleStatus(scale)
  return empty.get() || (whenEmpty === 'blank-always' && noData.get())
}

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
    'whenEmpty',
    'labelAngle',
    'locale',
    'timeZone',
    'format',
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
      whenEmpty: 'domain',
      labelAngle: 0,
    }),
    validate(options) {
      if (!['default', 'classic'].includes(options.style)) {
        throw new Error('axis.style must be default or classic.')
      }
      validateCrossAt(options.crossAt)
      if (!['top', 'right', 'bottom', 'left', 'angular', 'radial'].includes(options.position)) {
        throw new Error('axis.position must be a cartesian side, angular or radial.')
      }
      if (!['domain', 'blank', 'blank-always'].includes(options.whenEmpty)) {
        throw new Error('axis.whenEmpty must be domain, blank or blank-always.')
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
