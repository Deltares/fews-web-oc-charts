import type { OptionPatch } from '../../../core/options.js'
import { reactive } from '../../../core/runtime.js'
import { validatePlotUpdates } from '../../../core/plot-checks.js'
import type { ScaleKind } from '../../../scales/scale.js'
import { sharedClock } from '../../../sync/shared-clock.js'
import { displayInspectionValue } from '../../interaction/inspection.js'
import { svgElement } from '../../rendering/svg.js'
import type { PluginDefinition, PlotContext } from '../plugin-definition.js'
import { registerPlugin } from '../plugins.js'
import {
  currentTime as createCurrentTimeHandle,
  isCurrentTimeHandle,
  validateCurrentTimeUpdates,
  type CurrentTimeHandle,
  type CurrentTimeOptions,
} from './current-time.js'
import { readableTextColor } from '../../../theme/color-contrast.js'
import { applyFont } from '../../../theme/theme.js'
import type { ThemeTokens } from '../../../theme/theme.js'
import type { ScaleBinding } from '../../../scales/scale.js'
import { nowLabelBox } from '../now-label-box.js'

const REFRESH_INTERVAL = 10_000
const FUTURE_TINT_OPACITY = 0.08

interface ScaleContext {
  readonly names: readonly string[]
  scaleKind(name: string): ScaleKind | undefined
  direction(this: void, name: string): string
}

/** The explicitly named scale, or the only x-direction time scale. */
function resolveScale(options: Readonly<CurrentTimeOptions>, context: ScaleContext): string {
  const candidates =
    options.x === undefined
      ? context.names.filter(
          (name) => context.scaleKind(name) === 'time' && context.direction(name) === 'x',
        )
      : [options.x]
  const [name] = candidates
  if (
    candidates.length !== 1 ||
    context.scaleKind(name) !== 'time' ||
    context.direction(name) !== 'x'
  ) {
    throw new Error(
      options.x === undefined
        ? 'currentTime.x must name a time scale, because the plot needs exactly one to infer it.'
        : `currentTime.x must name a time scale in the x direction, not "${options.x}".`,
    )
  }
  return name
}

function liveScaleContext(context: PlotContext): ScaleContext {
  return {
    names: Object.keys(context.scales),
    scaleKind: (name) => context.scales[name]?.scale.kind,
    direction: context.direction,
  }
}

