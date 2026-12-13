// Marks and the unit model (#292). A mark's `unit` is a rendering option, not `semantics`: its
// `seriesConversions` move where it is drawn, and its end state decides whether it may be drawn
// on its scale at all. It is kept in a side table (like `semantics`, but reactive), so every mark
// kind accepts it without its renderer knowing: the plot hands each mark scale bindings that
// apply its steps, and leaves a refused mark out of the drawing.

import type { OptionPatch } from '../core/options.js'
import type { Signal } from '../core/reactive.js'
import { reactive } from '../core/runtime.js'
import type { ScaleBinding, ScaleHandle, ScaleValue } from '../scales/scale.js'
import { findMarkDefinition } from './marks/marks.js'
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
import type { MarkSemanticsInput } from './semantics.js'

/**
 * A mark's `unit` per positional role, for marks whose values sit on more than one scale with a
 * unit: a vertical profile (°C on x, m on y) or a scatter plot.
 */
export interface MarkUnitsByScale {
  x?: MarkUnitOptions
  y?: MarkUnitOptions
}

/** What a mark's `unit` option accepts. */
export type MarkUnitSpec = MarkUnitOptions | MarkUnitsByScale

/** Mixed into mark option types that accept `unit` (#292). */
export interface MarkUnitInput {
  /**
   * Unit, datum and per-series conversion steps of the stored values. Rendering option: it is
   * compared with, and its steps apply to, the scale the mark's value is plotted on (y for line,
   * series, band, area, ensemble and text; the value axis of a bar; the bin axis of a
   * histogram; a rule's scale). Direction, arrow and heatmap values are not positional and are only carried. Use
   * `{x, y}` for marks with a unit on both scales (profiles, scatter plots). A mismatched mark is
   * not drawn (it is refused, not thrown). `update()` replaces it as a whole.
   */
  unit?: MarkUnitSpec
}

/** What a mark's `update()` takes: its options plus `semantics` (#291) and `unit` (#292). */
export type MarkPatch<T> = OptionPatch<T> & MarkSemanticsInput & MarkUnitInput

/** A mark left out of the drawing (#292), as #293's `snapshot()` reports it. */
export interface RefusedMarkRecord extends UnitRefusal {
  readonly markId: string
}

/** A validated mark unit, as `splitMarkUnit` returns it. */
export type MarkUnitToken =
  | { readonly kind: 'value'; readonly unit: Readonly<MarkUnitOptions> }
  | {
      readonly kind: 'byScale'
      readonly x?: Readonly<MarkUnitOptions>
      readonly y?: Readonly<MarkUnitOptions>
    }

const units = new WeakMap<object, Signal<MarkUnitToken | undefined>>()

function normalizeSpec(value: unknown, path: string): MarkUnitToken | undefined {
  if (value === undefined) return undefined
  if (
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    !Object.hasOwn(value, 'source') &&
    (Object.hasOwn(value, 'x') || Object.hasOwn(value, 'y'))
  ) {
    const byScale = value as Record<string, unknown>
    for (const key of Object.keys(byScale)) {
      if (key !== 'x' && key !== 'y') throw new Error(`Unknown option "${path}.${key}".`)
    }
    return Object.freeze({
      kind: 'byScale' as const,
      x: normalizeMarkUnit(byScale.x, `${path}.x`),
      y: normalizeMarkUnit(byScale.y, `${path}.y`),
    })
  }
  const unit = normalizeMarkUnit(value, path)
  return unit && Object.freeze({ kind: 'value' as const, unit })
}

/** Stores a mark's normalized unit; `undefined` clears it. Redraws plots that show the mark. */
function setSpec(mark: object, spec: MarkUnitToken | undefined) {
  const current = units.get(mark)
  if (current) current.set(spec)
  else units.set(mark, reactive.signal(spec))
}

/** Validates and stores the `unit` option of a mark at creation. */
export function registerMarkUnit(mark: object, value: unknown, path: string) {
  setSpec(mark, normalizeSpec(value, `${path}.unit`))
}

/** Stores a validated unit from `splitMarkUnit`. */
export function setMarkUnit(mark: object, unit: MarkUnitToken | undefined) {
  setSpec(mark, unit)
}

/** Whether the mark declares a `unit` (reactive). For change tracking. */
export function trackMarkUnit(mark: object): unknown {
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
  readonly unit: MarkUnitToken | undefined
} {
  if (!patch || typeof patch !== 'object' || !Object.hasOwn(patch, 'unit')) {
    return { options: patch, present: false, unit: undefined }
  }
  const { unit, ...options } = patch
  return { options, present: true, unit: normalizeSpec(unit, `${path}.unit`) }
}

function stringField(mark: object, key: string): string | undefined {
  const value = (mark as Record<string, unknown>)[key]
  return typeof value === 'string' && value ? value : undefined
}

/**
 * The role whose scale a mark's value is plotted on (decided with Tempo, #292): a rule's scale,
 * the value axis of a bar, the bin axis of a histogram (its stored values are the binned values;
 * counts have no unit), y for other positional marks, and none for marks whose value is not
 * positional (direction, arrows, heatmap, progress).
 */
function valueScaleName(mark: object): string | undefined {
  const definition = findMarkDefinition(mark)
  switch (definition?.name) {
    case 'rule':
      return stringField(mark, 'scale')
    case 'histogram': {
      // The configured `scales.x` is the bin axis in either orientation (the mark's `x` getter is
      // the physical x scale, which is the count axis when horizontal).
      const options = (mark as { options?: { get(): { resolved: { scales?: { x?: string } } } } })
        .options
      const bins = options?.get().resolved.scales?.x
      return typeof bins === 'string' && bins ? bins : undefined
    }
    case 'bar': {
      const options = (mark as { options?: { get(): { resolved: { orientation?: string } } } })
        .options
      const horizontal = options?.get().resolved.orientation === 'horizontal'
      return stringField(mark, horizontal ? 'x' : 'y')
    }
    case 'direction':
    case 'arrows':
    case 'heatmap':
    case 'progress':
      return undefined
    default:
      return stringField(mark, 'y')
  }
}

