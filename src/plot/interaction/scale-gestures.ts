import { withSource, type DomainChangeSource } from '../../core/runtime.js'
import { pauseScaleAutoscale, scaleStatus, type ScaleBinding } from '../../scales/scale.js'
import type { PlotContext } from '../plugins/plugin-definition.js'
import { isValidScaleDomain } from '../scales/scale-domain.js'

export type GestureAxis = 'x' | 'y'

export interface ContinuousScale {
  readonly name: string
  readonly binding: ScaleBinding
  readonly orientation: GestureAxis
}

export interface DomainChange {
  readonly binding: ScaleBinding
  readonly domain: readonly number[]
}

/** The scales along `axes` that a gesture can move: all but band scales. */
export function continuousScales(
  context: Pick<PlotContext, 'scales' | 'direction'>,
  axes: ReadonlySet<string>,
): ContinuousScale[] {
  return Object.entries(context.scales).flatMap(([name, binding]) => {
    const orientation = context.direction(name)
    if (
      (orientation !== 'x' && orientation !== 'y') ||
      !axes.has(orientation) ||
      binding.scale.kind === 'band'
    ) {
      return []
    }
    return [{ name, binding, orientation }]
  })
}

/** Moves a scale so that the value at one SVG pixel comes to lie at another. */
export function panScale(binding: ScaleBinding, fromPixel: number, toPixel: number) {
  const before = binding.invert(fromPixel)
  const after = binding.invert(toPixel)
  const domain = binding.scale.domain.get()
  const shiftDomain = (value: number) =>
    binding.scale.kind === 'log' ? value * (before / after) : value + before - after
  const nextDomain = domain.map((value) => shiftDomain(Number(value)))
  if (!isValidScaleDomain(binding.scale.kind, nextDomain)) return
  withSource('pan', () => scaleStatus(binding.scale).setExact(nextDomain))
}

/** Two fingers along an axis, in SVG pixels. */
export interface Pinch {
  readonly middle: number
  readonly distance: number
}

/** The domain that keeps the value between two fingers there, or undefined without a valid one. */
export function pinchedDomain(binding: ScaleBinding, from: Pinch, to: Pinch) {
  const ratio = from.distance / to.distance
  const domain = binding.scale.domain
    .get()
    .map((value) => binding.invert(from.middle + (binding.project(value) - to.middle) * ratio))
  return isValidScaleDomain(binding.scale.kind, domain) && domain[0] < domain[1]
    ? domain
    : undefined
}

/**
 * Remembers scales before a gesture. The returned function undoes the gesture: `moved` get their
 * domain back, and `held` are released if the gesture held them.
 */
export function saveScales(
  source: DomainChangeSource,
  moved: readonly ContinuousScale[],
  held: readonly ContinuousScale[] = [],
): () => void {
  const restores = moved.map(({ binding }) => scaleStatus(binding.scale).save())
  const free = held
    .map(({ binding }) => scaleStatus(binding.scale))
    .filter((status) => !status.held.get())
  return () =>
    withSource(source, () => {
      for (const restore of restores) restore()
      for (const status of free) status.release()
    })
}

/**
 * Zooms scales as one gesture. The scales in `held` keep their domain for as long as that lasts,
 * instead of following the data that is left in view. With `exact`, for a gesture of many steps,
 * the domains are not rounded or padded.
 */
export function zoomScales(
  changes: readonly DomainChange[],
  held: readonly ContinuousScale[],
  { exact = false } = {},
) {
  if (!changes.length) return
  withSource('zoom', () => {
    const causes = changes.map(({ binding }) => binding.scale)
    const others = held.map(({ binding }) => binding.scale)
    for (const scale of others) pauseScaleAutoscale(scale, causes)
    for (const { binding, domain } of changes) {
      if (exact) scaleStatus(binding.scale).setExact(domain)
      else binding.scale.update({ domain })
    }
    // A zoom to the whole range zooms nothing.
    for (const scale of others) scaleStatus(scale).releaseAfterZoom()
  })
}

const pinchListeners = new WeakMap<SVGSVGElement, () => void>()

/** Tells the zoom plugin of a plot about a pinch, which another plugin handles. */
export function onPinch(element: SVGSVGElement, listener: () => void): () => void {
  pinchListeners.set(element, listener)
  return () => {
    if (pinchListeners.get(element) === listener) pinchListeners.delete(element)
  }
}

export function notifyPinch(element: SVGSVGElement) {
  pinchListeners.get(element)?.()
}
