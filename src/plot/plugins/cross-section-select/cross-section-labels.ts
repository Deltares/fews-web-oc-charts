import type { Region } from '../../../layout/layout.js'
import { mutedTooltipColor, resolveMarkColor } from '../../../theme/color-contrast.js'
import { applyFont, type ThemeTokens } from '../../../theme/theme.js'
import { displayInspectionValue } from '../../interaction/inspection.js'
import { markerSymbolPath, markerSymbolRotation } from '../../marks/line/marker-symbol.js'
import { accent } from '../../marks/mark-definition.js'
import { resolveLineStyles } from '../../marks/mark-styles.js'
import { svgElement } from '../../rendering/svg.js'
import type { LabelBox } from '../label-boxes.js'
import type { PlotContext } from '../plugin-definition.js'
import type { CrossSectionPoint, CrossSectionSelectOptions } from './cross-section-select.js'

const LABEL_GAP = 4
/** Horizontal distance between a point and its label. */
const LABEL_OFFSET = 12
const ENDED_MARKER_RADIUS = 4
/** Series colors shown in one label that stands for several ended series. */
const MAX_MERGED_SWATCHES = 3

interface LabelContext {
  readonly context: PlotContext
  readonly options: Readonly<CrossSectionSelectOptions>
  readonly theme: ThemeTokens
  readonly plot: Readonly<Region>
  /** The x position of the cross-section line. */
  readonly lineX: number
  /** Labels of other plugins, which stay where they are. */
  readonly obstacles: readonly LabelBox[]
  readonly layers: {
    readonly stems: SVGGElement
    readonly points: SVGGElement
    readonly labels: SVGGElement
  }
}

interface Label {
  readonly point: CrossSectionPoint
  readonly color: string
  readonly group: SVGGElement
  readonly width: number
  left: number
  top: number
}

function currentMarker(point: CrossSectionPoint, theme: ThemeTokens) {
  const { marker } = resolveLineStyles(point.mark, theme)
  const area = point.mark.markers ? marker.size : 16 * Math.PI
  const radius = Math.sqrt(area / Math.PI)
  const openShape = marker.shape === 'x' || marker.shape === 'plus'
  const node =
    marker.shape === 'circle'
      ? svgElement('circle', {
          cx: point.x,
          cy: point.y,
          r: radius,
          fill: marker.fill,
          stroke: marker.stroke,
          'stroke-width': marker.strokeWidth,
        })
      : svgElement('path', {
          d: markerSymbolPath(marker.shape, area),
          transform: `translate(${point.x},${point.y}) rotate(${markerSymbolRotation(marker.shape)})`,
          fill: openShape ? 'none' : marker.fill,
          stroke: marker.stroke,
          'stroke-width': marker.strokeWidth,
        })
  return { node, radius }
}

/** An open circle for every series, so its meaning does not depend on the marker shape. */
function endedMarker(point: CrossSectionPoint, color: string, theme: ThemeTokens) {
  const node = svgElement('circle', {
    cx: point.x,
    cy: point.y,
    r: ENDED_MARKER_RADIUS,
    fill: `var(--fews-chart-background, ${theme.background})`,
    stroke: color,
    'stroke-width': 2,
    'data-cross-section-ended': '',
  })
  return { node, radius: ENDED_MARKER_RADIUS + 1 }
}

function endedText(point: CrossSectionPoint, { context, options }: LabelContext) {
  const defaultText = displayInspectionValue(point.data.x, context, point.mark.x, 2)
  if (!options.formatEndedAt) return `${point.value} · ${defaultText}`
  const text = options.formatEndedAt(point.data.x, { mark: point.mark, defaultText })
  if (typeof text !== 'string') {
    throw new TypeError('crossSectionSelect.formatEndedAt must return a string.')
  }
  return `${point.value} · ${text}`
}

function labelTextColor(point: CrossSectionPoint, { options, theme }: LabelContext) {
  if (point.ended) return mutedTooltipColor(theme)
  if (options.labelColor === 'neutral') return theme.tooltipColor
  return resolveMarkColor(point.mark.stroke ?? accent(theme), theme, 'text')
}

/** Draws the pill of a label at the origin; `colors` are the series it stands for. */
function createLabel(
  point: CrossSectionPoint,
  value: string,
  colors: readonly string[],
  height: number,
  labelContext: LabelContext,
): Label {
  const { options, theme, layers } = labelContext
  const font = theme.fonts.tooltip
  const group = svgElement('g', { 'data-cross-section-entry': point.id ?? '' })
  if (point.ended) group.dataset.crossSectionEndedEntry = ''
  const background = svgElement('rect', {
    height,
    rx: height / 2,
    fill: theme.tooltipBackground,
  })
  group.append(background)
  let textX = height / 2
  if (options.labelColor === 'neutral') {
    const radius = font.size * 0.3
    for (const color of colors.slice(0, MAX_MERGED_SWATCHES)) {
      group.append(
        svgElement('circle', {
          cx: textX + radius,
          cy: height / 2,
          r: point.ended ? radius - 0.75 : radius,
          fill: point.ended ? 'none' : color,
          stroke: point.ended ? color : 'none',
          'stroke-width': 1.5,
          'data-cross-section-swatch': '',
        }),
      )
      textX += radius * 2 + LABEL_GAP
    }
  }
  const text = svgElement('text', {
    x: textX,
    y: height / 2,
    'dominant-baseline': 'central',
    fill: labelTextColor(point, labelContext),
    'data-cross-section-label': point.id ?? '',
  })
  text.textContent = value
  applyFont(text, font)
  group.append(text)
  layers.labels.append(group)
  const width = text.getComputedTextLength() + textX + height / 2
  background.setAttribute('width', String(width))
  return { point, color: colors[0], group, width, left: 0, top: 0 }
}

