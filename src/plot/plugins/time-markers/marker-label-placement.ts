import type { Region, Size } from '../../../layout/layout.js'
import { moveAside, overlaps, type LabelBox } from '../label-boxes.js'
import {
  besideLine,
  fitsBetween,
  isClearBeside,
  isClearOfLine,
  LINE_OFFSET,
  rowAbove,
  rowsInside,
} from '../plain-time-label.js'

const TRIANGLE_WIDTH = 10
const TRIANGLE_HEIGHT = 8
/** Distance between the triangle and the label. */
const LABEL_OFFSET = 2
/** Distance between the line and a label beside the triangle. */
const SIDE_OFFSET = TRIANGLE_WIDTH / 2 + LABEL_OFFSET
/** How far the nearest edge of a label may be from its marker. */
const MAX_DISTANCE = 24
/** Rows tried for a label inside the plot. */
const INSIDE_ROWS = 3
/** Differences below this are rounding, or markers at the same time. */
const TOLERANCE = 0.01

/** What is drawn at the time of a marker, besides its label. */
export interface MarkerShape {
  readonly x: number
  /** Without a size in the plain look, which has no triangle. */
  readonly triangle: LabelBox
  readonly line: LabelBox
}

/** Everything a label has to take into account. */
export interface MarkerLabelSpace {
  readonly plot: Readonly<Region>
  /** Width of the whole plot element. */
  readonly width: number
  /** All visible markers, also those whose label is placed later. */
  readonly shapes: readonly MarkerShape[]
  readonly texts: readonly LabelBox[]
  /** The label of the current time and the marker labels that were placed before. */
  readonly labels: readonly LabelBox[]
  /** The line of the current time. */
  readonly nowLine: LabelBox | undefined
}

/** The triangle points down at the top edge of the plot, or hangs below the label of now. */
export function markerShape(
  x: number,
  plot: Readonly<Region>,
  now: LabelBox | undefined,
): MarkerShape {
  const at = (y: number) => ({
    x: x - TRIANGLE_WIDTH / 2,
    y,
    width: TRIANGLE_WIDTH,
    height: TRIANGLE_HEIGHT,
  })
  const blocked = (box: LabelBox) => !!now && overlaps(box, now)
  let triangle = at(plot.y - TRIANGLE_HEIGHT)
  if (triangle.y < 0 || blocked(triangle)) triangle = at(plot.y)
  if (now && blocked(triangle)) triangle = at(now.y + now.height)
  const top = triangle.y + triangle.height
  return {
    x,
    triangle,
    line: { x, y: top, width: 0, height: Math.max(0, plot.y + plot.height - top) },
  }
}

/**
 * Only a line over the height of the plot. It starts below the label of now when that is in its way
 * inside the plot, and is extended once its own label is above the plot.
 */
export function plainMarkerShape(
  x: number,
  plot: Readonly<Region>,
  now: LabelBox | undefined,
): MarkerShape {
  const covered =
    !!now && now.y >= plot.y && x > now.x - LABEL_OFFSET && x < now.x + now.width + LABEL_OFFSET
  const y = covered ? now.y + now.height + LABEL_OFFSET : plot.y
  return {
    x,
    triangle: { x, y, width: 0, height: 0 },
    line: { x, y, width: 0, height: Math.max(0, plot.y + plot.height - y) },
  }
}

const horizontalGap = (box: LabelBox, x: number) => Math.max(0, box.x - x, x - box.x - box.width)

function distance(left: LabelBox, right: LabelBox) {
  return Math.hypot(
    Math.max(0, left.x - right.x - right.width, right.x - left.x - left.width),
    Math.max(0, left.y - right.y - right.height, right.y - left.y - left.height),
  )
}

/** Three ways to see how far a label is from a marker; a reader may go by any of them. */
const measures: readonly ((box: LabelBox, marker: MarkerShape) => number)[] = [
  (box, { x }) => Math.abs(box.x + box.width / 2 - x),
  (box, { x }) => horizontalGap(box, x),
  (box, { triangle, line }) => Math.min(distance(box, triangle), distance(box, line)),
]

/** Whether a label at `box` is nowhere nearer to another marker than to its own. */
function belongsTo(box: LabelBox, own: MarkerShape, shapes: readonly MarkerShape[]) {
  const toOwn = measures.map((measure) => measure(box, own))
  return shapes.every(
    (other) =>
      Math.abs(other.x - own.x) < TOLERANCE ||
      measures.every((measure, index) => toOwn[index] <= measure(box, other) + TOLERANCE),
  )
}

function placeAbove(own: MarkerShape, size: Readonly<Size>, space: MarkerLabelSpace) {
  const { plot, width, shapes, labels, texts } = space
  const box: LabelBox = {
    ...size,
    x: Math.max(0, Math.min(width - size.width, own.x - size.width / 2)),
    y: plot.y - TRIANGLE_HEIGHT - LABEL_OFFSET - size.height,
  }
  if (box.y < 0) return undefined
  return moveAside(box, [...labels, ...texts], width, size.width / 2 + MAX_DISTANCE, (candidate) =>
    belongsTo(candidate, own, shapes),
  )
}

