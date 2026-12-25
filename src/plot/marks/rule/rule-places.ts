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

interface Line extends Pick<TextRequest, 'anchor' | 'flip' | 'previous'> {
  /** The first and the last position of the text. */
  readonly first: number
  readonly last: number
  /** Length of the text. */
  readonly length: number
  /** What is in the way on the line. */
  readonly blocks: readonly { readonly start: number; readonly end: number }[]
}

/** The first free position from the own edge inward; it can be past the end of the line. */
function nearestToEdge({ anchor, first, last, length, blocks }: Line, room: number) {
  const inWay = (start: number, gap: number) =>
    blocks.filter((block) => start < block.end + gap && block.start < start + length + gap)
  let start = anchor === 'start' ? first : last
  let found = inWay(start, LABEL_GAP + room)
  while (found.length) {
    start =
      anchor === 'start'
        ? Math.max(...found.map((block) => block.end)) + MOVED_GAP
        : Math.min(...found.map((block) => block.start)) - MOVED_GAP - length
    found = inWay(start, LABEL_GAP)
  }
  return start
}

function placeAlong(line: Line): Omit<TextPlace, 'box'> | undefined {
  const { anchor, flip, previous, first, last, length, blocks } = line
  const [own, other] = anchor === 'start' ? [first, last] : [last, first]
  const isClear = (start: number, room = 0) =>
    blocks.every(
      (block) =>
        start >= block.end + LABEL_GAP + room || block.start >= start + length + LABEL_GAP + room,
    )
  const isFree = (kind: TextPlace['kind'], start: number, room = 0) => {
    if (kind === 'other' && !flip) return false
    if (kind === 'inward' && (start < first || start > last)) return false
    if (kind === 'inward' && !flip && Math.abs(start - own) >= Math.abs(start - other)) return false
    return isClear(start, room)
  }
  const wasInward = previous?.kind === 'inward'
  const wasOther = previous?.kind === 'other' && isFree('other', other)
  const ownRoom = wasInward || wasOther ? RETURN_GAP : 0
  const places = [
    { kind: 'own', start: own, room: ownRoom },
    { kind: 'other', start: other, room: wasInward ? RETURN_GAP : 0 },
    ...(wasInward ? [{ kind: 'inward', start: previous.start, room: 0 } as const] : []),
    { kind: 'inward', start: nearestToEdge(line, ownRoom), room: 0 },
    // Nothing else is left, so that a little room is enough.
    { kind: 'own', start: own, room: 0 },
    { kind: 'other', start: other, room: 0 },
  ] as const
  const place = places.find(({ kind, start, room }) => isFree(kind, start, room))
  return place && { kind: place.kind, start: place.start }
}

/**
 * Finds a place for the text of a rule: its own edge of the plot, the other edge, or else as near
 * to its own edge as the labels in the way allow. The result follows from the request alone, apart
 * from `previous`: a text stays where it is until it has to move, or has ample room at a better
 * place, so that it does not go to and fro while the plot is panned or its data is refreshed.
 */
export function placeText(request: TextRequest): TextPlace | undefined {
  const { size, horizontal, plot } = request
  // Both directions are the same with x and y exchanged.
  const turn = (box: LabelBox): LabelBox =>
    horizontal ? box : { x: box.y, y: box.x, width: box.height, height: box.width }
  const { width: length, height: thickness } = turn({ x: 0, y: 0, ...size })
  const area = turn(plot)
  const first = area.x + EDGE_GAP
  const last = area.x + area.width - EDGE_GAP - length
  if (last < first || size.height > plot.height - 2 * EDGE_GAP) return undefined
  const across = placeAcross(request, thickness, area.y, area.height)
  if (!across) return undefined

  const wholeLine = { x: area.x, y: across.across, width: area.width, height: thickness }
  const blocks = across.obstacles
    .map(turn)
    .filter((box) => overlaps(wholeLine, box, LABEL_GAP))
    .map((box) => ({ start: box.x, end: box.x + box.width }))
  const place = placeAlong({ ...request, first, last, length, blocks })
  if (!place) return undefined
  return {
    ...place,
    box: turn({ x: place.start, y: across.across, width: length, height: thickness }),
  }
}
