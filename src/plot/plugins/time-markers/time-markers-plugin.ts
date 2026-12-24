import type { OptionPatch } from '../../../core/options.js'
import { validatePlotUpdates } from '../../../core/plot-checks.js'
import { reactive } from '../../../core/runtime.js'
import type { Region } from '../../../layout/layout.js'
import { applyFont } from '../../../theme/theme.js'
import { svgElement } from '../../rendering/svg.js'
import {
  moveAside,
  overlaps,
  plotLabelBoxes,
  plotTextBoxes,
  type LabelBox,
} from '../label-boxes.js'
import type { PluginDefinition, PlotContext } from '../plugin-definition.js'
import { registerPlugin } from '../plugins.js'
import { configuredTimeScales, liveTimeScales, resolveTimeScale } from '../time-scale.js'
import {
  isTimeMarkersHandle,
  timeMarkers as createTimeMarkersHandle,
  validateTimeMarkersUpdates,
  type TimeMarkersHandle,
  type TimeMarkersOptions,
} from './time-markers.js'

const TRIANGLE_WIDTH = 10
const TRIANGLE_HEIGHT = 8
/** Distance between the triangle and the label. */
const LABEL_OFFSET = 2
/** How far the nearest edge of a label may be from its marker. */
const MAX_DISTANCE = 24

/** The triangle points down at the top edge of the plot, or hangs below the labels in its way. */
function triangleBox(x: number, plot: Readonly<Region>, labels: readonly LabelBox[]): LabelBox {
  const at = (y: number) => ({
    x: x - TRIANGLE_WIDTH / 2,
    y,
    width: TRIANGLE_WIDTH,
    height: TRIANGLE_HEIGHT,
  })
  const blocking = (box: LabelBox) => labels.find((label) => overlaps(box, label))
  const above = at(plot.y - TRIANGLE_HEIGHT)
  if (above.y >= 0 && !blocking(above)) return above
  let box = at(plot.y)
  for (let label = blocking(box); label; label = blocking(box)) box = at(label.y + label.height)
  return box
}

interface LabelSpace {
  readonly plot: Readonly<Region>
  /** Width of the whole plot element. */
  readonly width: number
  readonly texts: readonly LabelBox[]
  /** Top of a label inside the plot. */
  readonly insideY: number
  /** Labels that were placed before. */
  readonly labels: readonly LabelBox[]
  /**
   * Triangles that were placed before. They only matter inside the plot: labels above clear them.
   * Later triangles give way themselves, so a marker never loses its label to a later one.
   */
  readonly triangles: readonly LabelBox[]
}

/**
 * The place for a label of the given size: above the triangle, moved aside if needed. Without
 * room above the plot, or when it would cover an axis label or the title, it goes beside the line
 * inside the plot. Undefined when it does not fit.
 */
function placeLabel(
  x: number,
  triangle: LabelBox,
  size: { readonly width: number; readonly height: number },
  { plot, width, insideY, texts, labels, triangles }: LabelSpace,
): LabelBox | undefined {
  const above: LabelBox = {
    ...size,
    x: Math.max(0, Math.min(width - size.width, x - size.width / 2)),
    y: plot.y - TRIANGLE_HEIGHT - LABEL_OFFSET - size.height,
  }
  if (above.y >= 0) {
    const place = moveAside(above, [...labels, ...texts], width, size.width / 2 + MAX_DISTANCE)
    if (place || !texts.some((text) => overlaps(above, text))) return place
  }
  const offset = TRIANGLE_WIDTH / 2 + LABEL_OFFSET
  const taken = [...labels, ...triangles]
  return [x + offset, x - offset - size.width]
    .map((left) => ({ ...size, x: left, y: insideY }))
    .map((box) => moveAside(box, taken, width, MAX_DISTANCE - offset))
    .find(
      (box) =>
        box !== undefined &&
        // Moving may not bring the label onto its own marker.
        !overlaps(box, triangle) &&
        box.x >= plot.x &&
        box.x + box.width <= plot.x + plot.width &&
        box.y + box.height <= plot.y + plot.height,
    )
}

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
    const now = labelBoxes.now.get()?.box
    guide.replaceChildren()

    const visible = options.markers
      .filter(({ time }) => time >= start && time <= end)
      .map((marker) => ({ marker, x: binding.project(marker.time) }))
    if (!visible.length) {
      labelBoxes.markers.set([])
      return
    }

    const color = markerColor(theme.foreground)
    const font = { ...theme.fonts.tooltip, weight: '600' }
    const labelHeight = font.size + 2
    const texts = plotTextBoxes(context.element, size)
    const nowLabels = now ? [now] : []
    const triangles: LabelBox[] = []
    const labels: LabelBox[] = []
    // On top of all lines, because the line of a later marker can cross an earlier label.
    const labelLayer = svgElement('g', { 'data-time-marker-labels': '' })
    guide.append(labelLayer)
    for (const { marker, x } of visible) {
      const earlierTriangles = [...triangles]
      const triangle = triangleBox(x, plot, [...nowLabels, ...labels])
      triangles.push(triangle)
      const group = svgElement('g', { 'data-time-marker': marker.id })
      labelLayer.before(group)
      group.append(
        svgElement('line', {
          x1: x,
          x2: x,
          y1: triangle.y + triangle.height,
          y2: plot.y + plot.height,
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
      const box = placeLabel(
        x,
        triangle,
        { width: text.getComputedTextLength(), height: labelHeight },
        {
          plot,
          width: size.width,
          texts,
          // Beside the triangle, but in the same row as the label that pushed the triangle down.
          insideY: Math.max(plot.y, triangleBox(x, plot, nowLabels).y),
          labels: [...nowLabels, ...labels],
          triangles: earlierTriangles,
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
    labelBoxes.markers.set([...triangles, ...labels])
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
