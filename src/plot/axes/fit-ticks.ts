import type { ScaleKind, ScaleValue } from '../../scales/scale.js'
import type { AxisOptions } from './axis.js'

/** The smallest space between two tick labels beside each other. */
const MIN_GAP = 8
/** The smallest space between two tick labels above each other. */
const MIN_LINE_GAP = 2
/** The height of a line of text, as a part of its font size. */
const LINE_HEIGHT = 1.2
const DAY = 86_400_000
/** Steps of days that d3 and the calendar ticks skip, between two days and a week. */
const DAY_STEPS = [3, 4]
/** How much smaller than a remembered step a step still counts as the same: months differ. */
const SAME_STEP = 0.9

export interface AxisTickLabel {
  value: ScaleValue
  primary: string
  secondary: string
}

export interface TickFitting {
  /** The tick count that the axis asks for. */
  count: number
  readonly ticks: (count: number) => readonly AxisTickLabel[]
  readonly position: (value: ScaleValue) => number
  readonly measure: (text: string) => number
  lineHeight: number
  /** The angle in degrees between the text and the axis: 90 for upright text on a vertical axis. */
  labelAngle?: number
  /** Whether the ticks are multiples of one step, so that every nth one is regular as well. */
  regular?: boolean
  /** For time scales that span a few days or more. */
  days?: {
    /** A tick at every midnight of the domain. */
    readonly ticks: () => readonly AxisTickLabel[]
    /** The calendar day of a value, counted from 1970 in the time zone. */
    readonly number: (value: ScaleValue) => number
  }
  /** The step that the axis took before, updated with the one it takes now. */
  memory?: TickMemory
}

/** How the labels of an axis lie along it: beside each other, or above each other. */
export function labelLines(
  { position, labelAngle }: Pick<AxisOptions, 'position' | 'labelAngle'>,
  fontSize: number,
  kind: ScaleKind,
): Pick<TickFitting, 'lineHeight' | 'labelAngle' | 'regular'> {
  const horizontal = position === 'top' || position === 'bottom'
  return {
    lineHeight: horizontal ? fontSize : fontSize * LINE_HEIGHT,
    labelAngle: horizontal ? labelAngle : labelAngle + 90,
    regular: kind !== 'time' && kind !== 'log',
  }
}

/** The step of an axis, for as long as `key` holds: its span, width and formats. */
export interface TickMemory {
  readonly key: string
  step?: number
}

/** The memory of `axis`, which starts anew when `key` changes. */
export function tickMemory<A extends object>(
  memories: WeakMap<A, TickMemory>,
  axis: A,
  key: string,
): TickMemory {
  let memory = memories.get(axis)
  if (memory?.key !== key) {
    memory = { key }
    memories.set(axis, memory)
  }
  return memory
}

type Ticks = readonly AxisTickLabel[]
type Row = 'primary' | 'secondary'

/** Whether two labels, centred on their ticks, are closer than the smallest gap. */
function collides(
  left: AxisTickLabel,
  right: AxisTickLabel,
  row: Row,
  { position, measure, lineHeight, labelAngle = 0 }: TickFitting,
) {
  const angle = (labelAngle * Math.PI) / 180
  const distance = Math.abs(position(right.value) - position(left.value))
  // Rotated labels also pass each other side by side.
  if (distance * Math.abs(Math.sin(angle)) >= lineHeight + MIN_LINE_GAP) return false
  const width = (measure(left[row]) + measure(right[row])) / 2
  return distance * Math.abs(Math.cos(angle)) < width + MIN_GAP
}

function rowFits(ticks: Ticks, row: Row, fitting: TickFitting) {
  const labelled = ticks
    .filter((tick) => tick[row])
    .sort((a, b) => fitting.position(a.value) - fitting.position(b.value))
  return labelled.every((tick, i) => i === 0 || !collides(labelled[i - 1], tick, row, fitting))
}

/**
 * The second line names a period once, at its first tick. The label of the period that the domain
 * starts in is left out when the next period begins too soon after it.
 */
function withoutPartialContext(ticks: Ticks, fitting: TickFitting): Ticks {
  if (ticks.every(({ secondary }) => secondary)) return ticks
  const [first, next] = ticks.filter(({ secondary }) => secondary)
  if (!next || !collides(first, next, 'secondary', fitting)) return ticks
  return ticks.map((tick) => (tick === first ? { ...tick, secondary: '' } : tick))
}

