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

/** Top of the line of a label at `box`: it extends above the plot only next to its label. */
export const plainLineTop = (box: LabelBox | undefined, plot: Readonly<Region>) =>
  box && box.y < plot.y ? box.y + CAP_OFFSET : plot.y

/** How near another line can be to a line before a label between them seems to belong to both. */
export const lineReach = (width: number) => width + 2 * LINE_OFFSET

/** The label with the part of its line beside it. */
function withLine(box: LabelBox, x: number): LabelBox {
  const left = Math.min(box.x, x)
  return { ...box, x: left, width: Math.max(box.x + box.width, x) - left }
}

/** Whether a label above the plot and its line stay clear of `obstacles`, with room at the sides. */
export function isClearAbove(box: LabelBox, x: number, obstacles: readonly LabelBox[]) {
  const { x: left, width, ...rest } = withLine(box, x)
  const wide = { ...rest, x: left - SIDE_GAP, width: width + 2 * SIDE_GAP }
  return !obstacles.some((obstacle) => overlaps(wide, obstacle))
}

/** Whether the vertical line at `x` keeps its distance to a label. */
export const isClearOfLine = (box: LabelBox, x: number) =>
  x <= box.x - SIDE_GAP || x >= box.x + box.width + SIDE_GAP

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

/** Right of its line, or left of it when a marker follows closely or there is no room. */
export function placeNowLabel(x: number, size: Readonly<Size>, space: NowLabelSpace): LabelBox {
  const { plot, width, texts, markerLines } = space
  const reach = lineReach(size.width)
  // A marker at the same time, to half a pixel, is neither before nor after now.
  const close = markerLines.find((line) => Math.abs(line - x) > 0.5 && Math.abs(line - x) < reach)
  const sides =
    close !== undefined && close > x ? (['left', 'right'] as const) : (['right', 'left'] as const)
  const at = (y: number) => sides.map((side) => besideLine(x, y, size, side))

  const y = rowAbove(plot, size.height)
  const above =
    y < 0
      ? undefined
      : at(y).find((box) => fitsBetween(box, 0, width) && isClearAbove(box, x, texts))
  if (above) return above
  const inside = at(plot.y)
  const fitting = inside.filter((box) => fitsBetween(box, plot.x, plot.x + plot.width))
  return (
    fitting.find((box) => isClearAbove(box, x, texts)) ??
    fitting[0] ?? { ...inside[0], x: Math.max(0, Math.min(width - size.width, inside[0].x)) }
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