/** The scales a mark's unit is compared with, each with the unit that applies to it. */
export function markUnitTargets(
  mark: object,
): readonly { readonly scale: string; readonly unit: Readonly<MarkUnitOptions> }[] {
  const spec = units.get(mark)?.get()
  if (!spec) return []
  if (spec.kind === 'value') {
    const scale = valueScaleName(mark)
    return scale ? [{ scale, unit: spec.unit }] : []
  }
  const targets: { scale: string; unit: Readonly<MarkUnitOptions> }[] = []
  for (const role of ['x', 'y'] as const) {
    const unit = spec[role]
    const scale = stringField(mark, role)
    if (unit && scale) targets.push({ scale, unit })
  }
  return targets
}

/**
 * The mark's unit as declared for its value (reactive), or for `scale` when given. A
 * non-positional mark (direction, heatmap) reports its single unit, e.g. its `circular`.
 */
export function markUnitOf(mark: object, scale?: string): Readonly<MarkUnitOptions> | undefined {
  const spec = units.get(mark)?.get()
  if (!spec) return undefined
  if (scale === undefined) return spec.kind === 'value' ? spec.unit : undefined
  return markUnitTargets(mark).find((target) => target.scale === scale)?.unit
}

type ScaleSource = ScaleHandle | ScaleBinding | undefined

function handleOf(source: ScaleSource): ScaleHandle | undefined {
  if (!source) return undefined
  return 'project' in source ? source.scale : source
}

/**
 * Why the mark may not be drawn, or `undefined`. Its unit is compared only with the scale its
 * value is plotted on (or each scale of a `{x, y}` unit).
 */
export function markRefusal(
  mark: object,
  scales: Readonly<Record<string, ScaleSource>>,
): UnitRefusal | undefined {
  for (const target of markUnitTargets(mark)) {
    const handle = handleOf(scales[target.scale])
    if (!handle) continue
    const refusal = unitRefusal(target.unit, handle.options.get().resolved.unit, handle.kind)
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
  plainBindings.set(binding, base)
  return binding
}

const plainBindings = new WeakMap<ScaleBinding, ScaleBinding>()

/**
 * The plot's own binding behind one that applies a mark's steps, or the binding itself. For
 * coordinate systems that combine coordinates before projecting (skew-T adds a pressure-dependent
 * offset to the temperature): convert the values with `markValueInScale` first, then project
 * with these.
 */
export function plainBinding(binding: ScaleBinding): ScaleBinding {
  return plainBindings.get(binding) ?? binding
}

/**
 * The affine map from the mark's stored values to the state of its scale `scale`, or
 * `undefined` when it is the identity (no steps, or not a scale the mark's unit applies to).
 */
export function markStateStep(
  mark: object,
  scale: string,
): { readonly scale: number; readonly offset: number } | undefined {
  const unit = markUnitOf(mark, scale)
  if (!unit?.seriesConversions?.length) return undefined
  const step = composeSteps(unit.seriesConversions, unit.difference)
  return step.scale === 1 && step.offset === 0 ? undefined : step
}

/**
 * The scale bindings a mark is drawn and hit-tested with: the plot's own when the mark has no
 * conversion steps, bindings that apply its steps on its value scale, or `undefined` when the
 * mark is refused.
 */
export function markScaleBindings(
  mark: object,
  scales: Readonly<Record<string, ScaleBinding>>,
): Readonly<Record<string, ScaleBinding>> | undefined {
  if (!units.get(mark)?.get()) return scales
  if (markRefusal(mark, scales)) return undefined
  let result: Record<string, ScaleBinding> | undefined
  for (const target of markUnitTargets(mark)) {
    const base = scales[target.scale]
    const step = markStateStep(mark, target.scale)
    if (!base || !step) continue
    result ??= { ...scales }
    result[target.scale] = convertedBinding(base, step)
  }
  return result ?? scales
}

/**
 * A value of the mark, read from its store, in the state of its scale `scale`: after its steps
 * when its unit applies to that scale, else unchanged. Strings pass through.
 */
export function markValueInScale<T extends ScaleValue>(mark: object, scale: string, value: T): T {
  if (typeof value !== 'number') return value
  const unit = markUnitOf(mark, scale)
  if (!unit?.seriesConversions?.length) return value
  return applySeriesConversions(value, unit.seriesConversions, unit.difference) as T
}

/**
 * A value of the mark, read from its store, as people read it on `scale`: after its steps and
 * the scale's display conversion, not rounded. For `formatValue` hooks.
 */
export function markDisplayValue<T extends ScaleValue>(
  mark: object,
  scale: string,
  handle: ScaleHandle | undefined,
  value: T,
): T {
  const state = markValueInScale(mark, scale, value)
  if (typeof state !== 'number' || handle?.kind === 'time') return state
  const display = resolveDisplay(handle?.options.get().resolved.unit)
  return (display ? toDisplay(state, display) : state) as T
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
  rule: { readonly value: number; readonly scale: string },
  scale: ScaleHandle | undefined,
  label: string,
): Record<'label' | 'value' | 'unit' | 'datum', string> {
  const state = markValueInScale(rule, rule.scale, rule.value)
  const read = readScaleValue(scale?.kind === 'time' ? state : Number(state.toPrecision(12)), scale)
  const markUnit = markUnitOf(rule, rule.scale)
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
