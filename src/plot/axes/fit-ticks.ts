import type { ScaleValue } from '../../scales/scale.js'

/** The smallest space between two tick labels on a horizontal axis. */
const MIN_GAP = 8
/** The smallest space between the lines of two rotated labels. */
const MIN_LINE_GAP = 2
const DAY = 86_400_000
/** Steps of days that d3 and the calendar ticks skip, between two days and a week. */
const DAY_STEPS = [3, 4]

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
  labelAngle?: number
  /** For time scales: the calendar day of a value, counted from 1970 in the time zone. */
  dayNumber?: (value: ScaleValue) => number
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

/** Every third or fourth day of daily ticks, counted from a fixed day so panning is stable. */
function* dayMultiples(ticks: Ticks, step: number, dayNumber: (value: ScaleValue) => number) {
  for (const days of DAY_STEPS) {
    if (days % step === 0) yield ticks.filter(({ value }) => dayNumber(value) % days === 0)
  }
}

/** Ticks at ever larger regular steps. */
function* coarser(first: Ticks, fitting: TickFitting) {
  const { count, dayNumber } = fitting
  let daily: { ticks: Ticks; step: number } | undefined
  for (let next = count; next > 0; next -= 1) {
    const ticks = next === count ? first : fitting.ticks(next)
    const days =
      ticks.length > 1 ? (Number(ticks[1].value) - Number(ticks[0].value)) / DAY : Number.NaN
    const pastDays = Number.isNaN(days) || days >= 2.5
    if (dayNumber && daily && pastDays) {
      yield* dayMultiples(daily.ticks, daily.step, dayNumber)
      daily = undefined
    } else if (dayNumber && days > 0.9 && days < 2.1) {
      daily ??= { ticks, step: Math.round(days) }
    }
    if (next < count) yield ticks
  }
  if (dayNumber && daily) yield* dayMultiples(daily.ticks, daily.step, dayNumber)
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
 * The ticks of a horizontal axis, at the first regular step at which the labels keep their
 * distance: the requested count when it fits, and fewer when the plot is too narrow for it.
 */
export function fitTickLabels(fitting: TickFitting): Ticks {
  const first = fitting.ticks(fitting.count)
  const unchanged = fitted(first, fitting)
  if (unchanged) return unchanged
  for (const ticks of coarser(first, fitting)) {
    const result = ticks.length ? fitted(ticks, fitting) : undefined
    if (result) return result
  }
  return thinned(first, fitting)
}
