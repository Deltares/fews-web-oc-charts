import { reactive } from '../../core/runtime.js'
import type { ReadonlySignal } from '../../core/reactive.js'
import type { ScaleBinding, ScaleHandle, ScaleValue } from '../../scales/scale.js'
import type { PlotLayout, Size } from '../../layout/layout.js'
import { coordinateAdapter } from '../coordinates/coordinate-system.js'
import type { CoordinateSystem } from '../marks/mark-definition.js'
import { direction } from '../plot-validation.js'
import type { PlotOptions } from '../create-plot.js'

export interface PlotPointer {
  readonly px: number
  readonly py: number
  readonly x: ReadonlyMap<string, ScaleValue>
  /** Whether there is something to inspect: the pointer, or a pinned line that is in view. */
  readonly inside: boolean
  /**
   * Whether this is the reading line of `touchGestures()`, instead of a hovering mouse or pen. It
   * stays at its value while the scales change, with `inside: false` while it is out of view.
   */
  readonly pinned: boolean
}

/** A place in the plot, with the exact value of one of its scales, that stays inspected. */
export interface PointerPin {
  readonly svgX: number
  readonly svgY: number
  readonly scale: string
  readonly value: ScaleValue
  readonly inside: boolean
}

/** Handles the touch events of a plot in place of its other gestures and its hover feedback. */
export interface TouchOwner {
  /** Whether it handles a new touch, or leaves it to e.g. the handle of another plugin. */
  accepts(event: PointerEvent): boolean
  handle(event: PointerEvent): void
  /** Called when a mouse, a pen or a linked plot takes the place of the pin. */
  unpinned(): void
}

/** A client position mapped into SVG and plot-region coordinates. */
export interface PlotPosition {
  readonly svgX: number
  readonly svgY: number
  readonly plotX: number
  readonly plotY: number
  /** Whether the position lies within the plot region, edges included. */
  readonly inside: boolean
}

interface GestureEvents {
  wheel: WheelEvent
  dblclick: MouseEvent
  pointerdown: PointerEvent
  pointermove: PointerEvent
  pointerup: PointerEvent
  pointercancel: PointerEvent
  lostpointercapture: PointerEvent
}

export type GestureType = keyof GestureEvents
export type GestureHandler<K extends GestureType> = (event: GestureEvents[K]) => void

export interface PointerHubContext {
  readonly element: SVGSVGElement
  readonly coordinateSystem: CoordinateSystem
  readonly size: ReadonlySignal<Readonly<Size>>
  readonly regions: ReadonlySignal<PlotLayout>
  readonly scales: () => Readonly<Record<string, ScaleBinding>>
  readonly options: () => PlotOptions
}

export interface PointerHub {
  readonly pointer: ReadonlySignal<PlotPointer>
  onPointer(listener: (pointer: PlotPointer) => void): () => void
  /** Maps client coordinates to plot coordinates; undefined while the plot has no size. */
  locate(event: { readonly clientX: number; readonly clientY: number }): PlotPosition | undefined
  /** Registers a gesture handler; the element listener exists only while handlers do. */
  on<K extends GestureType>(type: K, handler: GestureHandler<K>): () => void
  /** The values of all scales at an SVG position. */
  valuesAt(svgX: number, svgY: number): Map<string, ScaleValue>
  /** Sends all touch events to one owner, except for touches that it doesn't accept. */
  claimTouch(owner: TouchOwner): () => void
  /** Keeps a place inspected until it is replaced or, with undefined, removed. */
  pin(pin: PointerPin | undefined): void
  /** Lets the owner of touch know that its pin was replaced. */
  unpin(): void
  dispose(): void
}

const outside: PlotPointer = Object.freeze({
  px: 0,
  py: 0,
  x: new Map(),
  inside: false,
  pinned: false,
})

/** Per plot: how a hovering mouse or pen leaves it, if one of the scales is moved elsewhere. */
const hovers = new Set<(moved: ReadonlySet<ScaleHandle>) => void>()

