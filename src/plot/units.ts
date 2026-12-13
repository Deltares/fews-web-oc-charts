// Marks and the unit model (#292). A mark's `unit` is a rendering option, not `semantics`: its
// `seriesConversions` move where it is drawn, and its end state decides whether it may be drawn
// on its scale at all. It is kept in a side table (like `semantics`, but reactive), so every mark
// kind accepts it without its renderer knowing: the plot hands each mark scale bindings that
// apply its steps, and leaves a refused mark out of the drawing.

import type { Signal } from '../core/reactive.js'
import { reactive } from '../core/runtime.js'
import type { ScaleBinding, ScaleHandle, ScaleValue } from '../scales/scale.js'
import {
  applySeriesConversions,
  composeSteps,
  formatDisplayNumber,
  markEndState,
  normalizeMarkUnit,
  resolveDisplay,
  toDisplay,
  unitRefusal,
  type MarkUnitOptions,
  type UnitRefusal,
} from '../scales/units.js'

/** Mixed into mark option types that accept `unit` (#292). */
export interface MarkUnitInput {
  /**
   * Unit, datum and per-series conversion steps of the stored values. Rendering option: the
   * steps apply to the mark's scales that declare a `unit`, and a mark whose end state differs
   * from such a scale is not drawn (it is refused, not thrown). `update()` replaces it as a
   * whole.
   */
  unit?: MarkUnitOptions
}

/** A mark left out of the drawing (#292), as #293's `snapshot()` reports it. */
export interface RefusedMarkRecord extends UnitRefusal {
  readonly markId: string
}

const units = new WeakMap<object, Signal<Readonly<MarkUnitOptions> | undefined>>()

/** Stores a mark's normalized unit; `undefined` clears it. Redraws plots that show the mark. */
export function setMarkUnit(mark: object, unit: Readonly<MarkUnitOptions> | undefined) {
  const current = units.get(mark)
  if (current) current.set(unit)
  else units.set(mark, reactive.signal(unit))
}

/** Validates and stores the `unit` option of a mark at creation. */
export function registerMarkUnit(mark: object, value: unknown, path: string) {
  setMarkUnit(mark, normalizeMarkUnit(value, `${path}.unit`))
}

/** The mark's unit (reactive), or `undefined` when the app declared none. */
export function markUnitOf(mark: object): Readonly<MarkUnitOptions> | undefined {
  return units.get(mark)?.get()
}

/**
 * Splits `unit` off an option patch of an updatable mark and validates it; `present` tells
 * whether the patch named the key (an explicit `undefined` clears it).
 */
export function splitMarkUnit<T extends object>(
  patch: T & { readonly unit?: unknown },
  path: string,
): {
  readonly options: Omit<T, 'unit'>
  readonly present: boolean
  readonly unit: Readonly<MarkUnitOptions> | undefined
} {
  if (!patch || typeof patch !== 'object' || !Object.hasOwn(patch, 'unit')) {
    return { options: patch, present: false, unit: undefined }
  }
  const { unit, ...options } = patch
  return { options, present: true, unit: normalizeMarkUnit(unit, `${path}.unit`) }
}

/** The scale names a mark uses: `x`/`y`, or a rule's `scale`. */
export function markScaleNames(mark: object): string[] {
  const names: string[] = []
  for (const key of ['x', 'y', 'scale'] as const) {
    const value = (mark as Record<string, unknown>)[key]
    if (typeof value === 'string' && value && !names.includes(value)) names.push(value)
  }
  return names
}

type ScaleSource = ScaleHandle | ScaleBinding | undefined

function handleOf(source: ScaleSource): ScaleHandle | undefined {
  if (!source) return undefined
  return 'project' in source ? source.scale : source
}

function scaleUnit(source: ScaleSource) {
  return handleOf(source)?.options.get().resolved.unit
}

/**
 * Why the mark may not be drawn on its scales, or `undefined`. Only scales and marks that both
 * declare a `unit` are compared.
 */
export function markRefusal(
  mark: object,
  scales: Readonly<Record<string, ScaleSource>>,
): UnitRefusal | undefined {
  const unit = markUnitOf(mark)
  if (!unit) return undefined
  for (const name of markScaleNames(mark)) {
    const refusal = unitRefusal(unit, scaleUnit(scales[name]))
    if (refusal) return refusal
  }
  return undefined
}

const wrapped = new WeakMap<ScaleBinding, Map<string, ScaleBinding>>()

/** A binding that projects stored values through `value × scale + offset` first. */
function convertedBinding(base: ScaleBinding, step: { scale: number; offset: number }) {
  const key = `${step.scale}:${step.offset}`
  let cache = wrapped.get(base)
  if (!cache) {
    cache = new Map()
    wrapped.set(base, cache)
  }
  const cached = cache.get(key)
  if (cached) return cached
  const binding: ScaleBinding = {
    scale: base.scale,
    range: base.range,
    project: (value: ScaleValue) =>
      base.project(typeof value === 'number' ? value * step.scale + step.offset : value),
    invert: (pixel: number) => (base.invert(pixel) - step.offset) / step.scale,
    ticks: (count?: number, timeZone?: string) => base.ticks(count, timeZone),
    get bandwidth() {
      return base.bandwidth
    },
  }
  cache.set(key, binding)
  return binding
}

/**
 * The scale bindings a mark is drawn and hit-tested with: the plot's own when the mark has no
 * conversion steps, bindings that apply its steps on the scales that declare a `unit`, or
 * `undefined` when the mark is refused from its scale.
 */
