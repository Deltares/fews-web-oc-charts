/** Read access to the x values of a series, in ascending order. */
interface SeriesTimes {
  readonly length: number
  xAt(index: number): unknown
}

/** Steps inspected on each side of the selection to find the usual step there. */
const NEIGHBOURS = 4

/** The distance between point `index - 1` and `index`, if both exist and differ. */
function stepBefore(index: number, points: SeriesTimes) {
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
function stepsAround(low: number, points: SeriesTimes) {
  const around = (direction: 1 | -1) =>
    Array.from({ length: NEIGHBOURS }, (_, offset) =>
      stepBefore(low + direction * (offset + 1), points),
    ).filter((step) => step !== undefined)
  return { before: around(-1), after: around(1) }
}

/** The step that a series keeps to around `low`; undefined when it has no fixed step there. */
export function regularStep(low: number, points: SeriesTimes): number | undefined {
  const { before, after } = stepsAround(low, points)
  // One step on a side says nothing about how regular that side is.
  const usual = [before, after]
    .map((steps) => (steps.length > 1 ? usualStep(steps) : undefined))
    .filter((step) => step !== undefined)
  return usual.length ? Math.max(...usual) : usualStep([...before, ...after])
}
