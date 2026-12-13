// The unit model (#292): stored values stay in their source unit and source datum; the library
// converts only what people read. Two linear conversions run in this order:
//
// 1. a mark's own `seriesConversions` (per series: a datum shift, a catchment area, a time step),
//    which take its stored values to its scale's state;
// 2. the scale's `display` conversion (per person: m → ft, K → °C), applied to ticks, tooltip,
//    crosshair, legend and rule labels.
//
// Both are affine (`to = from × scale + offset`), so every value converts back exactly: undo the
// display conversion, then the series steps in reverse order (`fromDisplayValue`). The design is
// in `docs/agent-contract.md` § 7.

import type { Circular, Refusal, SeriesConversion } from '../agent/component.js'

/** Who chose a display conversion: the person, the app's default or configuration. */
export type DisplayOrigin = 'user' | 'app' | 'configured'

/**
 * The display conversion of a scale: `display = value × scale + offset`, shown with `digits`
 * decimals in `unit`. Linear only: a zero or non-finite `scale` or a non-finite `offset` throws,
 * and on log and radial scales only a positive factor is allowed (an `offset` or a negative
 * factor throws).
 */
export interface DisplayConversionOptions {
  /** Display unit, e.g. `ft`, `°C`, `km/h`. */
  unit: string
  scale: number
  /** Default 0. Ignored for `difference` values. */
  offset?: number
  /** Decimal places of read-outs (tooltip, crosshair, legend and rule labels). */
  digits: number
  /** Default `app`. */
  origin?: DisplayOrigin
}

/** A display conversion with its defaults filled in and `difference` applied. */
export interface ResolvedDisplayConversion {
  readonly unit: string
  readonly scale: number
  readonly offset: number
  readonly digits: number
  readonly origin: DisplayOrigin
}

/**
 * The `unit` option of a scale (#292). It is a rendering option, not `semantics`: the display
 * conversion changes ticks, nice domains and read-outs, and the declared state decides which
 * marks may be drawn on the scale. `update({unit: {display}})` changes the conversion without
 * touching any store and keeps an explicit or zoomed domain.
 */
export interface ScaleUnitOptions {
  /** Unit of the scale's state: what every mark on it ends in after its `seriesConversions`. */
  source: string | null
  quantity?: string
  /** Datum of the scale's state, e.g. `NAP`. */
  datum?: string
  /** Differences convert by the factor only and show at least one decimal. */
  difference?: boolean
  /** Direction scales: `{period: 360}`. Carried and reported; wrap drawing comes later. */
  circular?: Circular
  display?: DisplayConversionOptions
}

/** One per-series conversion step (#292), as given in `MarkUnitOptions.seriesConversions`. */
export type SeriesConversionOptions = SeriesConversion

/**
 * The `unit` option of a mark (#292). A rendering option: the steps move where the mark is drawn
 * and its end state decides whether it may be drawn on its scale. The stored values are never
 * converted.
 */
export interface MarkUnitOptions {
  /** Unit of the stored values. */
  source: string | null
  quantity?: string
  difference?: boolean
  /** Datum of the stored values. */
  datum?: string
  /** Applied in order before the scale's display conversion, presentation only. */
  seriesConversions?: readonly SeriesConversionOptions[]
  circular?: Circular
}

/** An affine map `value × scale + offset`. */
export interface Affine {
  readonly scale: number
  readonly offset: number
}

/** What a value read from a mark's store goes through on its way to the person (#292). */
export interface ValueConversion {
  /** The mark's steps, in order. */
  readonly seriesConversions?: readonly SeriesConversionOptions[]
  /** The scale's display conversion. */
  readonly display?: DisplayConversionOptions
  /** Factor only, for the steps and the display conversion. */
  readonly difference?: boolean
}

/** Why a mark is not drawn on its scale; the `code` is always set. */
export type UnitRefusalCode =
  | 'unitMismatch'
  | 'datumMismatch'
  | 'conversionMismatch'
  | 'chart.circularMismatch'

export interface UnitRefusal extends Refusal<UnitRefusalCode> {
  readonly code: UnitRefusalCode
  readonly expected: string
  readonly actual: string
}