function fitted(ticks: Ticks, fitting: TickFitting): Ticks | undefined {
  const trimmed = withoutPartialContext(ticks, fitting)
  const fits = rowFits(trimmed, 'primary', fitting) && rowFits(trimmed, 'secondary', fitting)
  return fits ? trimmed : undefined
}

/** The typical distance between ticks, which is infinite for fewer than two. */
function stepOf(ticks: Ticks) {
  const values = ticks.map(({ value }) => Number(value)).sort((a, b) => a - b)
  const steps = values.slice(1).map((value, i) => value - values[i])
  const ordered = steps.toSorted((a, b) => a - b)
  return ordered[Math.floor(ordered.length / 2)] ?? Infinity
}

/** Every nth day of daily ticks, counted from a fixed day so panning is stable. */
function* dayMultiples(
  daily: Ticks,
  number: (value: ScaleValue) => number,
  steps: readonly number[],
) {
  for (const step of steps) yield daily.filter(({ value }) => number(value) % step === 0)
}

/** Every nth tick, counted from zero so that zero stays. */
function* everyNth(ticks: Ticks) {
  const step = stepOf(ticks)
  for (let n = 2; n < ticks.length; n += 1) {
    yield ticks.filter(({ value }) => Math.round(Number(value) / step) % n === 0)
  }
}

/** Ticks at ever larger regular steps. */
function* coarser(first: Ticks, fitting: TickFitting) {
  const { count, days, regular } = fitting
  // The tick sets skip the steps between two days and a week.
  const daily = days && stepOf(first) < 8 * DAY ? days.ticks() : undefined
  let pending = daily
  for (let next = count - 1; next > 0; next -= 1) {
    const ticks = fitting.ticks(next)
    if (pending && stepOf(ticks) > 4.5 * DAY) {
      yield* dayMultiples(pending, days!.number, DAY_STEPS)
      pending = undefined
    }
    yield ticks
  }
  if (pending) yield* dayMultiples(pending, days!.number, DAY_STEPS)
  // Longer steps, for where a week leaves a single label.
  if (daily) {
    const longer = daily.map((_, i) => i + 1).filter((step) => step > 4)
    yield* dayMultiples(daily, days!.number, longer)
  }
  // Steps such as 40, for where 20 is too close and 50 leaves a single label.
  if (regular) yield* everyNth(first)
}

/** Leaves out every label that would touch the one before it. */
function thinned(ticks: Ticks, fitting: TickFitting): Ticks {
  const result: AxisTickLabel[] = []
  let context: AxisTickLabel | undefined
  const ordered = [...ticks].sort((a, b) => fitting.position(a.value) - fitting.position(b.value))
  for (const tick of ordered) {
    const previous = result.at(-1)
    if (tick.primary && previous && collides(previous, tick, 'primary', fitting)) continue
    const hidden = !!context && !!tick.secondary && collides(context, tick, 'secondary', fitting)
    const kept = hidden ? { ...tick, secondary: '' } : tick
    if (kept.secondary) context = kept
    result.push(kept)
  }
  return result
}

/**
 * The ticks of an axis, at the first regular step at which the labels keep their distance: the
 * requested count when it fits, and fewer when the plot is too narrow or too low for it.
 * A coarser step with a single label is only taken when no step leaves two. With a `memory`,
 * the axis does not return to a finer step, so that labels don't jump while panning.
 */
export function fitTickLabels(fitting: TickFitting): Ticks {
  const { memory } = fitting
  const smallest = (memory?.step ?? 0) * SAME_STEP
  const accept = (ticks: Ticks) =>
    ticks.length && stepOf(ticks) >= smallest ? fitted(ticks, fitting) : undefined
  const take = (ticks: Ticks, result: Ticks) => {
    const step = stepOf(ticks)
    if (memory && Number.isFinite(step)) memory.step = step
    return result
  }

  const first = fitting.ticks(fitting.count)
  const unchanged = accept(first)
  if (unchanged) return take(first, unchanged)
  let single: Ticks | undefined
  for (const ticks of coarser(first, fitting)) {
    const result = accept(ticks)
    if (!result) continue
    if (result.length > 1) return take(ticks, result)
    single ??= result
  }
  // A remembered step that no longer leaves two labels is forgotten.
  if (memory?.step !== undefined) {
    memory.step = undefined
    return fitTickLabels(fitting)
  }
  return single ?? thinned(first, fitting)
}
