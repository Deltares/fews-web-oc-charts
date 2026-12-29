import type { OptionPatch } from '../../../core/options.js'
import { reactive } from '../../../core/runtime.js'
import type { ScaleBinding, ScaleValue } from '../../../scales/scale.js'
import { matchesModifierKey } from '../../../Utils/modifierKey.js'
import { clearSharedPin } from '../../../sync/shared-pointer.js'
import { touchActionFor } from '../../interaction/gesture-modes.js'
import type { PlotPosition, PointerPin } from '../../interaction/pointer-hub.js'
import {
  continuousScales,
  notifyPinch,
  panScale,
  pinchedDomain,
  saveScales,
  zoomScales,
  type Pinch,
} from '../../interaction/scale-gestures.js'
import { claimTouchAction } from '../../interaction/touch-action.js'
import { isBrushHandle } from '../brush/brush.js'
import { clamp } from '../brush/brush-selection.js'
import { isCrosshairHandle } from '../crosshair/crosshair.js'
import type { PlotContext, PluginDefinition } from '../plugin-definition.js'
import { registerPlugin } from '../plugins.js'
import { isOnAxisStrip } from './axis-strip.js'
import {
  isTouchGesturesHandle,
  touchGestures as createTouchGesturesHandle,
  touchGesturesState,
  type Reading,
  type TouchGesturesHandle,
  type TouchGesturesOptions,
} from './touch-gestures.js'

/** How far a finger moves before it reads or pans, in CSS pixels. */
const dragThreshold = 4
/** How far a finger may move during a tap. */
const tapTolerance = 10
/**
 * The smallest distance along the axis that counts, in CSS pixels. Fingers that are above each other
 * have only the noise of a few pixels there, and its ratio would zoom wildly.
 */
const minimumPinch = 24
/** Smaller changes of a pinch are rounding errors. */
const pinchTolerance = 0.01

type Gesture =
  /** One finger is down, and did not show yet what it does. */
  | { readonly kind: 'press'; readonly id: number; readonly start: PlotPosition }
  | { readonly kind: 'read'; readonly id: number; readonly undo: () => void }
  | { readonly kind: 'pan'; readonly id: number; last: PlotPosition; readonly undo: () => void }
  | {
      readonly kind: 'pinch'
      readonly ids: readonly [number, number]
      last: Pinch
      readonly undo: () => void
    }

/** The pixel of a value, or undefined when the scale cannot have it. */
function pixelOf(binding: ScaleBinding, value: ScaleValue) {
  const { kind, domain } = binding.scale
  const possible =
    kind === 'band'
      ? domain.get().includes(value)
      : typeof value === 'number' && (kind !== 'log' || value > 0)
  return possible ? binding.project(value) + binding.bandwidth / 2 : undefined
}

const warned = new WeakSet<TouchGesturesHandle>()

function warnSharedHandle(handle: TouchGesturesHandle) {
  if (warned.has(handle)) return
  warned.add(handle)
  console.warn(
    'touchGestures: plots with a shared pointer but different scales cannot share one handle, so ' +
      'its reading line is removed. Create one touchGestures() per plot.',
  )
}