const origins: ReadonlySet<string> = new Set<DisplayOrigin>(['user', 'app', 'configured'])
const displayKeys = ['unit', 'scale', 'offset', 'digits', 'origin']
const scaleUnitKeys = ['source', 'quantity', 'datum', 'difference', 'circular', 'display']
const markUnitKeys = ['source', 'quantity', 'difference', 'datum', 'seriesConversions', 'circular']
const stepKeys = ['kind', 'scale', 'offset', 'from', 'to', 'locationDependent']
const circularKeys = ['period', 'convention']

/** Scale kinds that may carry a display conversion. */
const convertible = new Set(['linear', 'log', 'radial'])
/** Scale kinds that may declare a `unit` at all (not time and band scales). */
const unitScales = new Set(['linear', 'log', 'radial', 'degrees', 'angular'])

function record(value: unknown, path: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`${path} must be an object.`)
  }
  return value as Record<string, unknown>
}

function keys(value: Record<string, unknown>, allowed: readonly string[], path: string) {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw new Error(`Unknown option "${path}.${key}".`)
  }
}

function optionalText(value: unknown, path: string) {
  if (value !== undefined && (typeof value !== 'string' || !value)) {
    throw new TypeError(`${path} must be a non-empty string.`)
  }
}

function sourceUnit(value: unknown, path: string) {
  if (value !== null && (typeof value !== 'string' || !value)) {
    throw new TypeError(`${path} must be a non-empty string or null.`)
  }
}

function optionalBoolean(value: unknown, path: string) {
  if (value !== undefined && typeof value !== 'boolean') {
    throw new TypeError(`${path} must be boolean.`)
  }
}

function invertibleScale(value: unknown, path: string) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value === 0) {
    throw new RangeError(`${path} must be a finite, nonzero number.`)
  }
}

function finiteOffset(value: unknown, path: string) {
  if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value))) {
    throw new RangeError(`${path} must be a finite number.`)
  }
}

function validateCircular(value: unknown, path: string) {
  if (value === undefined) return
  const circular = record(value, path)
  keys(circular, circularKeys, path)
  const { period, convention } = circular
  if (typeof period !== 'number' || !Number.isFinite(period) || period <= 0) {
    throw new RangeError(`${path}.period must be a positive finite number.`)
  }
  if (convention !== undefined && convention !== 'from' && convention !== 'to') {
    throw new Error(`${path}.convention must be from or to.`)
  }
}

/**
 * Validates a display conversion. Only linear (affine) conversions exist; on a log scale only a
 * factor is allowed, because an offset would move values across zero.
 */
export function validateDisplayConversion(
  value: unknown,
  path: string,
  { log = false }: { readonly log?: boolean } = {},
): asserts value is DisplayConversionOptions {
  const display = record(value, path)
  keys(display, displayKeys, path)
  if (typeof display.unit !== 'string') throw new TypeError(`${path}.unit must be a string.`)
  invertibleScale(display.scale, `${path}.scale`)
  finiteOffset(display.offset, `${path}.offset`)
  const digits = display.digits
  if (typeof digits !== 'number' || !Number.isInteger(digits) || digits < 0 || digits > 15) {
    throw new RangeError(`${path}.digits must be an integer from 0 to 15.`)
  }
  if (display.origin !== undefined && !origins.has(display.origin as string)) {
    throw new Error(`${path}.origin must be user, app or configured.`)
  }
  if (log && (display.offset ?? 0) !== 0) {
    throw new Error(`${path}.offset is not allowed on a log scale: only a factor can convert it.`)
  }
  if (log && (display.scale as number) < 0) {
    throw new Error(`${path}.scale must be positive on a log scale.`)
  }
}

/** Validates the resolved `unit` option of a scale of `kind`. */
export function validateScaleUnit(value: unknown, kind: string, path = 'scale.unit') {
  if (value === undefined) return
  if (!unitScales.has(kind)) throw new Error(`${path} requires a numeric scale, not ${kind}.`)
  const unit = record(value, path)
  keys(unit, scaleUnitKeys, path)
  sourceUnit(unit.source, `${path}.source`)
  optionalText(unit.quantity, `${path}.quantity`)
  optionalText(unit.datum, `${path}.datum`)
  optionalBoolean(unit.difference, `${path}.difference`)
  validateCircular(unit.circular, `${path}.circular`)
  if (unit.display === undefined) return
  if (!convertible.has(kind)) {
    throw new Error(`${path}.display requires a linear, log or radial scale.`)
  }
  validateDisplayConversion(unit.display, `${path}.display`, { log: kind === 'log' })
  if (kind === 'radial' && (unit.display.offset ?? 0) !== 0) {
    throw new Error(`${path}.display.offset is not allowed on a radial scale.`)
  }
  if (kind === 'radial' && unit.display.scale < 0) {
    throw new Error(`${path}.display.scale must be positive on a radial scale.`)
  }
}

