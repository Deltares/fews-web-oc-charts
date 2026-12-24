import type { OptionPatch } from '../../../core/options.js'
import { validatePlotUpdates } from '../../../core/plot-checks.js'
import { reactive } from '../../../core/runtime.js'
import { applyFont } from '../../../theme/theme.js'
import { svgElement } from '../../rendering/svg.js'
import { plotLabelBoxes, plotTextBoxes, type LabelBox } from '../label-boxes.js'
import type { PluginDefinition, PlotContext } from '../plugin-definition.js'
import { registerPlugin } from '../plugins.js'
import { configuredTimeScales, liveTimeScales, resolveTimeScale } from '../time-scale.js'
import { markerShape, placeMarkerLabel } from './marker-label-placement.js'
import {
  isTimeMarkersHandle,
  timeMarkers as createTimeMarkersHandle,
  validateTimeMarkersUpdates,
  type TimeMarkersHandle,
  type TimeMarkersOptions,
} from './time-markers.js'

function installTimeMarkers(handle: TimeMarkersHandle, context: PlotContext) {
  const guide = svgElement('g', {
    'data-layer': 'time-markers',
    'aria-hidden': 'true',
    'pointer-events': 'none',
  })
  // Below the line of the current time and the value labels, whatever the order of the plugins.
  context.element.insertBefore(
    guide,
    context.element.querySelector(
      ':scope > [data-layer="cross-section-select"], :scope > [data-layer="current-time"]',
    ),
  )
  const labelBoxes = plotLabelBoxes(context.element)

  /**
   * The marker color. Its current value is also the fallback of the variable, like the theme
   * colors, so it survives in an exported SVG that has lost the styles of the page.
   */
  function markerColor(foreground: string) {
    const name = '--fews-chart-time-marker-color'
    const value = getComputedStyle(context.element).getPropertyValue(name).trim()
    return `var(${name}, ${value || foreground})`
  }

  function render() {
    if (context.suspended.get()) return
    const options = handle.options.get().resolved
    const binding =
      context.scales[resolveTimeScale(options.x, liveTimeScales(context), 'timeMarkers')]
    const [start, end] = binding.scale.domain.get().map(Number)
    const plot = context.regions.get().plot
    const size = context.size.get()
    const theme = context.theme.get()
    const now = labelBoxes.now.get()
    guide.replaceChildren()

    const visible = options.markers
      .filter(({ time }) => time >= start && time <= end)
      .map((marker) => ({
        marker,
        shape: markerShape(binding.project(marker.time), plot, now?.box),
      }))
    if (!visible.length) {
      labelBoxes.markers.set([])
      return
    }

    const color = markerColor(theme.foreground)
    const font = { ...theme.fonts.tooltip, weight: '600' }
    const labelHeight = font.size + 2
    const texts = plotTextBoxes(context.element, size)
    const shapes = visible.map(({ shape }) => shape)
    const nowLine = now && { x: now.x, y: plot.y, width: 0, height: plot.height }
    const labels: LabelBox[] = []
    // On top of all lines, because the line of a later marker can cross an earlier label.
    const labelLayer = svgElement('g', { 'data-time-marker-labels': '' })
    guide.append(labelLayer)
    for (const { marker, shape } of visible) {
      const { x, triangle, line } = shape
      const group = svgElement('g', { 'data-time-marker': marker.id })
      labelLayer.before(group)
      group.append(
        svgElement('line', {
          x1: x,
          x2: x,
          y1: line.y,
          y2: line.y + line.height,
          stroke: color,
          'stroke-opacity': 0.7,
          'stroke-dasharray': '1.5 3',
          'vector-effect': 'non-scaling-stroke',
        }),
        svgElement('polygon', {
          points: `${triangle.x},${triangle.y} ${triangle.x + triangle.width},${triangle.y} ${x},${triangle.y + triangle.height}`,
          fill: color,
        }),
      )
      if (!marker.label) continue
      const text = svgElement('text', {
        'data-time-marker-label': marker.id,
        'dominant-baseline': 'central',
        fill: color,
      })
      text.textContent = marker.label
      applyFont(text, font)
      labelLayer.append(text)
      const box = placeMarkerLabel(
        shape,
        { width: text.getComputedTextLength(), height: labelHeight },
        {
          plot,
          width: size.width,
          shapes,
          texts,
          labels: now ? [now.box, ...labels] : labels,
          nowLine,
        },
      )
      if (!box) {
        text.remove()
        continue
      }
      text.setAttribute('x', String(box.x))
      text.setAttribute('y', String(box.y + labelHeight / 2))
      if (box.y >= plot.y) {
        // Keeps the text readable on top of series and grid lines.
        text.setAttribute('stroke', `var(--fews-chart-background, ${theme.background})`)
        text.setAttribute('stroke-width', '3')
        text.setAttribute('stroke-linejoin', 'round')
        text.setAttribute('paint-order', 'stroke')
      }
      labels.push(box)
    }
    labelBoxes.markers.set([...shapes.map(({ triangle }) => triangle), ...labels])
  }

  const check = (options: Readonly<TimeMarkersOptions>) => {
    resolveTimeScale(options.x, liveTimeScales(context), 'timeMarkers')
  }
  const stopValidation = validatePlotUpdates(validateTimeMarkersUpdates, handle, check, () =>
    check(handle.options.get().resolved),
  )
  context.scope.run(() => reactive.effect(render))
  return {
    destroy() {
      stopValidation()
      guide.remove()
      labelBoxes.markers.set([])
    },
  }
}

export const timeMarkersDefinition: PluginDefinition<TimeMarkersHandle> = {
  name: 'timeMarkers',
  is: isTimeMarkersHandle,
  validate(handle, context) {
    if (context.coordinateSystem !== 'cartesian') {
      throw new Error('The timeMarkers plugin supports Cartesian plots only.')
    }
    if (context.plugins.filter(isTimeMarkersHandle).length > 1) {
      throw new Error('A plot can install at most one timeMarkers plugin.')
    }
    resolveTimeScale(handle.options.get().resolved.x, configuredTimeScales(context), 'timeMarkers')
  },
  install: installTimeMarkers,
}

export function timeMarkers(initial: OptionPatch<TimeMarkersOptions> = {}): TimeMarkersHandle {
  return registerPlugin(createTimeMarkersHandle(initial), timeMarkersDefinition)
}
