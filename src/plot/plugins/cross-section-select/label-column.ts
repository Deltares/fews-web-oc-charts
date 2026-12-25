import type { LabelBox } from '../label-boxes.js'

/** Distances closer than this are equal, so rounding does not decide between two places. */
const PRECISION = 1e-6

export interface ColumnLabel {
  readonly left: number
  readonly width: number
  readonly height: number
  /** The top at which the label is level with its point. */
  readonly target: number
}

/** The highest and the lowest top of a label of `height`. */
export type TopRange = (height: number) => readonly [number, number]

/** A label with its places counted from its slot in a column that is packed from the top. */
interface Slot {
  readonly offset: number
  readonly target: number
  readonly low: number
  readonly high: number
  /** Places that are too close to a box, without their ends. */
  readonly blocked: readonly (readonly [number, number])[]
}

function toSlots(
  labels: readonly ColumnLabel[],
  range: TopRange,
  boxes: readonly LabelBox[],
  gap: number,
): readonly Slot[] {
  let offset = 0
  return labels.map(({ left, width, height, target }) => {
    const [low, high] = range(height)
    const start = offset
    offset += height + gap
    return {
      offset: start,
      target: target - start,
      low: low - start,
      high: high - start,
      blocked: boxes
        .filter((box) => left < box.x + box.width + gap && box.x < left + width + gap)
        .map((box) => [box.y - height - gap - start, box.y + box.height + gap - start] as const),
    }
  })
}

/** How far `place` is from the target, or infinite where the label can't be. */
function distance({ target, low, high, blocked }: Slot, place: number) {
  if (place < low - PRECISION || place > high + PRECISION) return Infinity
  const free = blocked.every(([from, to]) => place <= from + PRECISION || place >= to - PRECISION)
  return free ? Math.abs(place - target) : Infinity
}

/**
 * The tops with the smallest total distance to the targets, with every label below the one before
 * it. Counted from their slots, that means places that never decrease. The best places are always
 * a target, or an end of a free range, of one of the labels, so only those are tried. Of equally
 * good solutions the lowest is taken, which leaves the first of two close labels at its point.
 */
function closestTops(slots: readonly Slot[]): readonly number[] | undefined {
  const places = [
    ...new Set(
      slots.flatMap(({ target, low, high, blocked }) => [target, low, high, ...blocked.flat()]),
    ),
  ].sort((a, b) => a - b)
  /** Per label and place: the best place of that label up to there. */
  const choices: number[][] = []
  let totals = places.map(() => 0)
  for (const slot of slots) {
    const choice: number[] = []
    let best = 0
    const next = places.map((place, index) => totals[index] + distance(slot, place))
    next.forEach((total, index) => {
      if (total <= next[best] + PRECISION) best = index
      choice.push(best)
    })
    totals = choice.map((index) => next[index])
    choices.push(choice)
  }
  let index = places.length - 1
  if (!Number.isFinite(totals[index])) return undefined
  const tops: number[] = []
  for (let label = slots.length - 1; label >= 0; label -= 1) {
    index = choices[label][index]
    tops.unshift(places[index] + slots[label].offset)
  }
  return tops
}

/**
 * The tops of labels in one column, in the given order from top to bottom and as close to their
 * targets as possible. They stay clear of the first of `obstacles` that leaves room for all, or
 * else of no box. Labels that can't all fit are spread over the full height, and then overlap.
 */
export function columnTops(
  labels: readonly ColumnLabel[],
  range: TopRange,
  obstacles: readonly (readonly LabelBox[])[],
  gap: number,
): readonly number[] {
  for (const boxes of [...obstacles, []]) {
    const tops = closestTops(toSlots(labels, range, boxes, gap))
    if (tops) return tops
  }
  return labels.map(({ height }, index) => {
    const [low, high] = range(height)
    return low + ((high - low) * index) / Math.max(1, labels.length - 1)
  })
}
