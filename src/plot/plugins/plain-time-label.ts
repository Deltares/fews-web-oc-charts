import type { Region, Size } from '../../layout/layout.js'
import type { FontTokens, ThemeTokens } from '../../theme/theme.js'
import { overlaps, type LabelBox } from './label-boxes.js'

/**
 * How `currentTime` and `timeMarkers` look: `default` has a badge and triangles on top of the plot,
 * `plain` has only text beside a line that extends above the plot.
 */
export type TimeMarkStyle = 'default' | 'plain'

export function validateTimeMarkStyle(style: unknown, plugin: string) {
  if (style !== 'default' && style !== 'plain') {
    throw new TypeError(`${plugin}.style must be default or plain.`)
  }
}

export const PLAIN_LINE = { 'stroke-width': '1.5' } as const

/** Distance between a line and the text beside it. */
export const LINE_OFFSET = 4
/** Room kept free on both sides of a label. A little less than the offset, because of rounding. */
const SIDE_GAP = LINE_OFFSET - 0.5
/** Lines nearer than this are at the same position: smaller moves are not drawn. */
const SAME_LINE = 0.5
/** Distance between the plot and the labels above it. */
const PLOT_GAP = 2
/** The line starts at about the height of the capitals. */
const CAP_OFFSET = 2

export const plainLabelHeight = (font: FontTokens) => font.size + 2

/** The box of a label beside a line, right of it or left. */
export const besideLine = (x: number, y: number, size: Readonly<Size>, side: 'left' | 'right') => ({
  ...size,
  x: side === 'right' ? x + LINE_OFFSET : x - LINE_OFFSET - size.width,
  y,
})

/** Where a label goes above the plot; negative when there is no room. */
export const rowAbove = (plot: Readonly<Region>, height: number) => plot.y - PLOT_GAP - height

/** Top of a line next to its label above the plot. */
export const plainLineTop = (box: LabelBox) => box.y + CAP_OFFSET

/** The label with the part of its line beside it. */
function withLine(box: LabelBox, x: number): LabelBox {
  const left = Math.min(box.x, x)
  return { ...box, x: left, width: Math.max(box.x + box.width, x) - left }
}

/** Whether a label and the part of its line beside it stay clear of `obstacles`, with room at the sides. */
export function isClearBeside(box: LabelBox, x: number, obstacles: readonly LabelBox[]) {
  const { x: left, width, ...rest } = withLine(box, x)
  const wide = { ...rest, x: left - SIDE_GAP, width: width + 2 * SIDE_GAP }
  return !obstacles.some((obstacle) => overlaps(wide, obstacle))
}

/**
 * Whether another line is not between a label and its own line at `x`, nor through the label or
 * nearer to it. Lines at the same position, to half a pixel, belong to both.
 */
export function isClearOfLine(box: LabelBox, x: number, other: number) {
  return box.x > x
    ? other <= x + SAME_LINE || other >= box.x + box.width + LINE_OFFSET
    : other >= x - SAME_LINE || other <= box.x - LINE_OFFSET
}

/** Rows tried for a label inside the plot. */
const INSIDE_ROWS = 3

/** The heights to try inside the plot, from `top` down. */
export const rowsInside = (top: number, height: number, plot: Readonly<Region>) =>
  Array.from({ length: INSIDE_ROWS }, (_, row) => top + row * (height + 2 * PLOT_GAP)).filter(
    (y) => y + height <= plot.y + plot.height,
  )

export const fitsBetween = (box: LabelBox, start: number, end: number) =>
  box.x >= start && box.x + box.width <= end

export interface NowLabelSpace {
  readonly plot: Readonly<Region>
  /** Width of the whole plot element. */
  readonly width: number
  readonly texts: readonly LabelBox[]
  /** Positions of the time markers, the most important first. */
  readonly markerLines: readonly number[]
}

/**
 * Right of its line, or left of it when a marker follows closely or there is no room. A place above
 * the plot goes first, then one inside it. Now always has a label: when markers are close on both
 * sides, their lines give way to it.
 */
export function placeNowLabel(x: number, size: Readonly<Size>, space: NowLabelSpace): LabelBox {
  const { plot, width, texts, markerLines } = space
  const end = plot.x + plot.width
  const close = markerLines.find((line) =>
    (['left', 'right'] as const).some(
      (side) => !isClearOfLine(besideLine(x, 0, size, side), x, line),
    ),
  )
  const sides =
    close !== undefined && close > x ? (['left', 'right'] as const) : (['right', 'left'] as const)
  const at = (y: number) => sides.map((side) => besideLine(x, y, size, side))
  const isClear = (box: LabelBox) => markerLines.every((line) => isClearOfLine(box, x, line))

  const y = rowAbove(plot, size.height)
  const above = (y < 0 ? [] : at(y)).filter(
    (box) => fitsBetween(box, 0, width) && isClearBeside(box, x, texts),
  )
  const clearAbove = above.filter(isClear)
  // The margin on the right can have something of the application in it.
  const best = clearAbove.find((box) => fitsBetween(box, 0, end)) ?? clearAbove[0] ?? above[0]
  if (best) return best

  const inside = rowsInside(plot.y, size.height, plot)
    .flatMap(at)
    .filter((box) => fitsBetween(box, plot.x, end))
  const free = inside.filter((box) => isClearBeside(box, x, texts))
  const [first] = at(plot.y)
  return (
    free.find(isClear) ??
    free[0] ??
    inside[0] ?? { ...first, x: Math.max(0, Math.min(width - size.width, first.x)) }
  )
}

/** Keeps a text inside the plot readable on top of series, grid lines and other lines. */
export function setHalo(text: SVGTextElement, theme: ThemeTokens, on = true) {
  const halo = {
    stroke: `var(--fews-chart-background, ${theme.background})`,
    'stroke-width': '3',
    'stroke-linejoin': 'round',
    'paint-order': 'stroke',
  }
  for (const [name, value] of Object.entries(halo)) {
    if (on) text.setAttribute(name, value)
    else text.removeAttribute(name)
  }
}
