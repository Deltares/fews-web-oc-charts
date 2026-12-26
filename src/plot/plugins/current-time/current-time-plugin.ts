import type { OptionPatch } from '../../../core/options.js'
import { reactive } from '../../../core/runtime.js'
import { validatePlotUpdates } from '../../../core/plot-checks.js'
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
import { readableOnPlot, readableTextColor } from '../../../theme/color-contrast.js'
import { applyFont, FUTURE_TINT_OPACITY, type ThemeTokens } from '../../../theme/theme.js'
import type { ScaleBinding } from '../../../scales/scale.js'
import {
  overlaps,
  plotLabelBoxes,
  plotTextBoxes,
  visiblePosition,
  type LabelBox,
} from '../label-boxes.js'
import {
  PLAIN_LINE,
  placeNowLabel,
  plainLabelHeight,
  plainLineTop,
  setHalo,
} from '../plain-time-label.js'
import { configuredTimeScales, liveTimeScales, resolveTimeScale } from '../time-scale.js'

const REFRESH_INTERVAL = 10_000

/**
 * Resolves a custom property on the plot element and keeps its current value as the `var()`
 * fallback, like the theme tokens, so it survives in an exported SVG without page styles.
 */
function exportedVariable(style: CSSStyleDeclaration, name: string, fallback: string | number) {
  const value = style.getPropertyValue(name).trim()
  return `var(${name}, ${value || fallback})`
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
  const { now: nowLabel, nowLine, markerLines } = plotLabelBoxes(context.element)

  const hovered = reactive.signal(false)
  const onEnter = () => hovered.set(true)
  const onLeave = () => hovered.set(false)
  indicator.addEventListener('pointerenter', onEnter)
  indicator.addEventListener('pointerleave', onLeave)

  const ownClock = sharedClock({ interval: REFRESH_INTERVAL })

  interface Tint {
    readonly x: number
    readonly width: number
    readonly fill: string
    readonly opacity: string
    /** The opacity as a number, to know the color that it gives. */
    readonly opacityValue: number
  }

  /** The visible part of the domain after `value`, on either side of a reversed scale. */
  function tintArea(value: number, binding: ScaleBinding, theme: ThemeTokens): Tint | undefined {
    const [start, end] = binding.scale.domain.get().map(Number)
    if (value >= end) return undefined
    const plot = context.regions.get().plot
    const clamp = (x: number) => Math.max(plot.x, Math.min(plot.x + plot.width, x))
    const from = clamp(binding.project(Math.max(value, start)))
    const to = clamp(binding.project(end))
    const style = getComputedStyle(context.element)
    const opacity =
      style.getPropertyValue('--fews-chart-future-tint-opacity').trim() ||
      String(FUTURE_TINT_OPACITY)
    return {
      x: Math.min(from, to),
      width: Math.abs(to - from),
      fill: exportedVariable(style, '--fews-chart-future-tint', theme.accent),
      opacity: exportedVariable(style, '--fews-chart-future-tint-opacity', FUTURE_TINT_OPACITY),
      opacityValue: Number.parseFloat(opacity) / (opacity.endsWith('%') ? 100 : 1),
    }
  }

  function renderTint(area: Tint | undefined) {
    if (!area) {
      tint.setAttribute('display', 'none')
      return
    }
    const plot = context.regions.get().plot
    tint.setAttribute('x', String(area.x))
    tint.setAttribute('y', String(plot.y))
    tint.setAttribute('width', String(area.width))
    tint.setAttribute('height', String(plot.height))
    tint.setAttribute('fill', area.fill)
    tint.setAttribute('fill-opacity', area.opacity)
    tint.removeAttribute('display')
  }

  /** Puts the badge on top of the line: above the plot, or inside it when there is no room. */
  function badgeBox(
    x: number,
    width: number,
    height: number,
    texts: readonly LabelBox[],
  ): LabelBox {
    const plot = context.regions.get().plot
    const size = context.size.get()
    const left = Math.max(0, Math.min(size.width - width, x - width / 2))
    const above = { x: left, y: plot.y - height, width, height }
    const covers = texts.some((text) => overlaps(above, text))
    return above.y < 0 || covers ? { ...above, y: plot.y } : above
  }

  /** What the last drawing showed, to skip clock ticks that change nothing visible. */
  let drawn: readonly unknown[] = []
  function changed(...state: readonly unknown[]) {
    const same =
      state.length === drawn.length && state.every((value, index) => value === drawn[index])
    drawn = state
    return !same
  }

  /** The time as the label shows it now, if it does. */
  function shownTime(value: number, name: string, options: Readonly<CurrentTimeOptions>) {
    const shown = options.label === 'always' || (options.label === 'hover' && hovered.get())
    if (!shown) return undefined
    return options.format?.(value) ?? displayInspectionValue(value, context, name)
  }

  function render() {
    if (context.suspended.get()) return
    const options = handle.options.get().resolved
    const value = (options.clock ?? ownClock).time.get()
    const name = resolveTimeScale(options.x, liveTimeScales(context), 'currentTime')
    const binding = context.scales[name]
    const [start, end] = binding.scale.domain.get().map(Number)
    const theme = context.theme.get()
    const area = options.futureTint ? tintArea(value, binding, theme) : undefined
    const inside = value >= start && value <= end
    const x = binding.project(value)
    const time = inside ? shownTime(value, name, options) : undefined
    const size = context.size.get()
    const texts = inside ? plotTextBoxes(context.element, size) : []
    const lines = inside && options.style === 'plain' ? markerLines.get() : []
    const moved = changed(
      // Reading the options gives a copy each time; the version tells whether they changed.
      handle.options.version,
      theme,
      context.regions.get(),
      size,
      inside,
      inside && visiblePosition(x),
      time,
      lines.map(visiblePosition).join(),
      ...(area
        ? [visiblePosition(area.x), visiblePosition(area.width), area.fill, area.opacity]
        : []),
      texts.map((box) => Object.values(box).map(visiblePosition).join()).join(';'),
    )
    if (!moved) return
    renderTint(area)
    if (inside) {
      nowLine.set(x)
      renderLine(x, theme, options.label)
      if (options.style === 'plain') renderPlainLabel(x, time, texts, lines, area)
      else renderLabel(x, time, texts)
    } else {
      guide.setAttribute('display', 'none')
      nowLine.set(undefined)
      nowLabel.set(undefined)
    }
  }

  function renderLine(x: number, theme: ThemeTokens, mode: CurrentTimeOptions['label']) {
    guide.removeAttribute('display')
    const plot = context.regions.get().plot
    const bottom = plot.y + plot.height
    line.setAttribute('x1', String(x))
    line.setAttribute('x2', String(x))
    line.setAttribute('y1', String(plot.y))
    line.setAttribute('y2', String(bottom))
    line.setAttribute('stroke', theme.accent)
    line.removeAttribute('stroke-width')
    indicator.setAttribute('fill', theme.accent)
    indicator.setAttribute('transform', `translate(${x} ${bottom})`)

    if (mode === 'hover') indicator.removeAttribute('display')
    else indicator.setAttribute('display', 'none')
    // Only the hover mode needs the indicator as a pointer target.
    indicator.setAttribute('pointer-events', mode === 'hover' ? 'all' : 'none')
  }

  /** The text beside the line, above the plot or inside it when there is no room. */
  function renderPlainLabel(
    x: number,
    time: string | undefined,
    texts: readonly LabelBox[],
    lines: readonly number[],
    area: Tint | undefined,
  ) {
    for (const [name, value] of Object.entries(PLAIN_LINE)) line.setAttribute(name, value)
    const content = [handle.options.get().resolved.text, time].filter(Boolean).join(' · ')
    if (!content) {
      nowLabel.set(undefined)
      label.setAttribute('display', 'none')
      return
    }
    const theme = context.theme.get()
    const plot = context.regions.get().plot
    label.removeAttribute('display')
    labelBackground.setAttribute('display', 'none')
    labelText.textContent = content
    applyFont(labelText, theme.fonts.timeLabel)
    labelText.setAttribute('x', '0')
    const height = plainLabelHeight(theme.fonts.timeLabel)
    labelText.setAttribute('y', String(height / 2))
    const box = placeNowLabel(
      x,
      { width: labelText.getComputedTextLength(), height },
      { plot, width: context.size.get().width, texts, markerLines: lines },
    )
    const inside = box.y >= plot.y
    const tinted = area && { color: area.fill, opacity: area.opacityValue }
    labelText.setAttribute(
      'fill',
      inside ? readableOnPlot(theme.accent, theme, tinted) : theme.accent,
    )
    setHalo(labelText, theme, inside)
    label.setAttribute('transform', `translate(${box.x} ${box.y})`)
    const lineTop = inside ? plot.y : plainLineTop(box)
    line.setAttribute('y1', String(lineTop))
    nowLabel.set({ box, fixed: true, x, lineTop, texts })
  }

  /** The badge with the fixed text, or the time at the bottom of the line. */
  function renderLabel(x: number, time: string | undefined, texts: readonly LabelBox[]) {
    const options = handle.options.get().resolved
    const theme = context.theme.get()
    const size = context.size.get()
    const plot = context.regions.get().plot
    const bottom = plot.y + plot.height
    if (time === undefined && !options.text) {
      nowLabel.set(undefined)
      label.setAttribute('display', 'none')
      return
    }
    label.removeAttribute('display')
    labelBackground.removeAttribute('display')
    setHalo(labelText, theme, false)
    labelText.setAttribute('x', '6')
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
    const box = options.text
      ? badgeBox(x, width, height, texts)
      : {
          x: Math.max(0, Math.min(size.width - width, x + 6)),
          y: Math.max(0, bottom - height - 6),
          width,
          height,
        }
    label.setAttribute('transform', `translate(${box.x} ${box.y})`)
    nowLabel.set({ box, fixed: !!options.text, x, lineTop: plot.y, texts })
  }

  const check = (options: Readonly<CurrentTimeOptions>) => {
    resolveTimeScale(options.x, liveTimeScales(context), 'currentTime')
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
      nowLabel.set(undefined)
      nowLine.set(undefined)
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
    resolveTimeScale(handle.options.get().resolved.x, configuredTimeScales(context), 'currentTime')
  },
  install: installCurrentTime,
  tintsPlot: (handle) => handle.options.get().resolved.futureTint,
  imageCopy(handle) {
    const options = handle.options.get().resolved
    // The triangle is only there to be pointed at.
    return currentTime({ ...options, label: options.label === 'hover' ? 'none' : options.label })
  },
}

export function currentTime(initial: OptionPatch<CurrentTimeOptions> = {}): CurrentTimeHandle {
  return registerPlugin(createCurrentTimeHandle(initial), currentTimeDefinition)
}
