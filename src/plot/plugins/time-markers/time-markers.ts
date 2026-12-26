import {
  createOptionState,
  type OptionPatch,
  type OptionStateSnapshot,
} from '../../../core/options.js'
import type { ReadonlySignal } from '../../../core/reactive.js'
import { optionSignal } from '../../../core/runtime.js'
import { validateKeys } from '../../../core/validation.js'
import { validateTimeMarkStyle, type TimeMarkStyle } from '../plain-time-label.js'

export interface TimeMarker {
  /** Unique within the plugin. */
  id: string
  /** Milliseconds since the epoch. */
  time: number | null | undefined
  /** Short text above the marker, such as "T0". Leave it empty for a marker without a label. */
  label: string
}

export interface TimeMarkersOptions {
  /** The time scale to mark. Defaults to the plot's only x-direction time scale. */
  x?: string
  /** The moments to mark. When labels do not fit next to each other, earlier entries go first. */
  markers: readonly TimeMarker[]
  /**
   * `plain` draws each label beside a dashed line that extends above the plot, without a triangle.
   * The font is that of `--fews-chart-time-label-font-*`.
   */
  style: TimeMarkStyle
}

export interface TimeMarkersHandle {
  readonly options: ReadonlySignal<OptionStateSnapshot<TimeMarkersOptions>>
  update(patch: OptionPatch<TimeMarkersOptions>): void
}

type Validator = (options: Readonly<TimeMarkersOptions>) => void

const validators = new WeakMap<object, Set<Validator>>()
const optionKeys = ['x', 'markers', 'style']
const markerKeys = ['id', 'time', 'label']

export function isTimeMarkersHandle(value: object): value is TimeMarkersHandle {
  return validators.has(value)
}

export function validateTimeMarkersUpdates(handle: TimeMarkersHandle, validate: Validator) {
  const consumers = validators.get(handle)
  if (!consumers) throw new Error('Expected a time markers handle.')
  consumers.add(validate)
  return () => consumers.delete(validate)
}

function validateMarkers(markers: readonly TimeMarker[]) {
  if (!Array.isArray(markers)) throw new TypeError('timeMarkers.markers must be an array.')
  const ids = new Set<string>()
  for (const marker of markers as readonly TimeMarker[]) {
    if (!marker || typeof marker !== 'object') {
      throw new TypeError('timeMarkers.markers must contain marker objects.')
    }
    validateKeys(marker, markerKeys, 'timeMarkers.markers')
    if (typeof marker.id !== 'string' || marker.id.length === 0) {
      throw new TypeError('timeMarkers.markers: id must be a non-empty string.')
    }
    if (ids.has(marker.id)) {
      throw new Error(`timeMarkers.markers: id "${marker.id}" is used more than once.`)
    }
    ids.add(marker.id)
    if (marker.time !== null && marker.time !== undefined && !Number.isFinite(marker.time)) {
      throw new TypeError('timeMarkers.markers: time must be a finite number, null or undefined.')
    }
    if (typeof marker.label !== 'string') {
      throw new TypeError('timeMarkers.markers: label must be a string.')
    }
  }
}

export function timeMarkers(initial: OptionPatch<TimeMarkersOptions> = {}): TimeMarkersHandle {
  validateKeys(initial, optionKeys, 'timeMarkers')
  const consumers = new Set<Validator>()
  const state = createOptionState<TimeMarkersOptions>(initial, {
    defaults: () => ({ x: undefined, markers: [], style: 'default' }),
    validate(options) {
      if (options.x !== undefined && (typeof options.x !== 'string' || options.x.length === 0)) {
        throw new TypeError('timeMarkers.x must name a time scale.')
      }
      validateMarkers(options.markers)
      validateTimeMarkStyle(options.style, 'timeMarkers')
      for (const validate of consumers) validate(options)
    },
  })
  const optionState = optionSignal(state)
  const handle: TimeMarkersHandle = Object.freeze({
    options: optionState.snapshot,
    update(patch: OptionPatch<TimeMarkersOptions>) {
      validateKeys(patch, optionKeys, 'timeMarkers')
      if (state.update(patch)) optionState.publish()
    },
  })
  validators.set(handle, consumers)
  return handle
}
