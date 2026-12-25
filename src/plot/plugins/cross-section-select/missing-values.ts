/** Read access to the points of a mark, in ascending x order. */
export interface SeriesPoints {
  readonly length: number
  xAt(index: number): unknown
  yAt(index: number): unknown
}

/** What a series has near the selection; both are indices of points with a valid value. */
export interface NearbySample {
  /** The point whose value counts as current. */
  readonly current?: number
  /** The last valid point, when the series has no valid point at or after the selection. */
  readonly last?: number
}

/** Steps inspected on each side of the selection to find the usual step there. */
const NEIGHBOURS = 4

const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

/** The distance between point `index - 1` and `index`, if both exist and differ. */
function stepBefore(index: number, points: Omit<SeriesPoints, 'yAt'>) {
  if (index < 1 || index >= points.length) return undefined
  const step = Number(points.xAt(index)) - Number(points.xAt(index - 1))
  return step > 0 && Number.isFinite(step) ? step : undefined
}

/** The step that most of `steps` are close to, if there is one. */
function usualStep(steps: readonly number[]) {
  if (!steps.length) return undefined
  const median = [...steps].sort((a, b) => a - b)[Math.floor((steps.length - 1) / 2)]
  const close = steps.filter((step) => Math.abs(step - median) <= median / 4)
  return close.length * 2 > steps.length ? median : undefined
}

/** The steps before and after the one that contains the selection. */
function stepsAround(low: number, points: Omit<SeriesPoints, 'yAt'>) {
  const around = (direction: 1 | -1) =>
    Array.from({ length: NEIGHBOURS }, (_, offset) =>
      stepBefore(low + direction * (offset + 1), points),
    ).filter((step) => step !== undefined)
  return { before: around(-1), after: around(1) }
}

/** The step that a series keeps to around `low`; undefined when it has no fixed step there. */
export function regularStep(low: number, points: Omit<SeriesPoints, 'yAt'>): number | undefined {
  const { before, after } = stepsAround(low, points)
  // One step on a side says nothing about how regular that side is.
  const usual = [before, after]
    .map((steps) => (steps.length > 1 ? usualStep(steps) : undefined))
    .filter((step) => step !== undefined)
  return usual.length ? Math.max(...usual) : usualStep([...before, ...after])
}

/**
 * The time step of a series around the selection, where `low` is the first point at or after it.
 *
 * It is the step that contains the selection, unless that one is long compared to the usual step
 * before and after it: then rows are missing there, and the usual step counts. Points with a
 * missing value do count as steps, because they are part of the time grid.
 */
export function localStep(low: number, points: Omit<SeriesPoints, 'yAt'>): number {
  const { before, after } = stepsAround(low, points)
  const all = [...before, ...after]
  const containing = stepBefore(low, points)
  if (!all.length) return containing ?? 0
  const usual = [usualStep(before), usualStep(after)].filter((step) => step !== undefined)
  // Without a usual step the series is irregular, so any step seen nearby is normal.
  const typical = usual.length ? Math.max(...usual) : (usualStep(all) ?? Math.max(...all))
  return Math.min(containing ?? Infinity, typical)
}

/**
 * Finds the value that is current at `value`: the first valid point at or after it, else the last
 * one before it, when that point is near enough. An explicit `tolerance` is inclusive. The local
 * step is not, so a missing value exactly on the selection does not borrow its neighbour's value.
 */
export function nearbySample(
  value: number,
  low: number,
  points: SeriesPoints,
  tolerance: number | undefined,
): NearbySample {
  let next = low
  while (next < points.length && !finite(points.yAt(next))) next += 1
  let previous = low - 1
  while (previous >= 0 && !finite(points.yAt(previous))) previous -= 1

  const reach = tolerance ?? localStep(low, points)
  const near = (index: number) => {
    const distance = Math.abs(Number(points.xAt(index)) - value)
    return distance === 0 || (tolerance === undefined ? distance < reach : distance <= reach)
  }
  const hasNext = next < points.length
  const hasPrevious = previous >= 0
  let current: number | undefined
  if (hasNext && near(next)) current = next
  else if (hasPrevious && near(previous)) current = previous
  return { current, last: hasPrevious && !hasNext ? previous : undefined }
}