export function markScaleBindings(
  mark: object,
  scales: Readonly<Record<string, ScaleBinding>>,
): Readonly<Record<string, ScaleBinding>> | undefined {
  const unit = markUnitOf(mark)
  if (!unit) return scales
  if (markRefusal(mark, scales)) return undefined
  const step = composeSteps(unit.seriesConversions, unit.difference)
  if (step.scale === 1 && step.offset === 0) return scales
  let result: Record<string, ScaleBinding> | undefined
  for (const name of markScaleNames(mark)) {
    const base = scales[name]
    if (!base || !scaleUnit(base)) continue
    result ??= { ...scales }
    result[name] = convertedBinding(base, step)
  }
  return result ?? scales
}

/**
 * The affine map from the mark's stored values to the state of `scale`, or `undefined` when it is
 * the identity (no steps, or a scale that declares no `unit`).
 */
export function markStateStep(
  mark: object,
  scale: ScaleSource,
): { readonly scale: number; readonly offset: number } | undefined {
  const unit = markUnitOf(mark)
  if (!unit?.seriesConversions?.length || !scaleUnit(scale)) return undefined
  const step = composeSteps(unit.seriesConversions, unit.difference)
  return step.scale === 1 && step.offset === 0 ? undefined : step
}

/**
 * A value of the mark, read from its store, in the state of its scale `name`: after its steps
 * when the scale declares a `unit`, else unchanged. Strings pass through.
 */
export function markValueInScale<T extends ScaleValue>(
  mark: object,
  scale: ScaleSource,
  value: T,
): T {
  if (typeof value !== 'number' || !scaleUnit(scale)) return value
  const unit = markUnitOf(mark)
  if (!unit?.seriesConversions?.length) return value
  return applySeriesConversions(value, unit.seriesConversions, unit.difference) as T
}

/** A value in a scale's state as people read it: the number and its unit, apart. */
export interface ReadValue {
  readonly text: string
  readonly unit: string
}

/**
 * Formats a value in a scale's state the way every read-out shows it (#292): tooltip,
 * crosshair, legend and rule labels. Time scales show a date; with a display conversion the
 * value is converted, shown with its `digits` and its unit; otherwise as before (`digits`
 * decimals with trailing zeros dropped, or the plain number).
 */
export function readScaleValue(
  value: ScaleValue,
  scale: ScaleHandle | undefined,
  digits?: number,
): ReadValue {
  if (scale?.kind === 'time' && typeof value === 'number') {
    const options = scale.options.get().resolved
    return {
      text: new Intl.DateTimeFormat(options.locale, {
        timeZone: options.timeZone,
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(new Date(value)),
      unit: '',
    }
  }
  const display = resolveDisplay(scale?.options.get().resolved.unit)
  if (display && typeof value === 'number') {
    return {
      text: formatDisplayNumber(toDisplay(value, display), display.digits),
      unit: display.unit,
    }
  }
  if (typeof value === 'number' && digits !== undefined) {
    return { text: String(Number(value.toFixed(digits))), unit: '' }
  }
  return { text: String(value), unit: '' }
}

/** `readScaleValue` as one string, e.g. `8.86 ft`. */
export function readScaleText(value: ScaleValue, scale: ScaleHandle | undefined, digits?: number) {
  const read = readScaleValue(value, scale, digits)
  return read.unit ? `${read.text} ${read.unit}` : read.text
}

/** The unit an axis caption shows when the app gave none: the display unit and the datum. */
export function scaleUnitCaption(scale: ScaleHandle | undefined): string {
  const unit = scale?.options.get().resolved.unit
  if (!unit) return ''
  return [resolveDisplay(unit)?.unit ?? unit.source, unit.datum].filter(Boolean).join(' ')
}

/**
 * The fields of a rule's text template (#292, #293): `{value}` in the scale's display unit with
 * its digits, `{unit}`, `{datum}` and `{label}`. The rule's value is in its source unit and
 * datum; its steps take it to the scale's state first.
 */
export function ruleTemplateFields(
  rule: { readonly value: number },
  scale: ScaleHandle | undefined,
  label: string,
): Record<'label' | 'value' | 'unit' | 'datum', string> {
  const state = markValueInScale(rule, scale, rule.value)
  const read = readScaleValue(scale?.kind === 'time' ? state : Number(state.toPrecision(12)), scale)
  const markUnit = markUnitOf(rule)
  const scaleUnitOptions = scale?.options.get().resolved.unit
  const datum = scaleUnitOptions?.datum ?? (markUnit ? markEndState(markUnit).datum : undefined)
  return {
    label,
    value: read.text,
    unit: read.unit || (scaleUnitOptions?.source ?? markUnit?.source ?? ''),
    datum: datum ?? '',
  }
}

const plotRefusals = new WeakMap<object, () => readonly RefusedMarkRecord[]>()

/** Registers how a plot lists its refused marks; called by `createPlot`. */
export function registerPlotRefusals(plot: object, list: () => readonly RefusedMarkRecord[]) {
  plotRefusals.set(plot, list)
}

/**
 * The marks of a plot that are left out of the drawing, with why (#292): `{markId, code, reason,
 * expected, actual}`. Internal: #293's `snapshot()` reports it as `refused` and `drawn: false`.
 */
export function refusedMarks(plot: object): readonly RefusedMarkRecord[] {
  const list = plotRefusals.get(plot)
  if (!list) throw new Error('Expected a plot.')
  return list()
}
