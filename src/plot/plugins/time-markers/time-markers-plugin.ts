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

/** The triangle points down at the top edge of the plot, or hangs below what is in its way. */
function triangleBox(x: number, plot: Readonly<Region>, now: LabelBox | undefined): LabelBox {
  const at = (y: number) => ({
    x: x - TRIANGLE_WIDTH / 2,
    y,
    width: TRIANGLE_WIDTH,
    height: TRIANGLE_HEIGHT,
  })
  const above = at(plot.y - TRIANGLE_HEIGHT)
  const inside = at(plot.y)
  if (above.y >= 0 && !(now && overlaps(above, now))) return above
  return now && overlaps(inside, now) ? at(now.y + now.height) : inside
}

interface LabelSpace {
  readonly plot: Readonly<Region>
  /** Width of the whole plot element. */
  readonly width: number
  readonly texts: readonly LabelBox[]
  /** Labels that were placed before. */
  readonly labels: readonly LabelBox[]
  /** Triangles of the other markers. They only matter inside the plot: labels above clear them. */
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
  { plot, width, texts, labels, triangles }: LabelSpace,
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
    .map((left) => ({ ...size, x: left, y: Math.max(plot.y, triangle.y) }))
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
      .map((marker) => {
        const x = binding.project(marker.time)
        return { marker, x, triangle: triangleBox(x, plot, now) }
      })
    if (!visible.length) {
      labelBoxes.markers.set([])
      return
    }

    const color = `var(--fews-chart-time-marker-color, ${theme.foreground})`
    const font = { ...theme.fonts.tooltip, weight: '600' }
    const labelHeight = font.size + 2
    const texts = plotTextBoxes(context.element, size)
    const triangles = visible.map(({ triangle }) => triangle)
    const labels: LabelBox[] = []
    for (const { marker, x, triangle } of visible) {
      const group = svgElement('g', { 'data-time-marker': marker.id })
      guide.append(group)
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
        'data-time-marker-label': '',
        'dominant-baseline': 'central',
        fill: color,
      })
      text.textContent = marker.label
      applyFont(text, font)
      group.append(text)
      const box = placeLabel(
        x,
        triangle,
        { width: text.getComputedTextLength(), height: labelHeight },
        {
          plot,
          width: size.width,
          texts,
          labels: [...(now ? [now] : []), ...labels],
          triangles: triangles.filter((other) => other !== triangle),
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
