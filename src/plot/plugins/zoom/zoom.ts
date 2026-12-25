import {
  createOptionState,
  type OptionPatch,
  type OptionStateSnapshot,
} from '../../../core/options.js'
import { optionSignal, reactive } from '../../../core/runtime.js'
import type { ReadonlySignal } from '../../../core/reactive.js'
import { validateKeys } from '../../../core/validation.js'
import { scaleStatus, type NumericDomain, type ScaleHandle } from '../../../scales/scale.js'
import { ModifierKey } from '../../../Utils/modifierKey.js'

export type ZoomMode = 'x' | 'y' | 'xy' | 'auto'
export type ZoomWheelMode = Exclude<ZoomMode, 'auto'> | 'none'
export type ZoomResetMode = 'initial' | 'full' | 'toggle'

export interface ZoomOptions {
  id?: string
  /** Directions affected by box zoom and reset; also limits wheel directions. */
  mode: ZoomMode
  wheel: ZoomWheelMode
  /** Required modifier for box zoom; also the default for wheel zoom. */
  modifier: ModifierKey
  /** Required modifier for wheel zoom. When omitted, uses modifier. */
  wheelModifier?: ModifierKey
  reset: ZoomResetMode
}

export interface ZoomState {
  /** Whether a zoom, wheel, pan or brush changed a domain that was not reset since. */
  readonly zoomed: boolean
  /** The names of the scales that this applies to, or else of those that a zoom still holds. */
  readonly zoomedScales: readonly string[]
  /** The visible domain of every continuous x and y scale, by name. */
  readonly domains: Readonly<Record<string, NumericDomain>>
}

export interface ZoomHandle {
  /**
   * Follows the plots the handle is installed in, for every way to zoom. When plots use the same
   * name for different scales, `domains` has that of the first plot.
   */
  readonly state: ReadonlySignal<ZoomState>
  /**
   * Shows the unzoomed domains again according to the `reset` option: with 'initial' the domain
   * that the application set last, and with 'toggle' it never zooms back in. Also resets panned
   * scales outside `mode`. Does nothing when nothing is zoomed.
   */
  reset(): void
  readonly options: ReadonlySignal<OptionStateSnapshot<ZoomOptions>>
  update(patch: OptionPatch<ZoomOptions>): void
}

const handles = new WeakSet<object>()

/** A plot in which a zoom handle is installed. */
export interface ZoomTarget {
  /** Its continuous x and y scales. */
  scales(): readonly { readonly name: string; readonly scale: ScaleHandle }[]
  /** Prepares a reset from the present domains; the result carries it out. */
  prepareReset(): () => void
}

const connections = new WeakMap<ZoomHandle, (target: ZoomTarget) => () => void>()

/** Adds a plot to the state of a zoom handle; returns a disposer. */
export function connectZoomTarget(handle: ZoomHandle, target: ZoomTarget): () => void {
  const connect = connections.get(handle)
  if (!connect) throw new Error('Expected a zoom handle.')
  return connect(target)
}

function readState(targets: readonly ZoomTarget[]): ZoomState {
  const domains: Record<string, NumericDomain> = {}
  const zoomedScales = new Set<string>()
  const heldScales = new Set<string>()
  for (const { name, scale } of targets.flatMap((target) => target.scales())) {
    const [from, to] = scale.domain.get().map(Number)
    if (!Object.hasOwn(domains, name)) domains[name] = Object.freeze([from, to] as const)
    if (scaleStatus(scale).zoomed.get()) zoomedScales.add(name)
    if (scaleStatus(scale).held.get()) heldScales.add(name)
  }
  // The zoom that holds a scale may be in another plot, or of a scale that was replaced.
  const names = zoomedScales.size ? zoomedScales : heldScales
  return Object.freeze({
    zoomed: names.size > 0,
    zoomedScales: Object.freeze([...names]),
    domains: Object.freeze(domains),
  })
}

function sameState(left: ZoomState, right: ZoomState) {
  const names = Object.keys(left.domains)
  return (
    left.zoomedScales.join('\n') === right.zoomedScales.join('\n') &&
    names.length === Object.keys(right.domains).length &&
    names.every((name) => {
      const other = right.domains[name]
      const domain = left.domains[name]
      return domain[0] === other?.[0] && domain[1] === other?.[1]
    })
  )
}

const optionKeys = ['id', 'mode', 'wheel', 'modifier', 'wheelModifier', 'reset']

export function isZoomHandle(value: object): value is ZoomHandle {
  return handles.has(value)
}

export function zoom(initial: OptionPatch<ZoomOptions> = {}): ZoomHandle {
  validateKeys(initial, optionKeys, 'zoom')
  const state = createOptionState<ZoomOptions>(initial, {
    defaults: () => ({
      mode: 'xy',
      wheel: 'none',
      modifier: ModifierKey.None,
      reset: 'initial',
    }),
    validate(options) {
      if (options.id !== undefined && (typeof options.id !== 'string' || !options.id)) {
        throw new Error('zoom.id must be a non-empty string.')
      }
      if (!['x', 'y', 'xy', 'auto'].includes(options.mode)) {
        throw new Error('zoom.mode must be x, y, xy or auto.')
      }
      if (!['none', 'x', 'y', 'xy'].includes(options.wheel)) {
        throw new Error('zoom.wheel must be none, x, y or xy.')
      }
      if (!Object.values(ModifierKey).includes(options.modifier)) {
        throw new Error('zoom.modifier must be none, ctrl or shift.')
      }
      if (
        options.wheelModifier !== undefined &&
        !Object.values(ModifierKey).includes(options.wheelModifier)
      ) {
        throw new Error('zoom.wheelModifier must be none, ctrl or shift.')
      }
      if (!['initial', 'full', 'toggle'].includes(options.reset)) {
        throw new Error('zoom.reset must be initial, full or toggle.')
      }
    },
  })
  const optionState = optionSignal(state)
  const targets = reactive.signal<readonly ZoomTarget[]>([])
  let lastState = readState([])
  let stateVersion = 0
  // Reads the signals of the plots each time, so the handle itself holds no subscriptions.
  function currentState() {
    const next = readState(targets.get())
    if (!sameState(lastState, next)) {
      lastState = next
      stateVersion += 1
    }
    return lastState
  }
  const zoomState = reactive.register<ZoomState>(
    {
      get: currentState,
      get version() {
        currentState()
        return stateVersion
      },
    },
    sameState,
  )
  const handle: ZoomHandle = Object.freeze({
    options: optionState.snapshot,
    state: zoomState,
    reset() {
      reactive.batch(() =>
        reactive.untracked(() => {
          if (!zoomState.get().zoomed) return
          // Plots can share scales, so all of them look before the first one resets.
          for (const run of targets.get().map((target) => target.prepareReset())) run()
        }),
      )
    },
    update(patch: OptionPatch<ZoomOptions>) {
      validateKeys(patch, optionKeys, 'zoom')
      if (state.update(patch)) optionState.publish()
    },
  })
  handles.add(handle)
  connections.set(handle, (target) => {
    targets.update((current) => [...current, target])
    return () => targets.update((current) => current.filter((item) => item !== target))
  })
  return handle
}