/**
 * The free position closest to `target` for a label at `left`. Candidates are the target and the
 * slots directly above and below every box it could collide with, so a label moves up or down
 * depending on which side is nearer.
 */
function freeTop(
  left: number,
  width: number,
  height: number,
  target: number,
  range: readonly [number, number],
  boxes: readonly LabelBox[],
): number | undefined {
  const nearby = boxes.filter(
    (box) => left < box.x + box.width + LABEL_GAP && box.x < left + width + LABEL_GAP,
  )
  return [
    target,
    ...nearby.flatMap((box) => [box.y - height - LABEL_GAP, box.y + box.height + LABEL_GAP]),
  ]
    .filter((top) => top >= range[0] && top <= range[1])
    .sort((a, b) => Math.abs(a - target) - Math.abs(b - target))
    .find((top) =>
      nearby.every(
        (box) => top >= box.y + box.height + LABEL_GAP || box.y >= top + height + LABEL_GAP,
      ),
    )
}

/** Ended series whose labels would read the same at the same place share one label. */
function mergeEnded(points: readonly CrossSectionPoint[], labelContext: LabelContext) {
  const groups: { readonly text: string; readonly points: CrossSectionPoint[] }[] = []
  for (const point of points) {
    const text = endedText(point, labelContext)
    const same = groups.find(
      (group) =>
        group.text === text &&
        Math.abs(group.points[0].x - point.x) < 1 &&
        Math.abs(group.points[0].y - point.y) <= ENDED_MARKER_RADIUS,
    )
    if (same) same.points.push(point)
    else groups.push({ text, points: [point] })
  }
  return groups
}

const byY = (a: Label, b: Label) => a.point.y - b.point.y

/** Draws the markers, value labels and connecting stems of the sampled points. */
export function renderCrossSectionLabels(
  points: readonly CrossSectionPoint[],
  labelContext: LabelContext,
) {
  const { theme, plot, layers, lineX, obstacles } = labelContext
  const height = theme.fonts.tooltip.size + 8
  const colorOf = (point: CrossSectionPoint) => resolveLineStyles(point.mark, theme).line.stroke
  const ended = points.filter((point) => point.ended)
  const current = points.filter((point) => !point.ended)

  const boxes: LabelBox[] = [...obstacles]
  // Ended markers come first, so a current value is never covered by an old one.
  for (const point of [...ended, ...current]) {
    const { node, radius } = point.ended
      ? endedMarker(point, colorOf(point), theme)
      : currentMarker(point, theme)
    node.dataset.crossSectionPoint = point.id ?? ''
    layers.points.append(node)
    boxes.push({
      x: point.x - radius,
      y: point.y - radius,
      width: radius * 2,
      height: radius * 2,
    })
  }

  const range = [plot.y, Math.max(plot.y, plot.y + plot.height - height)] as const
  const targetTop = (label: Label) =>
    Math.max(range[0], Math.min(range[1], label.point.y - height / 2))
  function finish(label: Label) {
    boxes.push({ x: label.left, y: label.top, width: label.width, height })
    label.group.setAttribute('transform', `translate(${label.left} ${label.top})`)
    const onLeft = label.left < label.point.x
    layers.stems.append(
      svgElement('line', {
        x1: label.point.x,
        y1: label.point.y,
        x2: onLeft ? label.left + label.width - height / 2 : label.left + height / 2,
        y2: label.top + height / 2,
        stroke: label.color,
        'stroke-width': 1,
        'data-cross-section-stem': label.point.id ?? '',
      }),
    )
  }

  const currentLabels = current
    .map((point) => createLabel(point, point.value, [colorOf(point)], height, labelContext))
    .sort(byY)
  for (const label of currentLabels) {
    const right = label.point.x + LABEL_OFFSET
    const left = label.point.x - LABEL_OFFSET - label.width
    label.left = right + label.width > plot.x + plot.width && left >= plot.x ? left : right
    const target = targetTop(label)
    label.top = freeTop(label.left, label.width, height, target, range, boxes) ?? target
    finish(label)
  }

  // Labels of ended series give way: away from the selection first, and left out when crowded.
  const maxShift = 2 * (height + LABEL_GAP)
  boxes.push({ x: lineX, y: plot.y, width: 0, height: plot.height })
  const endedLabels = mergeEnded(ended, labelContext)
    .map((group) =>
      createLabel(
        group.points[0],
        group.text,
        [...new Set(group.points.map(colorOf))],
        height,
        labelContext,
      ),
    )
    .sort(byY)
  for (const label of endedLabels) {
    const target = targetTop(label)
    const position = [label.point.x - LABEL_OFFSET - label.width, label.point.x + LABEL_OFFSET]
      .filter((left) => left >= plot.x && left + label.width <= plot.x + plot.width)
      .map((left) => ({ left, top: freeTop(left, label.width, height, target, range, boxes) }))
      .find(({ top }) => top !== undefined && Math.abs(top - target) <= maxShift)
    if (position?.top === undefined) {
      label.group.remove()
      continue
    }
    label.left = position.left
    label.top = position.top
    finish(label)
  }
}
