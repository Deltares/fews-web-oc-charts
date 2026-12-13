import type { EnsembleMember } from '../../data-store/ensemble.js'
import type { Region } from '../../layout/layout.js'
import type { ScaleBinding } from '../../scales/scale.js'
import {
  controlMemberIndex,
  type EnsembleMark,
  type EnsembleOptions,
} from '../marks/ensemble/ensemble.js'
import {
  drawnMemberCount,
  ensembleStatistics,
  visibleParts,
} from '../marks/ensemble/ensemble-parts.js'
import { stepIndexAt, stepInterval, type EnsembleCurve } from '../marks/ensemble/ensemble-curve.js'
import { circularMean } from '../../scales/units.js'
import { markUnitOf } from '../units.js'
import { axisDistance } from './point-hit-testing.js'

export interface EnsembleHitStatistic {
  /** `p5`, `median`, `mean`, … */
  readonly label: string
  /** Quantile probability in [0, 1]; undefined for the mean. */
  readonly probability: number | undefined
  readonly value: number
}

/** One drawn statistic or the control member at the inspected step. */
export interface EnsembleHitPart {
  readonly part: 'spread' | 'median' | 'mean' | 'control'
  /** `90%`, `Median`, `Mean` or the control member's label. */
  readonly label: string
  /** Value of a line part; undefined for spread bands. */
  readonly value: number | undefined
  /** Band bounds; undefined for line parts. */
  readonly lower: number | undefined
  readonly upper: number | undefined
  /** Band percentiles, e.g. `[25, 75]`; undefined for line parts. */
  readonly band?: readonly [number, number]
}

/** Inspection of one ensemble time step. */
export interface EnsembleHit {
  readonly index: number
  /** x of the inspected sample; for a step curve, the sample whose interval holds the pointer. */
  readonly x: number
  /** Value of the nearest drawn member or statistic line at this step. */
  readonly y: number
  readonly px: number
  readonly py: number
  readonly distance: number
  /** Nearest drawn member (or the control member) when that line is nearest. */
  readonly member: EnsembleMember | undefined
  /** Every drawn band, statistic line and control member with a finite value at this step. */
  readonly parts: readonly EnsembleHitPart[]
  /** Finite drawn statistics at this step: quantiles ascending, then the mean. */
  readonly statistics: readonly EnsembleHitStatistic[]
  readonly exceedance: Readonly<{ threshold: number; probability: number }> | undefined
}

export function isEnsembleHit(hit: object): hit is EnsembleHit {
  return 'statistics' in hit
}

/** Index of the step whose x pixel is nearest to `px`; ties go to the earlier step. */
function nearestStep(mark: EnsembleMark, xScale: ScaleBinding, px: number) {
  const store = mark.data
  const target = xScale.invert(px)
  let low = 0
  let high = store.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (store.xAt(middle) < target) low = middle + 1
    else high = middle
  }
  const candidates = [low - 1, low].filter((index) => index >= 0 && index < store.length)
  let best: number | undefined
  let bestDistance = Infinity
  for (const index of candidates) {
    const distance = Math.abs(xScale.project(store.xAt(index)) - px)
    if (distance < bestDistance) {
      best = index
      bestDistance = distance
    }
  }
  return best
}

/**
 * Pixel x on the horizontal segment of step `index` nearest to `px`: the pointer itself
 * while it is over the step, so the highlight and tooltip follow it along the step.
 */
function onStep(
  store: EnsembleMark['data'],
  curve: EnsembleCurve,
  index: number,
  xScale: ScaleBinding,
  px: number,
) {
  const [from, to] = stepInterval(store, curve, index).map((value) => xScale.project(value))
  return Math.min(Math.max(px, Math.min(from, to)), Math.max(from, to))
}

/** `90%` for a central band, otherwise the percentile range. */
export function bandLabel(low: number, high: number) {
  return low + high === 100 ? `${high - low}%` : `${low}–${high}%`
}

function percentileLabel(probability: number) {
  return probability === 0.5 ? 'median' : `p${Math.round(probability * 1e6) / 1e4}`
}

type Statistics = ReturnType<typeof ensembleStatistics>

/** Band and median quantiles in probability order, then the mean. */
function reportedStatistics(statistics: Statistics, index: number): EnsembleHitStatistic[] {
  const quantiles = new Map<number, number>()
  for (const [low, high, lowStatistic, highStatistic] of statistics.bands) {
    quantiles.set(low / 100, lowStatistic.at(index))
    quantiles.set(high / 100, highStatistic.at(index))
  }
  if (statistics.median) quantiles.set(0.5, statistics.median.at(index))
  const reported: EnsembleHitStatistic[] = [...quantiles]
    .sort(([left], [right]) => left - right)
    .map(([probability, value]) => ({ label: percentileLabel(probability), probability, value }))
  if (statistics.mean) {
    reported.push({ label: 'mean', probability: undefined, value: statistics.mean.at(index) })
  }
  return reported
}