function installCurrentTime(handle: CurrentTimeHandle, context: PlotContext) {
  const guide = svgElement('g', {
    'data-layer': 'current-time',
    'aria-hidden': 'true',
    display: 'none',
  })
  const line = svgElement('line', {
    'data-current-time-line': '',
    'vector-effect': 'non-scaling-stroke',
    'pointer-events': 'none',
  })
  const indicator = svgElement('polygon', {
    'data-current-time-indicator': '',
    points: '0,0 5,5 -5,5',
  })
  const label = svgElement('g', {
    'data-current-time-label': '',
    'pointer-events': 'none',
    display: 'none',
  })
  const labelBackground = svgElement('rect', { rx: 3 })
  const labelText = svgElement('text', { x: 6, 'dominant-baseline': 'central' })
  label.append(labelBackground, labelText)
  guide.append(line, indicator, label)
  context.element.append(guide)
  const tint = svgElement('rect', {
    'data-layer': 'future-tint',
    'aria-hidden': 'true',
    'pointer-events': 'none',
    display: 'none',
  })
  // Below the grid, so grid lines and marks keep their own colors.
  context.element.querySelector(':scope > [data-layer="grid"]')?.before(tint)
  const labelBox = nowLabelBox(context.element)

  const hovered = reactive.signal(false)
  const onEnter = () => hovered.set(true)
  const onLeave = () => hovered.set(false)
  indicator.addEventListener('pointerenter', onEnter)
  indicator.addEventListener('pointerleave', onLeave)

  const ownClock = sharedClock({ interval: REFRESH_INTERVAL })

  /** Covers the visible part of the domain after `value`, on either side of a reversed scale. */
  function renderTint(value: number, binding: ScaleBinding, enabled: boolean, theme: ThemeTokens) {
    const [start, end] = binding.scale.domain.get().map(Number)
    if (!enabled || value >= end) {
      tint.setAttribute('display', 'none')
      return
    }
    const plot = context.regions.get().plot
    const clamp = (x: number) => Math.max(plot.x, Math.min(plot.x + plot.width, x))
    const from = clamp(binding.project(Math.max(value, start)))
    const to = clamp(binding.project(end))
    tint.setAttribute('x', String(Math.min(from, to)))
    tint.setAttribute('y', String(plot.y))
    tint.setAttribute('width', String(Math.abs(to - from)))
    tint.setAttribute('height', String(plot.height))
    tint.setAttribute('fill', `var(--fews-chart-future-tint, ${theme.accent})`)
    tint.setAttribute(
      'fill-opacity',
      `var(--fews-chart-future-tint-opacity, ${FUTURE_TINT_OPACITY})`,
    )
    tint.removeAttribute('display')
  }

  /** Whether the label, as drawn now, covers an axis label, a tick label or the plot title. */
  function coversPlotText() {
    const box = label.getBoundingClientRect()
    const texts = context.element.querySelectorAll(
      ':scope > text, :scope > [data-layer="axes"] text',
    )
    return [...texts].some((node) => {
      const other = node.getBoundingClientRect()
      return (
        other.width > 0 &&
        box.left < other.right &&
        other.left < box.right &&
        box.top < other.bottom &&
        other.top < box.bottom
      )
    })
  }

  /** Puts the badge on top of the line: above the plot, or inside it when there is no room. */
  function placeBadge(x: number, width: number, height: number) {
    const plot = context.regions.get().plot
    const left = Math.max(0, Math.min(context.size.get().width - width, x - width / 2))
    const move = (top: number) => label.setAttribute('transform', `translate(${left} ${top})`)
    let top = plot.y - height
    move(top)
    if (top < 0 || coversPlotText()) {
      top = plot.y
      move(top)
    }
    labelBox.set(Object.freeze({ x: left, y: top, width, height }))
  }

  function render() {
    if (context.suspended.get()) return
    const options = handle.options.get().resolved
    const value = (options.clock ?? ownClock).time.get()
    const name = resolveScale(options, liveScaleContext(context))
    const binding = context.scales[name]
    const domain = binding.scale.domain.get()
    renderTint(value, binding, options.futureTint, context.theme.get())
    if (value < Number(domain[0]) || value > Number(domain[1])) {
      guide.setAttribute('display', 'none')
      labelBox.set(undefined)
      return
    }
    guide.removeAttribute('display')

    const plot = context.regions.get().plot
    const theme = context.theme.get()
    const size = context.size.get()
    const x = binding.project(value)
    const bottom = plot.y + plot.height
    line.setAttribute('x1', String(x))
    line.setAttribute('x2', String(x))
    line.setAttribute('y1', String(plot.y))
    line.setAttribute('y2', String(bottom))
    line.setAttribute('stroke', theme.accent)
    indicator.setAttribute('fill', theme.accent)
    indicator.setAttribute('transform', `translate(${x} ${bottom})`)

    if (options.label === 'hover') indicator.removeAttribute('display')
    else indicator.setAttribute('display', 'none')
    // Only the hover mode needs the indicator as a pointer target.
    indicator.setAttribute('pointer-events', options.label === 'hover' ? 'all' : 'none')

    const showTime = options.label === 'always' || (options.label === 'hover' && hovered.get())
    if (!options.text) labelBox.set(undefined)
    if (!showTime && !options.text) {
      label.setAttribute('display', 'none')
      return
    }
    label.removeAttribute('display')
    const time = showTime
      ? (options.format?.(value) ?? displayInspectionValue(value, context, name))
      : undefined
    labelText.textContent = [options.text, time].filter(Boolean).join(' · ')
    const height = theme.fonts.tooltip.size + 10
    labelBackground.setAttribute('fill', options.text ? theme.accent : theme.tooltipBackground)
    labelText.setAttribute(
      'fill',
      options.text ? readableTextColor(theme.accent, theme) : theme.tooltipColor,
    )
    applyFont(
      labelText,
      options.text ? { ...theme.fonts.tooltip, weight: '600' } : theme.fonts.tooltip,
    )
    labelText.setAttribute('y', String(height / 2))
    const width = labelText.getComputedTextLength() + 12
    labelBackground.setAttribute('width', String(width))
    labelBackground.setAttribute('height', String(height))
    if (options.text) {
      placeBadge(x, width, height)
      return
    }
    const labelX = Math.max(0, Math.min(size.width - width, x + 6))
    const labelY = Math.max(0, bottom - height - 6)
    label.setAttribute('transform', `translate(${labelX} ${labelY})`)
  }

  const check = (options: Readonly<CurrentTimeOptions>) => {
    resolveScale(options, liveScaleContext(context))
  }
  const stopValidation = validatePlotUpdates(validateCurrentTimeUpdates, handle, check, () =>
    check(handle.options.get().resolved),
  )
  context.scope.run(() => {
    reactive.effect(() => {
      const paused = handle.options.get().resolved.clock !== undefined || context.suspended.get()
      if (paused) {
        ownClock.stop()
      } else {
        ownClock.tick()
        ownClock.start()
      }
    })
    reactive.effect(render)
  })
  return {
    destroy() {
      stopValidation()
      ownClock.destroy()
      indicator.removeEventListener('pointerenter', onEnter)
      indicator.removeEventListener('pointerleave', onLeave)
      guide.remove()
      tint.remove()
      labelBox.set(undefined)
    },
  }
}

export const currentTimeDefinition: PluginDefinition<CurrentTimeHandle> = {
  name: 'currentTime',
  is: isCurrentTimeHandle,
  validate(handle, context) {
    if (context.coordinateSystem !== 'cartesian') {
      throw new Error('The currentTime plugin supports Cartesian plots only.')
    }
    resolveScale(handle.options.get().resolved, {
      names: Object.keys(context.scales),
      scaleKind: (name) => context.scales[name]?.kind,
      direction: context.direction,
    })
  },
  install: installCurrentTime,
}

export function currentTime(initial: OptionPatch<CurrentTimeOptions> = {}): CurrentTimeHandle {
  return registerPlugin(createCurrentTimeHandle(initial), currentTimeDefinition)
}