function validateStep(value: unknown, path: string): SeriesConversionOptions {
  const step = record(value, path)
  keys(step, stepKeys, path)
  if (typeof step.kind !== 'string' || !step.kind) {
    throw new TypeError(`${path}.kind must be a non-empty string.`)
  }
  invertibleScale(step.scale, `${path}.scale`)
  if (step.offset === undefined) throw new RangeError(`${path}.offset must be a finite number.`)
  finiteOffset(step.offset, `${path}.offset`)
  for (const key of ['from', 'to'] as const) {
    if (typeof step[key] !== 'string' || !step[key]) {
      throw new TypeError(`${path}.${key} must be a non-empty string.`)
    }
  }
  optionalBoolean(step.locationDependent, `${path}.locationDependent`)
  return Object.freeze({ ...step }) as unknown as SeriesConversionOptions
}

/** A unit and datum as people read it, e.g. `m NAP`; `(none)` for a dimensionless value. */
export function describeState(
  unit: string | null | undefined,
  datum?: string,
  difference?: boolean,
): string {
  return [unit ?? '(none)', datum, difference ? '(difference)' : undefined]
    .filter(Boolean)
    .join(' ')
}

/** The unit and datum a mark ends in after its steps, and whether a unit step got it there. */
export function markEndState(unit: Readonly<MarkUnitOptions>) {
  let current: string | null = unit.source
  let datum = unit.datum
  let converted = false
  for (const step of unit.seriesConversions ?? []) {
    if (step.kind === 'datum') datum = step.to
    else {
      current = step.to
      converted = true
    }
  }
  return { unit: current, datum, converted }
}

/**
 * Validates a mark's `unit` option and returns a frozen copy, or `undefined` when absent. Steps
 * must chain: a `datum` step starts from the current datum, any other kind from the current unit.
 * A broken chain is a malformed option and throws; a chain that ends in another state than the
 * scale's is refused later, when the mark is placed on a plot.
 */
export function normalizeMarkUnit(
  value: unknown,
  path: string,
): Readonly<MarkUnitOptions> | undefined {
  if (value === undefined) return undefined
  const unit = record(value, path)
  keys(unit, markUnitKeys, path)
  sourceUnit(unit.source, `${path}.source`)
  optionalText(unit.quantity, `${path}.quantity`)
  optionalText(unit.datum, `${path}.datum`)
  optionalBoolean(unit.difference, `${path}.difference`)
  validateCircular(unit.circular, `${path}.circular`)
  let steps: readonly SeriesConversionOptions[] | undefined
  if (unit.seriesConversions !== undefined) {
    if (!Array.isArray(unit.seriesConversions)) {
      throw new TypeError(`${path}.seriesConversions must be an array.`)
    }
    steps = Object.freeze(
      unit.seriesConversions.map((step, index) =>
        validateStep(step, `${path}.seriesConversions[${index}]`),
      ),
    )
    let current = unit.source as string | null
    let datum = unit.datum as string | undefined
    steps.forEach((step, index) => {
      const at = `${path}.seriesConversions[${index}].from`
      if (step.kind === 'datum') {
        if (datum !== undefined && step.from !== datum) {
          throw new Error(`${at} must be the datum before the step ("${datum}").`)
        }
        datum = step.to
      } else {
        if (current !== null && step.from !== current) {
          throw new Error(`${at} must be the unit before the step ("${current}").`)
        }
        current = step.to
      }
    })
  }
  const copy: Record<string, unknown> = { ...unit }
  if (steps) copy.seriesConversions = steps
  if (unit.circular) copy.circular = Object.freeze({ ...unit.circular })
  return Object.freeze(copy) as Readonly<MarkUnitOptions>
}

