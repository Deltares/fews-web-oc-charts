import {
  createOptionState,
  type OptionPatch,
  type OptionStateSnapshot,
} from '../../../core/options.js'
import type { ReadonlySignal } from '../../../core/reactive.js'
import { optionSignal, reactive } from '../../../core/runtime.js'
import { validateKeys } from '../../../core/validation.js'
import type { ScaleHandle, ScaleValue } from '../../../scales/scale.js'

export type TouchGesturesAxis = 'x' | 'y'

export interface TouchGesturesOptions {
  /**
   * The direction in which a finger reads, moves and zooms, e.g. 'x' for a time axis and 'y' for
   * the height axis of a vertical profile. The other direction scrolls the page.
   */
  axis: TouchGesturesAxis
}

export interface TouchGesturesHandle {
  readonly options: ReadonlySignal<OptionStateSnapshot<TouchGesturesOptions>>
  /**
   * The value at the reading line, on the first scale along `axis`; undefined without a line. It
   * stays while the line is out of view.
   */
  readonly value: ReadonlySignal<ScaleValue | undefined>
  /** Places the reading line; undefined removes it, also when a linked plot has set it. */
  setValue(value: ScaleValue | undefined): void
  update(patch: OptionPatch<TouchGesturesOptions>): void
}

export interface Reading {
  readonly value: ScaleValue
  /** The place along the other axis, as a fraction of the plot. */
  readonly across: number
}

/** A plot that uses a handle. */
export interface TouchGesturesPlot {
  /** Removes the line of a linked plot. */
  clear(): void
  /** The scale that the line is on. */
  scale(): ScaleHandle | undefined
}

/** The side of a handle that the installed plugin uses. */
export interface TouchGesturesState {
  readonly reading: ReadonlySignal<Reading | undefined>
  setReading(reading: Reading | undefined): void
  readonly plots: ReadonlySet<TouchGesturesPlot>
  connect(plot: TouchGesturesPlot): () => void
}

const states = new WeakMap<object, TouchGesturesState>()
const optionKeys = ['axis']

export function isTouchGesturesHandle(value: object): value is TouchGesturesHandle {
  return states.has(value)
}

export function touchGesturesState(handle: TouchGesturesHandle): TouchGesturesState {
  const state = states.get(handle)
  if (!state) throw new Error('Expected a touchGestures handle.')
  return state
}

function validateValue(value: ScaleValue | undefined) {
  if (value === undefined || typeof value === 'string' || Number.isFinite(value)) return
  throw new TypeError('touchGestures value must be a finite number, a category or undefined.')
}

export function touchGestures(
  initial: OptionPatch<TouchGesturesOptions> = {},
): TouchGesturesHandle {
  validateKeys(initial, optionKeys, 'touchGestures')
  const state = createOptionState<TouchGesturesOptions>(initial, {
    defaults: () => ({ axis: 'x' }),
    validate({ axis }) {
      if (axis !== 'x' && axis !== 'y') throw new Error('touchGestures.axis must be x or y.')
    },
  })
  const optionState = optionSignal(state)
  const reading = reactive.signal<Reading | undefined>(
    undefined,
    (left, right) => left?.value === right?.value && left?.across === right?.across,
  )
  const plots = new Set<TouchGesturesPlot>()
  const handle: TouchGesturesHandle = Object.freeze({
    options: optionState.snapshot,
    value: reactive.register<ScaleValue | undefined>({
      get: () => reading.get()?.value,
      get version() {
        return reading.version
      },
    }),
    setValue(value: ScaleValue | undefined) {
      validateValue(value)
      reading.set(value === undefined ? undefined : Object.freeze({ value, across: 0.5 }))
      if (value === undefined) for (const plot of plots) plot.clear()
    },
    update(patch: OptionPatch<TouchGesturesOptions>) {
      validateKeys(patch, optionKeys, 'touchGestures')
      if (!state.update(patch)) return
      // A value of the other axis means nothing here.
      reading.set(undefined)
      optionState.publish()
    },
  })
  states.set(handle, {
    reading,
    setReading: (next) => reading.set(next),
    plots,
    connect(plot) {
      plots.add(plot)
      return () => {
        plots.delete(plot)
      }
    },
  })
  return handle
}
