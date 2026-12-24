import { color } from 'd3-color'
import { scaleLinear } from 'd3-scale'
import { createOptionState, type OptionPatch, type OptionStateSnapshot } from '../core/options.js'
import type { ReadonlySignal } from '../core/reactive.js'
import { optionSignal } from '../core/runtime.js'
import { validateKeys } from '../core/validation.js'

export interface ColorScaleOptions {
  domain: readonly [number, number]
  /**
   * Ascending class breaks for a stepped scale: `colors[i]` applies from `breaks[i]` up to the next
   * break, and values below `breaks[0]` map to `unknown`. `domain` and `clamp` are then ignored.
   */
  breaks?: readonly number[]
  colors: readonly string[]
  clamp: boolean
  unknown: string
}

export interface ColorScale {
  readonly options: ReadonlySignal<OptionStateSnapshot<ColorScaleOptions>>
  map(value: number): string
  update(patch: OptionPatch<ColorScaleOptions>): void
}

const handles = new WeakSet<object>()
export const isColorScale = (value: object): value is ColorScale => handles.has(value)

/** Shared value-to-colour mapping, independent of positional plot scales. */
export function colorScale(initial: OptionPatch<ColorScaleOptions> = {}): ColorScale {
  const keys = ['domain', 'breaks', 'colors', 'clamp', 'unknown']
  validateKeys(initial, keys, 'colorScale')
  const state = createOptionState<ColorScaleOptions>(initial, {
    defaults: () => ({
      domain: [0, 1],
      colors: ['#f7fbff', '#08306b'],
      clamp: true,
      unknown: 'transparent',
    }),
    validate(options) {
      const { domain, breaks, colors } = options
      if (
        !Array.isArray(domain) ||
        domain.length !== 2 ||
        !Number.isFinite(domain[0]) ||
        !Number.isFinite(domain[1]) ||
        domain[0] > domain[1] ||
        !Number.isFinite(domain[1] - domain[0])
      )
        throw new Error('colorScale.domain must be an ascending pair with finite span.')
      if (
        breaks !== undefined &&
        (!Array.isArray(breaks) ||
          !breaks.length ||
          Array.from(breaks).some(
            (value, index) => !Number.isFinite(value) || (index > 0 && value <= breaks[index - 1]),
          ))
      )
        throw new Error('colorScale.breaks must contain finite, strictly increasing values.')
      if (
        !Array.isArray(colors) ||
        colors.length < (breaks ? 1 : 2) ||
        Array.from(colors).some((value) => typeof value !== 'string' || !color(value))
      )
        throw new Error('colorScale.colors requires at least two CSS colour literals.')
      if (breaks && colors.length !== breaks.length)
        throw new Error('colorScale.colors must have one colour per break.')
      if (typeof options.clamp !== 'boolean') throw new Error('colorScale.clamp must be boolean.')
      if (typeof options.unknown !== 'string' || !color(options.unknown))
        throw new Error('colorScale.unknown must be a CSS colour literal.')
    },
  })
  const signals = optionSignal(state)
  let version = -1
  let mapping = scaleLinear<string>()
  let options = signals.snapshot.get().resolved
  const handle: ColorScale = Object.freeze({
    options: signals.snapshot,
    map(value: number) {
      if (version !== signals.snapshot.version) {
        options = signals.snapshot.get().resolved
        mapping = scaleLinear<string>()
          .domain(options.colors.map((_, index) => index / (options.colors.length - 1)))
          .range([...options.colors])
          .clamp(options.clamp)
        version = signals.snapshot.version
      }
      if (!Number.isFinite(value)) return options.unknown
      if (options.breaks) {
        const index = options.breaks.findLastIndex((lower) => value >= lower)
        return index < 0 ? options.unknown : options.colors[index]
      }
      const [low, high] = options.domain
      return mapping(low === high ? 0.5 : (value - low) / (high - low))
    },
    update(patch: OptionPatch<ColorScaleOptions>) {
      validateKeys(patch, keys, 'colorScale')
      if (state.update(patch)) signals.publish()
    },
  })
  handles.add(handle)
  return handle
}
