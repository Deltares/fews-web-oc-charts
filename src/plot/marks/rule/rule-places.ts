import type { Region, Size } from '../../../layout/layout.js'
import { overlaps, type LabelBox } from '../../plugins/label-boxes.js'

/** Distance to the edge of the plot. */
const EDGE_GAP = 4
/** The smallest distance to another label, and the one that a label takes when it moves. */
const LABEL_GAP = 1
const MOVED_GAP = 4
/** How much more room a better place needs before a label returns to it. */
const RETURN_GAP = 8

/** Where a text is on its line: at its own edge, at the other one, or moved inward. */
export interface TextPlace {
  readonly kind: 'own' | 'other' | 'inward'
  /** Position along the line. */
  readonly start: number
  readonly box: LabelBox
}

export interface TextRequest {
  readonly size: Size
  /** Whether the line is horizontal. */
  readonly horizontal: boolean
  /** Position of the line. */
  readonly position: number
  readonly anchor: 'start' | 'end'
  /** Whether the text may leave its own half of the line. */
  readonly flip: boolean
  readonly plot: Readonly<Region>
  /** Labels that the text gives way to. */
  readonly obstacles: readonly LabelBox[]
  /** The other lines in the same direction. */
  readonly lines: readonly { readonly position: number; readonly width: number }[]
  /**
   * The labels outside the plot, for a text that sticks out before (above, left of) or after it.
   * Undefined when it cannot stick out there.
   */
  outside(this: void, side: 'before' | 'after'): readonly LabelBox[] | undefined
  /** The place that the text has now, in a plot of the same size. */
  readonly previous: TextPlace | undefined
}

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value))

/**
 * The position across the line, and what is in the way there. The text is on its line. At the edge
 * of the plot it moves inside, but not onto another line, which it would seem to name: then it
 * stays on its own line and sticks out of the plot, when there is room for that.
 */
function placeAcross(request: TextRequest, thickness: number, low: number, length: number) {
  const { position, lines, obstacles, outside } = request
  const centred = position - thickness / 2
  const inside = clamp(centred, low, low + length - thickness)
  const covered = lines.some(
    (line) => Math.abs(line.position - inside - thickness / 2) < (thickness + line.width) / 2,
  )
  if (Math.abs(inside - centred) < 1 || !covered) return { across: inside, obstacles }
  const texts = outside(centred < inside ? 'before' : 'after')
  return texts && { across: centred, obstacles: [...obstacles, ...texts] }
}

/**
 * Finds a place for the text of a rule: its own edge of the plot, the other edge, or else as near
 * to its own edge as the labels in the way allow. The result follows from the request alone, apart
 * from `previous`: a text stays where it is until it has to move, or has ample room at a better
 * place, so that it does not go to and fro while the plot is panned or its data is refreshed.
 */
export function placeText(request: TextRequest): TextPlace | undefined {
  const { size, horizontal, anchor, flip, plot, previous } = request
  const [length, thickness] = horizontal ? [size.width, size.height] : [size.height, size.width]
  const [plotStart, plotLength, plotAcross, plotThickness] = horizontal
    ? [plot.x, plot.width, plot.y, plot.height]
    : [plot.y, plot.height, plot.x, plot.width]
  const first = plotStart + EDGE_GAP
  const last = plotStart + plotLength - EDGE_GAP - length
  if (last < first || size.height > plot.height - 2 * EDGE_GAP) return undefined

  const across = placeAcross(request, thickness, plotAcross, plotThickness)
  if (!across) return undefined
  const boxAt = (start: number): LabelBox =>
    horizontal ? { x: start, y: across.across, ...size } : { x: across.across, y: start, ...size }
  const wholeLine = horizontal
    ? { ...boxAt(plotStart), width: plotLength }
    : { ...boxAt(plotStart), height: plotLength }
  const blocks = across.obstacles
    .filter((box) => overlaps(wholeLine, box, LABEL_GAP))
    .map((box) =>
      horizontal
        ? { start: box.x, end: box.x + box.width }
        : { start: box.y, end: box.y + box.height },
    )
  const blocking = (start: number, extra = 0) =>
    blocks.filter(
      (block) =>
        start < block.end + LABEL_GAP + extra && block.start < start + length + LABEL_GAP + extra,
    )
  const isClear = (start: number, extra = 0) => !blocking(start, extra).length
  const place = (kind: TextPlace['kind'], start: number) => ({ kind, start, box: boxAt(start) })
  const isAllowed = (start: number) =>
    start >= first &&
    start <= last &&
    (flip || (anchor === 'start') === start + length / 2 <= plotStart + plotLength / 2)

  const edges = anchor === 'start' ? { own: first, other: last } : { own: last, other: first }
  const fromOther = previous?.kind === 'other' && flip && isClear(edges.other)
  const fromInward = previous?.kind === 'inward'
  const ownRoom = fromOther || fromInward ? RETURN_GAP : 0
  if (isClear(edges.own, ownRoom)) return place('own', edges.own)
  if (flip && isClear(edges.other, fromInward ? RETURN_GAP : 0)) return place('other', edges.other)
  if (fromInward && isAllowed(previous.start) && isClear(previous.start)) {
    return place('inward', previous.start)
  }

  let start = edges.own
  for (let inWay = blocking(start, ownRoom); inWay.length; inWay = blocking(start)) {
    start =
      anchor === 'start'
        ? Math.max(...inWay.map((block) => block.end)) + MOVED_GAP
        : Math.min(...inWay.map((block) => block.start)) - MOVED_GAP - length
  }
  if (isAllowed(start)) return place('inward', start)
  // Nothing else is left, so that a little room is enough.
  if (isClear(edges.own)) return place('own', edges.own)
  return flip && isClear(edges.other) ? place('other', edges.other) : undefined
}