/**
 * A plain mark on an undeclared scale is drawn as before, but a mark that asks for a datum or a
 * conversion is refused: the conversion can't be checked, and must not silently not happen.
 */
function undeclaredScaleRefusal(
  mark: Readonly<MarkUnitOptions>,
  actual: string,
): UnitRefusal | undefined {
  if (mark.datum === undefined && !mark.seriesConversions?.length) return undefined
  return Object.freeze({
    code: 'conversionMismatch' as const,
    reason:
      'The series declares a datum or conversion steps, but its scale declares no unit, so the conversion cannot be checked.',
    expected: '(no unit declared)',
    actual,
  })
}

/**
 * Compares a mark's end state with the scale its value is plotted on (decided with Tempo,
 * #292). A mark without `unit` is not compared. On a scale without `unit`, a plain mark is drawn
 * as before, but one that declares a datum or steps is refused (`conversionMismatch`). Checks, in
 * order: circular, unit (or conversion steps), datum, difference, then on a log scale the steps.
 */
export function unitRefusal(
  mark: Readonly<MarkUnitOptions> | undefined,
  scale: Readonly<ScaleUnitOptions> | undefined,
  kind?: string,
): UnitRefusal | undefined {
  if (!mark) return undefined
  const end = markEndState(mark)
  const actual = describeState(end.unit, end.datum, mark.difference)
  if (!scale) return undeclaredScaleRefusal(mark, actual)
  const expected = describeState(scale.source, scale.datum, scale.difference)
  const refuse = (code: UnitRefusalCode, reason: string): UnitRefusal =>
    Object.freeze({ code, reason, expected, actual })
  const markPeriod = mark.circular?.period
  const scalePeriod = scale.circular?.period
  if (markPeriod !== scalePeriod) {
    const describe = (period: number | undefined) =>
      period === undefined ? 'not circular' : `circular with period ${period}`
    return refuse(
      'chart.circularMismatch',
      `The series is ${describe(markPeriod)}, but its scale is ${describe(scalePeriod)}.`,
    )
  }
  if (end.unit !== scale.source) {
    return end.converted
      ? refuse(
          'conversionMismatch',
          `The series' conversion steps end in ${describeState(end.unit)}, but its scale is in ${describeState(scale.source)}.`,
        )
      : refuse(
          'unitMismatch',
          `The series is in ${describeState(end.unit)}, but its scale is in ${describeState(scale.source)}.`,
        )
  }
  if (end.datum !== scale.datum) {
    return refuse(
      'datumMismatch',
      `The series ends in datum ${end.datum ?? '(none)'}, but its scale is in datum ${scale.datum ?? '(none)'}; it is never drawn in another datum.`,
    )
  }
  if (Boolean(mark.difference) !== Boolean(scale.difference)) {
    return refuse(
      'conversionMismatch',
      mark.difference
        ? 'The series holds differences, which convert by the factor only, but its scale holds absolute values.'
        : 'The series holds absolute values, but its scale holds differences, which convert by the factor only.',
    )
  }
  if (kind === 'log') {
    // On a log scale only a positive factor converts every positive value to a positive one.
    const step = composeSteps(mark.seriesConversions, mark.difference)
    if (step.offset !== 0 || step.scale < 0) {
      return refuse(
        'conversionMismatch',
        'On a log scale the series steps may only multiply by a positive factor; an offset or a negative factor could move values to zero or below.',
      )
    }
  }
  return undefined
}

/** The display conversion of a scale's `unit`, with defaults filled in, or `undefined`. */
export function resolveDisplay(
  unit: Readonly<ScaleUnitOptions> | undefined,
): ResolvedDisplayConversion | undefined {
  const display = unit?.display
  if (!display) return undefined
  const difference = Boolean(unit.difference)
  return {
    unit: display.unit,
    scale: display.scale,
    offset: difference ? 0 : (display.offset ?? 0),
    digits: difference ? Math.max(1, display.digits) : display.digits,
    origin: display.origin ?? 'app',
  }
}

/** `value × scale + offset` of a resolved display conversion. */
export function toDisplay(value: number, display: Affine): number {
  return value * display.scale + display.offset
}

