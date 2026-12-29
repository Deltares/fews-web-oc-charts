import { registerPlugin } from '../plugins.js'
import type { OptionPatch } from '../../../core/options.js'
import { reactive } from '../../../core/runtime.js'
import { matchesModifierKey } from '../../../Utils/modifierKey.js'
import { isBrushHandle } from '../brush/brush.js'
import type { PlotContext, PluginDefinition } from '../plugin-definition.js'
import {
  isPanHandle,
  type PanHandle,
  type PanMode,
  pan as createPanHandle,
  type PanOptions,
} from './pan.js'
import { touchActionFor } from '../../interaction/gesture-modes.js'
import { continuousScales, panScale } from '../../interaction/scale-gestures.js'
import { claimTouchAction } from '../../interaction/touch-action.js'

function installPan(handle: PanHandle, context: PlotContext) {
  const touchAction = claimTouchAction(context.element, 'pan')
  let active:
    | {
        pointerId: number
        x: number
        y: number
      }
    | undefined
  let captured = false

  function updateTouchAction(mode: PanMode) {
    if (context.suspended.get()) return
    touchAction.set(touchActionFor(mode))
  }

  updateTouchAction(handle.options.get().resolved.mode)
  context.scope.run(() =>
    reactive.effect(() => updateTouchAction(handle.options.get().resolved.mode)),
  )

  const selectedScales = (mode: PanMode) => continuousScales(context, new Set(mode))

  function finish(event?: PointerEvent) {
    if (!active || (event && event.pointerId !== active.pointerId)) return
    const pointerId = active.pointerId
    active = undefined
    if (captured && context.element.hasPointerCapture(pointerId)) {
      context.element.releasePointerCapture(pointerId)
    }
    captured = false
  }

  context.on('pointerdown', (event) => {
    const brushOwnsGesture = context.options
      .get()
      .resolved.plugins.some(
        (plugin) =>
          isBrushHandle(plugin) &&
          matchesModifierKey(event, plugin.options.get().resolved.modifier),
      )
    if (
      active ||
      event.defaultPrevented ||
      brushOwnsGesture ||
      (event.target instanceof Element && !!event.target.closest('[data-cross-section-handle]')) ||
      !event.isPrimary ||
      event.button !== 0 ||
      !matchesModifierKey(event, handle.options.get().resolved.modifier)
    ) {
      return
    }
    const position = context.locate(event)
    if (!position?.inside || selectedScales(handle.options.get().resolved.mode).length === 0) {
      return
    }
    active = { pointerId: event.pointerId, x: position.svgX, y: position.svgY }
    if (event.isTrusted) {
      context.element.setPointerCapture(event.pointerId)
      captured = true
    }
    event.preventDefault()
  })

  context.on('pointermove', (event) => {
    if (active?.pointerId !== event.pointerId) return
    const position = context.locate(event)
    if (!position) return
    const previous = active
    active = { ...previous, x: position.svgX, y: position.svgY }
    const config = handle.options.get().resolved
    for (const { binding, orientation } of selectedScales(config.mode)) {
      if (orientation === 'x') panScale(binding, previous.x, position.svgX)
      else panScale(binding, previous.y, position.svgY)
    }
    event.preventDefault()
  })

  context.on('pointerup', finish)
  context.on('pointercancel', finish)
  context.on('lostpointercapture', finish)
  return {
    destroy() {
      finish()
      touchAction.release()
    },
  }
}

export const panDefinition: PluginDefinition<PanHandle> = {
  name: 'pan',
  is: isPanHandle,
  validate(_handle, { coordinateSystem, plugins }) {
    if (plugins.filter((plugin) => isPanHandle(plugin)).length > 1) {
      throw new Error('A plot can install at most one pan plugin.')
    }
    if (coordinateSystem !== 'cartesian') {
      throw new Error('The pan plugin currently supports Cartesian plots only.')
    }
  },
  install: installPan,
}

export function pan(initial: OptionPatch<PanOptions> = {}): PanHandle {
  return registerPlugin(createPanHandle(initial), panDefinition)
}