/** Beside the line, at the height of the triangle or a few rows lower. */
function placeInside(
  own: MarkerShape,
  size: Readonly<Size>,
  space: MarkerLabelSpace,
  obstacles: readonly LabelBox[],
) {
  const { plot, width, shapes } = space
  const top = Math.max(plot.y, own.triangle.y)
  const candidates = Array.from({ length: INSIDE_ROWS }, (_, row) => {
    // Below the triangle there is room closer to the line.
    const offset = row === 0 ? SIDE_OFFSET : LINE_OFFSET
    const y = top + row * (size.height + LABEL_OFFSET * 2)
    return [own.x + offset, own.x - offset - size.width].map((x) => ({
      offset,
      box: { ...size, x, y },
    }))
  }).flat()
  // Directly next to the line in any row, before moving away from it.
  for (const maxDistance of [0, MAX_DISTANCE]) {
    for (const { box, offset } of candidates) {
      const accept = (place: LabelBox) =>
        horizontalGap(place, own.x) >= offset - TOLERANCE &&
        place.x >= plot.x &&
        place.x + place.width <= plot.x + plot.width &&
        place.y + place.height <= plot.y + plot.height &&
        belongsTo(place, own, shapes)
      const maxShift = Math.max(0, maxDistance - offset)
      const place = moveAside(box, obstacles, width, maxShift, accept)
      if (place) return place
    }
  }
  return undefined
}

/**
 * Beside the line of now, on the side away from the marker: for when every place next to the
 * marker itself is taken and the line of now would strike through the label.
 */
function placeBeyondNow(
  own: MarkerShape,
  size: Readonly<Size>,
  space: MarkerLabelSpace,
  now: LabelBox,
  obstacles: readonly LabelBox[],
) {
  const { plot, width, shapes } = space
  const after = own.x <= now.x
  const x = after ? now.x + LINE_OFFSET : now.x - LINE_OFFSET - size.width
  const top = Math.max(plot.y, own.triangle.y)
  const accept = (place: LabelBox) =>
    (after
      ? place.x >= now.x + LINE_OFFSET - TOLERANCE
      : place.x + place.width <= now.x - LINE_OFFSET + TOLERANCE) &&
    place.x >= plot.x &&
    place.x + place.width <= plot.x + plot.width &&
    place.y + place.height <= plot.y + plot.height &&
    belongsTo(place, own, shapes)
  for (let row = 0; row < INSIDE_ROWS; row += 1) {
    const y = top + row * (size.height + LABEL_OFFSET * 2)
    const place = moveAside({ ...size, x, y }, obstacles, width, MAX_DISTANCE, accept)
    if (place) return place
  }
  return undefined
}

/**
 * The place for a label of the given size: above its triangle, moved aside if needed, or else
 * beside its line inside the plot. Never nearer to another marker than to its own, because it
 * would seem to belong to that one. Undefined when there is no such place.
 */
export function placeMarkerLabel(
  own: MarkerShape,
  size: Readonly<Size>,
  space: MarkerLabelSpace,
): LabelBox | undefined {
  const above = placeAbove(own, size, space)
  if (above) return above
  const obstacles = [
    ...space.labels,
    ...space.texts,
    ...space.shapes.filter((shape) => shape !== own).map(({ triangle }) => triangle),
  ]
  // The line of now may cross the label only when there is no other place, on either side of it.
  const { nowLine } = space
  const withoutNow =
    nowLine &&
    (placeInside(own, size, space, [...obstacles, nowLine]) ??
      placeBeyondNow(own, size, space, nowLine, obstacles))
  return withoutNow ?? placeInside(own, size, space, obstacles)
}

/**
 * The place for a label in the plain look: directly beside its line, above the plot or else inside
 * it. Right of the line, or left when now follows closely, the right is taken or the label would be
 * in the margin. Undefined when there is none, because without a triangle nothing else shows which
 * line a label further away belongs to.
 */
export function placePlainMarkerLabel(
  own: MarkerShape,
  size: Readonly<Size>,
  space: MarkerLabelSpace,
): LabelBox | undefined {
  const { plot, width, shapes, labels, texts, nowLine } = space
  const { x } = own
  const end = plot.x + plot.width
  const at = (y: number) => (['right', 'left'] as const).map((side) => besideLine(x, y, size, side))
  const isFree = (box: LabelBox) =>
    isClearBeside(box, x, [...labels, ...texts]) &&
    (!nowLine || isClearOfLine(box, x, nowLine.x)) &&
    belongsTo(box, own, shapes)

  const y = rowAbove(plot, size.height)
  // The line must reach the label.
  const above = y < 0 || own.line.y > plot.y ? [] : at(y).filter(isFree)
  return (
    above.find((box) => fitsBetween(box, 0, end)) ??
    above.find((box) => fitsBetween(box, 0, width)) ??
    rowsInside(own.line.y, size.height, plot)
      .flatMap(at)
      .find((box) => fitsBetween(box, plot.x, end) && isFree(box))
  )
}