/** The inverse of `toDisplay`. */
export function fromDisplay(value: number, display: Affine): number {
  return (value - display.offset) / display.scale
}

/** The steps composed into one affine map; offsets dropped for differences. */
export function composeSteps(
  steps: readonly SeriesConversionOptions[] | undefined,
  difference = false,
): Affine {
  let scale = 1
  let offset = 0
  for (const step of steps ?? []) {
    scale *= step.scale
    offset = offset * step.scale + (difference ? 0 : step.offset)
  }
  return { scale, offset }
}

/** Applies the steps in order: from a stored value to the scale's state. */
export function applySeriesConversions(
  value: number,
  steps: readonly SeriesConversionOptions[] | undefined,
  difference = false,
): number {
  let result = value
  for (const step of steps ?? []) result = result * step.scale + (difference ? 0 : step.offset)
  return result
}

/** Undoes the steps in reverse order: from the scale's state to the stored value. */
export function reverseSeriesConversions(
  value: number,
  steps: readonly SeriesConversionOptions[] | undefined,
  difference = false,
): number {
  let result = value
  const list = steps ?? []
  for (let index = list.length - 1; index >= 0; index -= 1) {
    const step = list[index]
    result = (result - (difference ? 0 : step.offset)) / step.scale
  }
  return result
}

function displayAffine(conversion: ValueConversion): Affine | undefined {
  const display = conversion.display
  if (!display) return undefined
  return { scale: display.scale, offset: conversion.difference ? 0 : (display.offset ?? 0) }
}

/**
 * A stored value as people read it: the series steps in order, then the display conversion.
 * Presentation only; the stored value is not changed.
 */
export function toDisplayValue(value: number, conversion: ValueConversion): number {
  const state = applySeriesConversions(value, conversion.seriesConversions, conversion.difference)
  const display = displayAffine(conversion)
  return display ? toDisplay(state, display) : state
}

/**
 * The reverse path (#292): a value as people read it back to the stored (source) value. Undoes
 * the display conversion first, then the series steps in reverse order, so
 * `fromDisplayValue(toDisplayValue(v, c), c) === v` up to rounding.
 */
export function fromDisplayValue(value: number, conversion: ValueConversion): number {
  const display = displayAffine(conversion)
  const state = display ? fromDisplay(value, display) : value
  return reverseSeriesConversions(state, conversion.seriesConversions, conversion.difference)
}

/** A display number with exactly `digits` decimals and no `-0`. */
export function formatDisplayNumber(value: number, digits: number): string {
  const text = value.toFixed(digits)
  return /^-0(?:\.0*)?$/.test(text) ? text.slice(1) : text
}

/** A display value with its unit, e.g. `8.86 ft`. */
export function formatDisplayValue(value: number, display: ResolvedDisplayConversion): string {
  const number = formatDisplayNumber(value, display.digits)
  return display.unit ? `${number} ${display.unit}` : number
}

/**
 * The circular mean of directions (#292), e.g. 350° and 10° average to 0°, not 180°. Non-finite
 * values are skipped. `NaN` when there is no value or the directions cancel out.
 */
export function circularMean(values: Iterable<number>, period: number): number {
  let sin = 0
  let cos = 0
  let count = 0
  for (const value of values) {
    if (!Number.isFinite(value)) continue
    const angle = (value / period) * 2 * Math.PI
    sin += Math.sin(angle)
    cos += Math.cos(angle)
    count += 1
  }
  if (!count || Math.hypot(sin, cos) < 1e-12 * count) return Number.NaN
  const mean = (Math.atan2(sin, cos) / (2 * Math.PI)) * period
  const wrapped = ((mean % period) + period) % period
  // Rounding can put a mean just below 0 at `period`.
  return Math.abs(wrapped - period) < 1e-9 * period ? 0 : wrapped
}

/**
 * Fills a label template: `{label}`, `{value}`, `{unit}`, `{datum}`. Unknown placeholders stay as
 * written.
 */
export function fillTemplate(
  template: string,
  fields: Readonly<Record<'label' | 'value' | 'unit' | 'datum', string>>,
): string {
  return template.replace(
    /\{(label|value|unit|datum)\}/g,
    (_, key: keyof typeof fields) => fields[key],
  )
}