function installTouchGestures(handle: TouchGesturesHandle, context: PlotContext) {
  const { element } = context
  const state = touchGesturesState(handle)
  const touchAction = claimTouchAction(element, 'touchGestures')
  /** All fingers that are down on this plot. */
  const fingers = new Map<number, PlotPosition>()
  let gesture: Gesture | undefined
  let pinchFrame: number | undefined

  const axis = () => handle.options.get().resolved.axis
  const along = ({ svgX, svgY }: PlotPosition) => (axis() === 'x' ? svgX : svgY)

  function readingScale() {
    const direction = axis()
    return Object.entries(context.scales).find(([name]) => context.direction(name) === direction)
  }

  /** The place of the reading line in the plot as it is now. */
  function pinFor(reading: Reading | undefined): PointerPin | undefined {
    const scale = readingScale()
    if (!reading || !scale) return undefined
    const [name, binding] = scale
    const pixel = pixelOf(binding, reading.value)
    if (pixel === undefined) return undefined
    const { x, y, width, height } = context.regions.get().plot
    const horizontal = axis() === 'x'
    const [start, length] = horizontal ? [x, width] : [y, height]
    // At the edge, projecting back can end up a rounding error outside.
    const margin = 0.001
    return {
      svgX: horizontal ? pixel : x + reading.across * width,
      svgY: horizontal ? y + reading.across * height : pixel,
      scale: name,
      value: reading.value,
      inside:
        width > 0 && height > 0 && pixel >= start - margin && pixel <= start + length + margin,
    }
  }

  function read({ svgX, svgY }: PlotPosition) {
    const scale = readingScale()
    if (!scale) return
    const { x, y, width, height } = context.regions.get().plot
    const plotX = clamp(svgX, x, x + width)
    const plotY = clamp(svgY, y, y + height)
    const value = context.valuesAt(plotX, plotY).get(scale[0])
    if (value === undefined) return
    const across = axis() === 'x' ? (plotY - y) / height : (plotX - x) / width
    state.setReading(Object.freeze({ value, across }))
  }

  /** The pointer that this plot has together with others. */
  const linkedPointer = () =>
    context.options.get().resolved.plugins.find(isCrosshairHandle)?.options.get().resolved.pointer

  /** The line as it is now, also when a linked plot has placed it. */
  function currentReading(): Reading | undefined {
    const own = state.reading.get()
    const linked = linkedPointer()?.state.get()
    if (own || !linked?.pinned) return own
    const scale = readingScale()?.[1].scale
    const value = linked.values.find((entry) => entry.scale === scale)?.value
    return value === undefined ? undefined : { value, across: 0.5 }
  }

  /** Whether the line that replaces this one is the same one, on the scale of another plot. */
  function isReplacedByItself() {
    const linked = linkedPointer()?.state.get()
    const value = state.reading.get()?.value
    if (!linked?.pinned || value === undefined) return false
    const others = new Set([...state.plots].map((plot) => plot.scale()))
    others.delete(readingScale()?.[1].scale)
    return linked.values.some((entry) => entry.value === value && others.has(entry.scale))
  }

  const movableScales = () => continuousScales(context, new Set([axis()]))
  const otherScales = () => continuousScales(context, new Set([axis() === 'x' ? 'y' : 'x']))

  function startDrag({ id, start }: Extract<Gesture, { kind: 'press' }>): Gesture | undefined {
    const { axes } = context.options.get().resolved
    const onStrip = isOnAxisStrip(axis(), start, axes, context.regions.get())
    const scales = onStrip ? movableScales() : []
    if (scales.length) return { kind: 'pan', id, last: start, undo: saveScales(scales) }
    if (!start.inside) return undefined
    const before = currentReading()
    return { kind: 'read', id, undo: () => state.setReading(before) }
  }

  function pinchOf([first, second]: readonly [number, number]): Pinch {
    const one = along(fingers.get(first)!)
    const other = along(fingers.get(second)!)
    return { middle: (one + other) / 2, distance: Math.max(minimumPinch, Math.abs(one - other)) }
  }

  /** Zooms from one place of the fingers to the next; returns the place to go on from. */
  function pinch(from: Pinch, to: Pinch): Pinch {
    const moved = Math.abs(from.middle - to.middle)
    const spread = Math.abs(from.distance - to.distance)
    if (moved < pinchTolerance && spread < pinchTolerance) return from
    const changes = movableScales().flatMap(({ binding }) => {
      const domain = pinchedDomain(binding, from, to)
      return domain ? [{ binding, domain }] : []
    })
    if (!changes.length) return to
    zoomScales(changes, otherScales(), { exact: true })
    notifyPinch(element)
    return to
  }

  /** Once per frame: the fingers report one by one, so in between their distance is not real. */
  function applyPinch() {
    pinchFrame = undefined
    if (gesture?.kind === 'pinch') gesture.last = pinch(gesture.last, pinchOf(gesture.ids))
  }

  function stopPinchFrame() {
    if (pinchFrame === undefined) return false
    cancelAnimationFrame(pinchFrame)
    pinchFrame = undefined
    return true
  }

  function press(event: PointerEvent, position: PlotPosition) {
    const { pointerId: id } = event
    // Then no other finger is down, also not one that did not end properly.
    if (event.isPrimary) fingers.clear()
    const isFirst = !fingers.size
    fingers.set(id, position)
    // Moving the chart replaces the tick labels, and a finger may be on one.
    if (event.isTrusted) element.setPointerCapture(id)
    event.preventDefault()
    if (isFirst) {
      gesture = { kind: 'press', id, start: position }
    } else if (gesture && gesture.kind !== 'pinch') {
      const ids = [gesture.id, id] as const
      const first = gesture
      const undoPinch = saveScales(movableScales(), otherScales())
      const undo = () => {
        undoPinch()
        if (first.kind !== 'press') first.undo()
      }
      gesture = { kind: 'pinch', ids, last: pinchOf(ids), undo }
    }
  }

  /** Whether a finger went far enough along the axis, and not mostly across it. */
  function movesAlong(start: PlotPosition, position: PlotPosition) {
    const dx = Math.abs(position.svgX - start.svgX)
    const dy = Math.abs(position.svgY - start.svgY)
    const [forward, sideways] = axis() === 'x' ? [dx, dy] : [dy, dx]
    return forward > dragThreshold && forward >= sideways
  }

  function panTo(last: PlotPosition, position: PlotPosition) {
    for (const { binding } of movableScales()) panScale(binding, along(last), along(position))
  }

  function move(id: number, position: PlotPosition) {
    if (!fingers.has(id)) return
    fingers.set(id, position)
    if (gesture?.kind === 'pinch') {
      if (gesture.ids.includes(id)) pinchFrame ??= requestAnimationFrame(applyPinch)
      return
    }
    if (gesture?.id !== id) return
    if (gesture.kind === 'press') {
      if (!movesAlong(gesture.start, position)) return
      gesture = startDrag(gesture)
    }
    if (gesture?.kind === 'read') read(position)
    if (gesture?.kind === 'pan') {
      panTo(gesture.last, position)
      gesture.last = position
    }
  }

  function tap(start: PlotPosition, end: PlotPosition) {
    if (Math.hypot(end.svgX - start.svgX, end.svgY - start.svgY) > tapTolerance) return
    if (start.inside) read(start)
    else handle.setValue(undefined)
  }

  /**
   * Ends the gesture; the fingers that are still down do nothing until they lift. A cancelled one,
   * e.g. because the page scrolls instead, leaves everything as it was.
   */
  function lift(id: number, cancelled: boolean) {
    if (stopPinchFrame() && !cancelled) applyPinch()
    const position = fingers.get(id)
    fingers.delete(id)
    const current = gesture
    if (!current || !position) return
    if (current.kind === 'pinch' ? !current.ids.includes(id) : current.id !== id) return
    gesture = undefined
    if (!cancelled) {
      if (current.kind === 'press') tap(current.start, position)
    } else if (current.kind !== 'press') current.undo()
  }

  /** The handles of a brush and of a selected value have a gesture of their own. */
  function isOnHandle(event: PointerEvent) {
    if (!(event.target instanceof Element)) return false
    if (event.target.closest('[data-cross-section-handle]')) return true
    if (!event.target.closest('[data-layer="brush"]')) return false
    return context.options
      .get()
      .resolved.plugins.some(
        (plugin) =>
          isBrushHandle(plugin) &&
          matchesModifierKey(event, plugin.options.get().resolved.modifier),
      )
  }

  context.claimTouch({
    accepts: (event) => !isOnHandle(event),
    handle(event) {
      const position = context.locate(event)
      if (event.type === 'pointerdown' && position) press(event, position)
      else if (event.type === 'pointermove' && position) move(event.pointerId, position)
      else if (event.type === 'pointerup') lift(event.pointerId, false)
      else if (event.type === 'pointercancel') lift(event.pointerId, true)
    },
    unpinned() {
      if (reactive.untracked(isReplacedByItself)) warnSharedHandle(handle)
      state.setReading(undefined)
    },
  })

  // Holding a finger still would open a menu, which ends the gesture.
  const preventMenu = (event: MouseEvent) => {
    if (event instanceof PointerEvent && event.pointerType === 'touch') event.preventDefault()
  }
  element.addEventListener('contextmenu', preventMenu)

  const disconnect = state.connect({
    clear() {
      const shared = linkedPointer()
      if (shared) clearSharedPin(shared)
    },
    scale: () => readingScale()?.[1].scale,
  })

  context.scope.run(() => {
    reactive.effect(() => touchAction.set(touchActionFor(axis())))
    reactive.effect(() => context.pin(pinFor(state.reading.get())))
  })

  return {
    destroy() {
      stopPinchFrame()
      for (const id of fingers.keys()) {
        if (element.hasPointerCapture(id)) element.releasePointerCapture(id)
      }
      disconnect()
      element.removeEventListener('contextmenu', preventMenu)
      touchAction.release()
    },
  }
}

export const touchGesturesDefinition: PluginDefinition<TouchGesturesHandle> = {
  name: 'touchGestures',
  is: isTouchGesturesHandle,
  validate(_handle, { coordinateSystem, plugins }) {
    if (coordinateSystem !== 'cartesian') {
      throw new Error('The touchGestures plugin supports Cartesian plots only.')
    }
    if (plugins.filter(isTouchGesturesHandle).length > 1) {
      throw new Error('A plot can install at most one touchGestures plugin.')
    }
  },
  install: installTouchGestures,
}

/**
 * Lets a finger read, move and zoom a plot; mouse and pen keep their own plugins. A tap or a
 * sideways drag places a reading line, a drag along the axis pans and two fingers zoom.
 */
export function touchGestures(
  initial: OptionPatch<TouchGesturesOptions> = {},
): TouchGesturesHandle {
  return registerPlugin(createTouchGesturesHandle(initial), touchGesturesDefinition)
}
