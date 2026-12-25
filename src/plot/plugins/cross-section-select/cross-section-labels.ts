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
import { columnTops } from './label-column.js'

const LABEL_GAP = 4
/** Horizontal distance between a point and its label. */
const LABEL_OFFSET = 12
const ENDED_MARKER_RADIUS = 4
/** Series colors shown in one label that stands for several ended series. */
const MAX_MERGED_SWATCHES = 3
/** Of a label with several rows. */
const LABEL_RADIUS = 6
const LABEL_PADDING = 8
const COLUMN_GAP = 10
const MAX_COLUMNS = 4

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

/** One line of a label: a value, and the points it stands for. */
interface LabelRow {
  readonly value: string
  readonly points: CrossSectionPoint[]
}

interface Label {
  readonly rows: readonly LabelRow[]
  readonly group: SVGGElement
  readonly width: number
  readonly height: number
  /** Vertical centre of each row in the label. */
  readonly rowY: readonly number[]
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

/** When the series of `point` ended, as shown in its label. */
function endedTime(point: CrossSectionPoint, { context, options }: LabelContext) {
  const defaultText = displayInspectionValue(point.data.x, context, point.mark.x, 2)
  if (!options.formatEndedAt) return defaultText
  const text = options.formatEndedAt(point.data.x, { mark: point.mark, defaultText })
  if (typeof text !== 'string') {
    throw new TypeError('crossSectionSelect.formatEndedAt must return a string.')
  }
  return text
}

function labelTextColor(point: CrossSectionPoint, { options, theme }: LabelContext) {
  if (point.ended) return mutedTooltipColor(theme)
  if (options.labelColor === 'neutral') return theme.tooltipColor
  return resolveMarkColor(point.mark.stroke ?? accent(theme), theme, 'text')
}

const lineColor = (point: CrossSectionPoint, theme: ThemeTokens) =>
  resolveLineStyles(point.mark, theme).line.stroke

/**
 * Gives the labels an outline, for a drawing in which their shadow can be missing: WebKit leaves
 * filters out of an SVG image.
 */
export function outlineCrossSectionLabels(plot: Element) {
  for (const background of plot.querySelectorAll('[data-cross-section-entry] > rect')) {
    background.setAttribute('stroke', 'currentColor')
    background.setAttribute('stroke-opacity', '0.4')
  }
}

/** Draws the marks in the series colors before a value; returns the x position after them. */
function appendSwatches(
  group: SVGGElement,
  { points }: LabelRow,
  x: number,
  y: number,
  theme: ThemeTokens,
) {
  const radius = theme.fonts.tooltip.size * 0.3
  const { ended } = points[0]
  const colors = [...new Set(points.map((point) => lineColor(point, theme)))]
  for (const color of colors.slice(0, MAX_MERGED_SWATCHES)) {
    group.append(
      svgElement('circle', {
        cx: x + radius,
        cy: y,
        r: ended ? radius - 0.75 : radius,
        fill: ended ? 'none' : color,
        stroke: ended ? color : 'none',
        'stroke-width': 1.5,
        'data-cross-section-swatch': '',
      }),
    )
    x += radius * 2 + LABEL_GAP
  }
  return x
}

function appendText(
  group: SVGGElement,
  text: string,
  attributes: Record<string, string | number>,
  { theme }: LabelContext,
) {
  const node = svgElement('text', { 'dominant-baseline': 'central', ...attributes })
  node.textContent = text
  applyFont(node, theme.fonts.tooltip)
  group.append(node)
  return node
}

/**
 * Draws a label at the origin: a pill for one value, or a box with a row per value, in `columns`
 * columns. The `time` at which the series ended follows the values once.
 */
function createLabel(
  rows: readonly LabelRow[],
  labelContext: LabelContext,
  time?: string,
  columns = 1,
): Label {
  const { options, theme, layers } = labelContext
  const { size } = theme.fonts.tooltip
  const rowHeight = size + LABEL_GAP
  const perColumn = Math.ceil(rows.length / columns)
  const height = perColumn * rowHeight + LABEL_GAP
  const [first] = rows[0].points
  const single = rows.length === 1
  const fill = labelTextColor(first, labelContext)
  const group = svgElement('g', { 'data-cross-section-entry': first.id ?? '' })
  if (first.ended) group.dataset.crossSectionEndedEntry = ''
  const rx = single ? height / 2 : LABEL_RADIUS
  const background = svgElement('rect', { height, rx, fill: theme.tooltipBackground })
  group.append(background)
  layers.labels.append(group)

  const padding = single ? height / 2 : LABEL_PADDING
  const rowY = rows.map((_, index) => LABEL_GAP / 2 + ((index % perColumn) + 0.5) * rowHeight)
  // Without a swatch, the rows of one box could not be told apart.
  const swatches = options.labelColor === 'neutral' || !single
  let x = padding
  for (let start = 0; start < rows.length; start += perColumn) {
    if (start) x += COLUMN_GAP
    const column = rows.slice(start, start + perColumn)
    const textX = swatches
      ? Math.max(
          ...column.map((row, index) => appendSwatches(group, row, x, rowY[start + index], theme)),
        )
      : x
    const texts = column.map(({ value, points }, index) =>
      appendText(
        group,
        single && time !== undefined ? `${value} · ${time}` : value,
        { x: textX, y: rowY[start + index], fill, 'data-cross-section-label': points[0].id ?? '' },
        labelContext,
      ),
    )
    const widths = texts.map((text) => text.getComputedTextLength())
    const width = Math.max(...widths)
    // Right-aligned like the values of a table.
    texts.forEach((text, index) => text.setAttribute('x', String(textX + width - widths[index])))
    x = textX + width
  }
  if (!single && time !== undefined) {
    const attributes = { x: x + COLUMN_GAP, y: height / 2, fill, 'data-cross-section-time': '' }
    x += COLUMN_GAP + appendText(group, time, attributes, labelContext).getComputedTextLength()
  }
  const width = x + padding
  background.setAttribute('width', String(width))
  return { rows, group, width, height, rowY, left: 0, top: 0 }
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

interface EndedGroup {
  readonly time: string
  readonly rows: readonly LabelRow[]
}

/**
 * Series that ended at the same time share one label, with that time once. Equal values at the
 * same place share a row.
 */
function groupEnded(
  points: readonly CrossSectionPoint[],
  labelContext: LabelContext,
): readonly EndedGroup[] {
  const groups: { readonly time: string; readonly rows: LabelRow[] }[] = []
  for (const point of [...points].sort((a, b) => a.y - b.y)) {
    const time = endedTime(point, labelContext)
    let group = groups.find(
      ({ time: other, rows }) => other === time && Math.abs(rows[0].points[0].x - point.x) < 1,
    )
    if (!group) {
      group = { time, rows: [] }
      groups.push(group)
    }
    const same = group.rows.find(
      ({ value, points: [first] }) =>
        value === point.value && Math.abs(first.y - point.y) <= ENDED_MARKER_RADIUS,
    )
    if (same) same.points.push(point)
    else group.rows.push({ value: point.value, points: [point] })
  }
  return groups
}

/** The labels of current values from top to bottom, per side of the line on which they go. */
function createCurrentLabels(points: readonly CrossSectionPoint[], labelContext: LabelContext) {
  const { plot } = labelContext
  const sides: Record<'left' | 'right', Label[]> = { left: [], right: [] }
  const labels = points
    .map((point) => ({
      point,
      label: createLabel([{ value: point.value, points: [point] }], labelContext),
    }))
    .sort((a, b) => a.point.y - b.point.y)
  for (const { point, label } of labels) {
    const right = point.x + LABEL_OFFSET
    const left = point.x - LABEL_OFFSET - label.width
    const side = right + label.width > plot.x + plot.width && left >= plot.x ? 'left' : 'right'
    label.left = side === 'left' ? left : right
    sides[side].push(label)
  }
  return sides
}

/** Draws the markers, value labels and stems of the points; returns the places of the first two. */
export function renderCrossSectionLabels(
  points: readonly CrossSectionPoint[],
  labelContext: LabelContext,
): readonly LabelBox[] {
  const { options, theme, plot, layers, lineX, obstacles } = labelContext
  const ended = points.filter((point) => point.ended)
  const current = points.filter((point) => !point.ended)

  const boxes: LabelBox[] = [...obstacles]
  // Ended markers come first, so a current value is never covered by an old one.
  for (const point of [...ended, ...current]) {
    const { node, radius } = point.ended
      ? endedMarker(point, lineColor(point, theme), theme)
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
  const drawn = () => boxes.slice(obstacles.length)
  if (!options.showLabels) return drawn()

  const rangeOf = (height: number) =>
    [plot.y, Math.max(plot.y, plot.y + plot.height - height)] as const
  /** The position level with the points of the label, as far as the plot allows. */
  function targetTop(label: Label) {
    const [low, high] = rangeOf(label.height)
    const ys = label.rows.map((row) => row.points[0].y)
    const middle = (Math.min(...ys) + Math.max(...ys)) / 2
    return Math.max(low, Math.min(high, middle - label.height / 2))
  }
  function finish(label: Label) {
    const { left, top, width, height, rows, rowY } = label
    boxes.push({ x: left, y: top, width, height })
    label.group.setAttribute('transform', `translate(${left} ${top})`)
    // The stem ends below the rounded end of the label.
    const inset = Math.min(height / 2, width / 2)
    rows.forEach(({ points: [point] }, index) => {
      layers.stems.append(
        svgElement('line', {
          x1: point.x,
          y1: point.y,
          x2: left < point.x ? left + width - inset : left + inset,
          y2: top + rowY[index],
          stroke: lineColor(point, theme),
          'stroke-width': 1,
          'data-cross-section-stem': point.id ?? '',
        }),
      )
    })
  }

  const sides = createCurrentLabels(current, labelContext)
  // On each side the labels have the order of their points, so their stems don't cross.
  for (const labels of [sides.right, sides.left]) {
    const tops = columnTops(
      labels.map((label) => ({ ...label, target: targetTop(label) })),
      rangeOf,
      [boxes, obstacles],
      LABEL_GAP,
    )
    labels.forEach((label, index) => {
      label.top = tops[index]
      finish(label)
    })
  }

  // Labels of ended series give way: away from the selection first, and left out when crowded.
  const line = { x: lineX, y: plot.y, width: 0, height: plot.height }
  boxes.push(line)

  function place(label: Label, x: number) {
    if (label.height > plot.height) return false
    const target = targetTop(label)
    const maxShift = Math.max(2 * (theme.fonts.tooltip.size + 12), label.height / 2)
    const position = [x - LABEL_OFFSET - label.width, x + LABEL_OFFSET]
      .filter((left) => left >= plot.x && left + label.width <= plot.x + plot.width)
      .map((left) => ({
        left,
        top: freeTop(left, label.width, label.height, target, rangeOf(label.height), boxes),
      }))
      .find(({ top }) => top !== undefined && Math.abs(top - target) <= maxShift)
    if (position?.top === undefined) return false
    label.left = position.left
    label.top = position.top
    return true
  }

  for (const { time, rows } of groupEnded(ended, labelContext)) {
    // A label that is too high for its place may fit with its values in more columns.
    const columns = Math.min(rows.length, MAX_COLUMNS)
    for (let count = 1; count <= columns; count += 1) {
      const label = createLabel(rows, labelContext, time, count)
      if (place(label, rows[0].points[0].x)) {
        finish(label)
        break
      }
      label.group.remove()
    }
  }
  return drawn().filter((box) => box !== line)
}