/** Every drawn band, statistic line and control member with a finite value at `index`. */
function drawnParts(
  statistics: Statistics,
  options: Readonly<EnsembleOptions>,
  store: EnsembleMark['data'],
  index: number,
): EnsembleHitPart[] {
  const parts: EnsembleHitPart[] = []
  for (const [low, high, lowStatistic, highStatistic] of statistics.bands) {
    const lower = lowStatistic.at(index)
    const upper = highStatistic.at(index)
    if (Number.isFinite(lower) && Number.isFinite(upper))
      parts.push({
        part: 'spread',
        label: bandLabel(low, high),
        value: undefined,
        lower,
        upper,
        band: Object.freeze([low, high] as const),
      })
  }
  const linePart = (part: 'median' | 'mean' | 'control', label: string, value: number) => {
    if (Number.isFinite(value))
      parts.push({ part, label, value, lower: undefined, upper: undefined })
  }
  if (statistics.median) linePart('median', 'Median', statistics.median.at(index))
  if (statistics.mean) linePart('mean', 'Mean', statistics.mean.at(index))
  if (options.control) {
    const member = controlMemberIndex(store, options.control.member)
    linePart('control', store.members[member].label, store.valueAt(member, index))
  }
  return parts
}

/** The drawn line nearest the pointer at `index`: a member, the control or a statistic. */
function nearestLine(
  statistics: Statistics,
  options: Readonly<EnsembleOptions>,
  store: EnsembleMark['data'],
  index: number,
  distance: (value: number) => number,
) {
  const lines: { value: number; member: number | undefined }[] = []
  for (let member = 0; member < drawnMemberCount(options, store); member += 1) {
    lines.push({ value: store.valueAt(member, index), member })
  }
  if (options.control) {
    const member = controlMemberIndex(store, options.control.member)
    lines.push({ value: store.valueAt(member, index), member })
  }
  if (statistics.median) lines.push({ value: statistics.median.at(index), member: undefined })
  if (statistics.mean) lines.push({ value: statistics.mean.at(index), member: undefined })
  for (const [, , low, high] of statistics.bands) {
    lines.push(
      { value: low.at(index), member: undefined },
      { value: high.at(index), member: undefined },
    )
  }
  let nearest: { value: number; member: number | undefined; distance: number } | undefined
  for (const line of lines) {
    if (!Number.isFinite(line.value)) continue
    const lineDistance = distance(line.value)
    if (!nearest || lineDistance < nearest.distance) nearest = { ...line, distance: lineDistance }
  }
  return nearest
}

function replaceMean(parts: EnsembleHitPart[], reported: EnsembleHitStatistic[], mean: number) {
  const part = parts.findIndex((candidate) => candidate.part === 'mean')
  if (part >= 0) {
    if (Number.isFinite(mean)) parts[part] = { ...parts[part], value: mean }
    else parts.splice(part, 1)
  }
  const statistic = reported.findIndex((candidate) => candidate.label === 'mean')
  if (statistic >= 0) reported[statistic] = { ...reported[statistic], value: mean }
}

export function ensembleHits(
  mark: EnsembleMark,
  scales: Readonly<Record<string, ScaleBinding>>,
  point: { readonly x: number; readonly y: number },
  axis: 'x' | 'y' | 'xy',
  plot: Readonly<Region>,
): readonly EnsembleHit[] {
  const options = visibleParts(mark.options.get().resolved)
  const store = mark.data
  const _version = store.version
  const xScale = scales[mark.x]
  const yScale = scales[mark.y]
  if (!options.visible || !xScale || !yScale || !store.length) return []
  const curve = options.curve
  const index =
    curve === 'linear'
      ? nearestStep(mark, xScale, point.x)
      : stepIndexAt(store, curve, xScale.invert(point.x))
  if (index === undefined) return []
  const x = store.xAt(index)
  const px = curve === 'linear' ? xScale.project(x) : onStep(store, curve, index, xScale, point.x)
  if (px < plot.x || px > plot.x + plot.width) return []

  const statistics = ensembleStatistics(options, store)
  const reported = reportedStatistics(statistics, index)
  const parts = drawnParts(statistics, options, store, index)
  const circular = (markUnitOf(mark) ?? markUnitOf(mark, mark.y))?.circular
  if (circular) {
    // Directions (#292): the read-out mean is the circular mean of the members (350° and 10°
    // average to 0°, not 180°). The drawn mean line is unchanged until wrap drawing lands.
    const values = Array.from({ length: store.members.length }, (_, member) =>
      store.valueAt(member, index),
    )
    const mean = circularMean(values, circular.period)
    replaceMean(parts, reported, mean)
  }

  const nearest = nearestLine(statistics, options, store, index, (value) =>
    Math.abs(yScale.project(value) - point.y),
  )
  if (!nearest) return []
  const py = yScale.project(nearest.value)
  const dx = px - point.x
  const dy = py - point.y
  const threshold = options.exceedance ? options.exceedance.threshold : undefined
  return [
    Object.freeze({
      index,
      x,
      y: nearest.value,
      px,
      py,
      distance: axisDistance(axis, dx, dy),
      member: nearest.member === undefined ? undefined : store.members[nearest.member],
      parts: Object.freeze(parts),
      statistics: Object.freeze(reported.filter(({ value }) => Number.isFinite(value))),
      exceedance:
        threshold === undefined
          ? undefined
          : Object.freeze({ threshold, probability: store.exceedance(threshold).at(index) }),
    }),
  ]
}