export function createPointerHub(context: PointerHubContext): PointerHub {
  const { element, coordinateSystem, size, regions, scales, options } = context
  const pointer = reactive.signal<PlotPointer>(outside)
  const pointerConsumers = new Set<(pointer: PlotPointer) => void>()
  const gestures = new Map<GestureType, Set<(event: Event) => void>>()
  const gestureListeners = new Map<GestureType, (event: Event) => void>()
  let frame: number | undefined
  let pending: { clientX: number; clientY: number; entered: boolean } | undefined
  let pressed = false
  let disposed = false
  let touchOwner: TouchOwner | undefined
  /** The fingers that are down on this plot; `isPrimary` counts those on the whole page. */
  const touches = new Set<number>()
  /** Whether the owner of touch handles the fingers that are down now. */
  let ownsTouch = false
  let lastPressType: string | undefined

  const pinned = () => reactive.untracked(() => pointer.get().pinned)

  function locate(event: { readonly clientX: number; readonly clientY: number }) {
    const rect = element.getBoundingClientRect()
    const actualSize = size.get()
    if (rect.width <= 0 || rect.height <= 0 || actualSize.width <= 0 || actualSize.height <= 0) {
      return undefined
    }
    const region = regions.get().plot
    const svgX = ((event.clientX - rect.left) / rect.width) * actualSize.width
    const svgY = ((event.clientY - rect.top) / rect.height) * actualSize.height
    const plotX = svgX - region.x
    const plotY = svgY - region.y
    const inside = plotX >= 0 && plotY >= 0 && plotX <= region.width && plotY <= region.height
    return Object.freeze({ svgX, svgY, plotX, plotY, inside })
  }

  function valuesAt(svgX: number, svgY: number) {
    const current = options()
    const region = regions.get().plot
    return coordinateAdapter(coordinateSystem).invertPointer({
      svgX,
      svgY,
      plotX: svgX - region.x,
      plotY: svgY - region.y,
      region,
      scales: scales(),
      skew: current.skewT?.skew,
      direction: (name) => direction(current, name, undefined, undefined, coordinateSystem),
    })
  }

  function send(next: PlotPointer) {
    pointer.set(next)
    for (const listener of pointerConsumers) listener(next)
  }

  function publish() {
    frame = undefined
    const next = pending
    pending = undefined
    if (!next || disposed) return
    const position = locate(next)
    const inside = !!position && next.entered && position.inside && !pressed
    const replacesPin = pinned()
    // A pinned line stays until something else is inspected.
    if (replacesPin && !inside) return
    if (!position) {
      send(outside)
      return
    }
    const { svgX, svgY, plotX, plotY } = position
    const x = valuesAt(svgX, svgY)
    send(Object.freeze({ px: plotX, py: plotY, x, inside, pinned: false }))
    if (replacesPin) touchOwner?.unpinned()
  }

  function queue(event: PointerEvent, entered: boolean) {
    if (!event.isPrimary) return
    pending = { clientX: event.clientX, clientY: event.clientY, entered }
    frame ??= requestAnimationFrame(publish)
  }

  // Hover feedback is suppressed while a button is held, so drag gestures
  // (zoom, brush, pan) do not show tooltips or crosshairs.
  function release(event: PointerEvent, entered: boolean) {
    if (!event.isPrimary) return
    pressed = false
    queue(event, entered)
  }

  const pointerListeners = {
    // Scrolling the page can move the plot under a mouse that lies still.
    pointerenter: (event: PointerEvent) => {
      if (!pinned()) queue(event, true)
    },
    pointermove: (event: PointerEvent) => queue(event, true),
    pointerdown: (event: PointerEvent) => {
      if (event.isPrimary) pressed = true
      queue(event, true)
    },
    pointerup: (event: PointerEvent) => release(event, true),
    lostpointercapture: (event: PointerEvent) => release(event, true),
    pointerleave: (event: PointerEvent) => release(event, false),
    pointercancel: (event: PointerEvent) => release(event, false),
  }

  const scaleHandles = () => Object.values(scales()).map(({ scale }) => scale)

  function leave(moved: ReadonlySet<ScaleHandle>) {
    if (!pointer.get().inside || pinned()) return
    if (scaleHandles().some((scale) => moved.has(scale))) send(outside)
  }
  hovers.add(leave)

  /** The first finger on this plot decides who handles it and those that join it. */
  function countTouch(event: PointerEvent, owner: TouchOwner) {
    if (event.type === 'pointerup' || event.type === 'pointercancel') {
      touches.delete(event.pointerId)
    } else if (event.type === 'pointerdown') {
      // Then no other finger is down, also not one that did not end properly.
      if (event.isPrimary) touches.clear()
      if (!touches.size) ownsTouch = owner.accepts(event)
      touches.add(event.pointerId)
      if (!ownsTouch) return
      // A mouse that lies still would keep its values while the finger moves the scales, also those
      // of a linked plot.
      const moved = new Set(scaleHandles())
      for (const leavePlot of hovers) leavePlot(moved)
    }
  }

  /** Registered before all gestures, so it decides first who handles a touch. */
  function receive(event: PointerEvent) {
    const type = event.type as keyof typeof pointerListeners
    if (type === 'pointerdown') lastPressType = event.pointerType
    if (!touchOwner || event.pointerType !== 'touch') {
      pointerListeners[type](event)
      return
    }
    countTouch(event, touchOwner)
    if (!ownsTouch) return
    pending = undefined
    touchOwner.handle(event)
  }
  const pointerTypes = Object.keys(pointerListeners) as (keyof typeof pointerListeners)[]
  for (const type of pointerTypes) element.addEventListener(type, receive)

  /** Whether an event belongs to the owner of touch, and not to the other gestures. */
  function isOwnTouch(event: Event) {
    if (!touchOwner) return false
    // Two quick taps read two values; this event has no pointer type itself.
    if (event.type === 'dblclick') return lastPressType === 'touch'
    return ownsTouch && event instanceof PointerEvent && event.pointerType === 'touch'
  }

  function detachGesture(type: GestureType) {
    const listener = gestureListeners.get(type)
    if (listener) element.removeEventListener(type, listener)
    gestureListeners.delete(type)
    gestures.delete(type)
  }

  return {
    pointer,
    onPointer(listener) {
      pointerConsumers.add(listener)
      return () => {
        pointerConsumers.delete(listener)
      }
    },
    locate,
    on(type, handler) {
      if (disposed) throw new Error('Cannot register a gesture on a destroyed plot.')
      let handlers = gestures.get(type)
      if (!handlers) {
        const registered = new Set<(event: Event) => void>()
        const listener = (event: Event) => {
          if (isOwnTouch(event)) return
          const handlers = [...registered]
          for (const registeredHandler of handlers) registeredHandler(event)
        }
        handlers = registered
        gestures.set(type, registered)
        gestureListeners.set(type, listener)
        element.addEventListener(type, listener, type === 'wheel' ? { passive: false } : undefined)
      }
      const entry = handler as (event: Event) => void
      handlers.add(entry)
      return () => {
        if (!handlers.delete(entry) || handlers.size > 0 || gestures.get(type) !== handlers) return
        detachGesture(type)
      }
    },
    valuesAt,
    claimTouch(owner) {
      touchOwner = owner
      ownsTouch = false
      touches.clear()
      return () => {
        if (touchOwner !== owner) return
        touchOwner = undefined
        if (pinned()) send(outside)
      }
    },
    pin(pin) {
      if (disposed) return
      if (!pin) {
        if (pinned()) reactive.untracked(() => send(outside))
        return
      }
      const region = regions.get().plot
      const next = Object.freeze({
        px: pin.svgX - region.x,
        py: pin.svgY - region.y,
        x: valuesAt(pin.svgX, pin.svgY).set(pin.scale, pin.value),
        inside: pin.inside,
        pinned: true,
      })
      reactive.untracked(() => send(next))
    },
    unpin() {
      if (pinned()) touchOwner?.unpinned()
    },
    dispose() {
      if (disposed) return
      disposed = true
      hovers.delete(leave)
      for (const type of pointerTypes) element.removeEventListener(type, receive)
      const types = [...gestures.keys()]
      for (const type of types) detachGesture(type)
      if (frame !== undefined) cancelAnimationFrame(frame)
      frame = undefined
      pending = undefined
      pointerConsumers.clear()
    },
  }
}
