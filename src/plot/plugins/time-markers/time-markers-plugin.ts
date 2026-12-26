import type { OptionPatch } from '../../../core/options.js'
import { validatePlotUpdates } from '../../../core/plot-checks.js'
import { reactive } from '../../../core/runtime.js'
import { applyFont } from '../../../theme/theme.js'
import { svgElement } from '../../rendering/svg.js'
import { plotLabelBoxes, plotTextBoxes, type LabelBox } from '../label-boxes.js'
import type { PluginDefinition, PlotContext } from '../plugin-definition.js'
import { registerPlugin } from '../plugins.js'
import { configuredTimeScales, liveTimeScales, resolveTimeScale } from '../time-scale.js'
import { PLAIN_LINE, plainLabelHeight, plainLineTop, setHalo } from '../plain-time-label.js'
import { markerShape, placeMarkerLabel, plainMarkerShape } from './marker-label-placement.js'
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
  // Apart from the lines, so the line of the current time goes between them. The order of the
  // layers does not depend on the order of the plugins, see `orderGuides`.
  const labelLayer = svgElement('g', {
    'data-layer': 'time-marker-labels',
    'aria-hidden': 'true',
    'pointer-events': 'none',
  })
  context.element.append(guide, labelLayer)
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

  /** The markers in the visible period, with their position. */
  function visibleMarkers({ x: scale, markers }: Readonly<TimeMarkersOptions>) {
    const binding = context.scales[resolveTimeScale(scale, liveTimeScales(context), 'timeMarkers')]
    const [start, end] = binding.scale.domain.get().map(Number)
    return markers.flatMap((marker) => {
      const { time } = marker
      // Without a time there is nothing to mark, instead of a marker in 1970.
      if (time === null || time === undefined || time < start || time > end) return []
      return [{ marker, x: binding.project(time) }]
    })
  }

  /** Apart from the drawing, which needs the label of now, and that needs these. */
  function publishLines() {
    if (context.suspended.get()) return
    // The positions also depend on the size of the plot.
    context.regions.get()
    const { resolved } = handle.options.get()
    labelBoxes.markerLines.set(visibleMarkers(resolved).map(({ x }) => x))
  }

  function render() {
    if (context.suspended.get()) return
    const options = handle.options.get().resolved
    const plain = options.style === 'plain'
    const plot = context.regions.get().plot
    const size = context.size.get()
    const theme = context.theme.get()
    const now = labelBoxes.now.get()
    guide.replaceChildren()
    labelLayer.replaceChildren()

    const visible = visibleMarkers(options).map(({ marker, x }) => ({
      marker,
      shape: plain ? plainMarkerShape(x, plot) : markerShape(x, plot, now?.box),
    }))
    if (!visible.length) {
      labelBoxes.markers.set([])
      return
    }

    const color = markerColor(theme.foreground)
    const font = plain ? theme.fonts.timeLabel : { ...theme.fonts.tooltip, weight: '600' }
    const labelHeight = plainLabelHeight(font)
    const texts = plotTextBoxes(context.element, size)
    const shapes = visible.map(({ shape }) => shape)
    const nowLine = now && { x: now.x, y: plot.y, width: 0, height: plot.height }
    const nowExtends = !!now && now.lineTop < plot.y
    // The line of a plain now beside its label, which other labels may not cover.
    const nowBoxes = now
      ? [now.box, ...(nowExtends && !plain ? [{ ...now.box, x: now.x, width: 0 }] : [])]
      : []
    const labels: LabelBox[] = []
    for (const { marker, shape } of visible) {
      const { x, triangle, line } = shape
      const group = svgElement('g', { 'data-time-marker': marker.id })
      guide.append(group)
      const guideLine = svgElement('line', {
        x1: x,
        x2: x,
        y1: line.y,
        y2: line.y + line.height,
        stroke: color,
        ...(plain
          ? { ...PLAIN_LINE, 'stroke-dasharray': '4 3' }
          : { 'stroke-opacity': 0.7, 'stroke-dasharray': '1.5 3' }),
        'vector-effect': 'non-scaling-stroke',
      })
      group.append(guideLine)
      if (!plain) {
        group.append(
          svgElement('polygon', {
            points: `${triangle.x},${triangle.y} ${triangle.x + triangle.width},${triangle.y} ${x},${triangle.y + triangle.height}`,
            fill: color,
          }),
        )
      }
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
          labels: [...nowBoxes, ...labels],
          nowLine,
          nowExtends,
          plain,
        },
      )
      if (!box) {
        text.remove()
        continue
      }
      text.setAttribute('x', String(box.x))
      text.setAttribute('y', String(box.y + labelHeight / 2))
      if (box.y >= plot.y) setHalo(text, theme)
      if (plain) guideLine.setAttribute('y1', String(plainLineTop(box, plot)))
      labels.push(box)
    }
    const triangles = plain ? [] : shapes.map(({ triangle }) => triangle)
    labelBoxes.markers.set([...triangles, ...labels])
  }

  const check = (options: Readonly<TimeMarkersOptions>) => {
    resolveTimeScale(options.x, liveTimeScales(context), 'timeMarkers')
  }
  const stopValidation = validatePlotUpdates(validateTimeMarkersUpdates, handle, check, () =>
    check(handle.options.get().resolved),
  )
  context.scope.run(() => {
    reactive.effect(publishLines)
    reactive.effect(render)
  })
  return {
    destroy() {
      stopValidation()
      guide.remove()
      labelLayer.remove()
      labelBoxes.markerLines.set([])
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
  imageCopy: (handle) => timeMarkers(handle.options.get().resolved),
}

export function timeMarkers(initial: OptionPatch<TimeMarkersOptions> = {}): TimeMarkersHandle {
  return registerPlugin(createTimeMarkersHandle(initial), timeMarkersDefinition)
}
