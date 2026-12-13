// Typed vocabulary and opaque application metadata on marks and axes (#291).
//
// Everything under a mark's or axis's `semantics` key is validated, copied, frozen and carried,
// and never read by a renderer. It is kept in a side table rather than on the mark object or in
// its option state, so no renderer can read it and changing it never schedules a frame. #293
// reports it through `describe()`/`snapshot()`; the design is in `docs/agent-contract.md` § 8.

import type {
  DataRole,
  Horizon,
  JsonValue,
  Meta,
  Period,
  Derivation,
  EnsembleGrouping,
} from '../agent/component.js'

/**
 * The first chart data models (#290, Web OC input). Later: `distribution`, `matrix` (heatmap),
 * `pairedValues` (#293).
 */
export type ChartDataModel = 'timeSeries' | 'ensemble' | 'verticalProfile' | 'scatter'

/**
 * The `semantics` key on every mark's options (`line`, `series`, `ensemble`, `bar`, …). Carried
 * for `describe()`/`snapshot()` only: **no renderer reads it** (a test checks this). Units are
 * not here, because they change what is drawn (#292). `update()` on a mark handle replaces the
 * whole `semantics` object; it is not merged.
 */
export interface MarkSemanticOptions {
  /** Overrides the inferred data model, e.g. `timeSeries` for an ensemble of one member. */
  dataModel?: ChartDataModel
  dataRole?: DataRole
  horizon?: Horizon
  /** Forecast T0 of this mark's data, epoch ms (per mark, not per chart). */
  referenceTime?: number
  /** When this mark's data became known, epoch ms (FEWS `creationDate`). */
  knowledgeTime?: number
  /** Hindsight: shows data known after the plot's `asOf` on purpose (Tempo's `later`). */
  afterAsOf?: boolean
  /** Each value holds over a period; for any time-series mark, not only bars (Q9). */
  period?: Period
  /**
   * With `dataRole: 'derived'`: the method that computed it, e.g. a Z–R rain rate from dBZ.
   * Nonlinear transforms are derived series, never conversions (#292).
   */
  derivation?: Derivation
  /** Member *n* of an ensemble, or a statistic (e.g. `p90`) of one, drawn as its own mark. */
  grouping?: EnsembleGrouping
  /** Opaque application metadata, carried unchanged and never interpreted. */
  meta?: Meta
}

/** Recurring or absolute validity of a threshold. Descriptive only: not rendered. */
export type ThresholdValidity =
  | { readonly start: number; readonly end: number }
  | { readonly months: readonly number[] }

/**
 * A `rule()` declared as a threshold (#291 vocabulary; described by #293). The rule's `value`
 * is in the source unit against the source datum, like a series.
 */
export interface ThresholdOptions {
  /** Untrusted user text, like every label. */
  label: string
  /** An official warning level, or a classification of the same severity (tempo #478). */
  kind?: 'warning' | 'class'
  /** Ordinal; higher is more severe. The official meaning stays in the app. */
  severity?: number
  /**
   * How a value meets the threshold; queries honour it (#299, #300). Optional: absent means the
   * app did not declare it, and the descriptor reports it as absent rather than guessing.
   */
  comparison?: '>=' | '<=' | '>' | '<'
  /**
   * Mark ids the threshold applies to. Absent: inferred as the marks on the rule's scale with the
   * same source unit, except `dataRole: 'derived'`, and reported with `appliesToInferred: true`.
   */
  appliesTo?: readonly string[]
  /** `months` are 1–12; the app maps e.g. Tempo's bitmask. */
  validity?: ThresholdValidity
  meta?: Meta
}

/**
 * A `rule()` declared as a reference line that is not a threshold (#293, from #312), such as a
 * datum level, MHW or MSL. The line's own datum and place go in `meta`.
 */
export interface ReferenceOptions {
  /** Untrusted user text, like every label. */
  label: string
  kind: 'datum' | 'level' | (string & {})
  meta?: Meta
}

/** `rule()` semantics: a rule is a threshold, a reference line, or neither, never both. */
export interface RuleSemanticOptions extends MarkSemanticOptions {
  threshold?: ThresholdOptions
  reference?: ReferenceOptions
}

/** The `semantics` key on `axis()` options. */
export interface AxisSemanticOptions {
  /** Opaque application metadata, carried unchanged and never interpreted. */
  meta?: Meta
}

/** Mixed into mark option types that accept `semantics`. */
export interface MarkSemanticsInput {
  semantics?: MarkSemanticOptions
}

export type SemanticsKind = 'mark' | 'rule' | 'axis'

type SemanticsOf<K extends SemanticsKind> = K extends 'axis'
  ? AxisSemanticOptions
  : K extends 'rule'
    ? RuleSemanticOptions
    : MarkSemanticOptions

type AnySemantics = MarkSemanticOptions | RuleSemanticOptions | AxisSemanticOptions

const carried = new WeakMap<object, Readonly<AnySemantics>>()

const dataModels = ['timeSeries', 'ensemble', 'verticalProfile', 'scatter']
const dataRoles = ['observed', 'simulated', 'forecast', 'derived']
const horizons = ['historical', 'forecasting']
const markKeys = [
  'dataModel',
  'dataRole',
  'horizon',
  'referenceTime',
  'knowledgeTime',
  'afterAsOf',
  'period',
  'derivation',
  'grouping',
  'meta',
]
const keysByKind: Record<SemanticsKind, readonly string[]> = {
  mark: markKeys,
  rule: [...markKeys, 'threshold', 'reference'],
  axis: ['meta'],
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function requireObject(value: unknown, path: string): Record<string, unknown> {
  if (!isPlainObject(value)) throw new TypeError(`${path} must be a plain object.`)
  return value
}

function requireKeys(value: Record<string, unknown>, keys: readonly string[], path: string) {
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) throw new Error(`Unknown option "${path}.${key}".`)
  }
}

function requireString(value: unknown, path: string) {
  if (typeof value !== 'string' || !value)
    throw new TypeError(`${path} must be a non-empty string.`)
}

function requireFinite(value: unknown, path: string) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${path} must be a finite number.`)
  }
}

function requireOneOf(value: unknown, allowed: readonly string[], path: string) {
  if (typeof value !== 'string' || !allowed.includes(value)) {
    throw new Error(`${path} must be ${allowed.slice(0, -1).join(', ')} or ${allowed.at(-1)}.`)
  }
}

/** Copies and freezes a JSON value; throws on anything JSON cannot hold. */
function copyJson(value: unknown, path: string, active: Set<object>): JsonValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError(`${path} must be a finite number.`)
    return value
  }
  if (Array.isArray(value)) {
    if (active.has(value)) throw new Error(`${path} must not be circular.`)
    active.add(value)
    const copy = value.map((item, index) => copyJson(item, `${path}[${index}]`, active))
    active.delete(value)
    return Object.freeze(copy)
  }
  if (isPlainObject(value)) {
    if (active.has(value)) throw new Error(`${path} must not be circular.`)
    active.add(value)
    const copy: Record<string, JsonValue> = {}
    for (const [key, item] of Object.entries(value)) {
      if (item === undefined) continue
      // `meta` is fully opaque: any key is kept, including `__proto__`, `constructor` and
      // `prototype`. Defining the property (not assigning it) keeps `__proto__` an own data key
      // instead of changing the copy's prototype.
      Object.defineProperty(copy, key, {
        value: copyJson(item, `${path}.${key}`, active),
        enumerable: true,
        writable: true,
        configurable: true,
      })
    }
    active.delete(value)
    return Object.freeze(copy)
  }
  throw new TypeError(`${path} must contain JSON values only.`)
}

function validatePeriod(value: unknown, path: string) {
  const period = requireObject(value, path)
  requireKeys(period, ['ms', 'stamp', 'method'], path)
  requireFinite(period.ms, `${path}.ms`)
  if ((period.ms as number) <= 0) throw new Error(`${path}.ms must be positive.`)
  requireOneOf(period.stamp, ['start', 'end'], `${path}.stamp`)
  requireOneOf(period.method, ['sum', 'max', 'min', 'mean'], `${path}.method`)
}

function validateEnsembleGrouping(value: unknown, path: string) {
  const grouping = requireObject(value, path)
  requireKeys(grouping, ['ensemble', 'memberIndex', 'statistic'], path)
  requireString(grouping.ensemble, `${path}.ensemble`)
  const hasMember = grouping.memberIndex !== undefined
  const hasStatistic = grouping.statistic !== undefined
  if (hasMember === hasStatistic) {
    throw new Error(`${path} must have either memberIndex or statistic.`)
  }
  if (
    hasMember &&
    (!Number.isSafeInteger(grouping.memberIndex) || (grouping.memberIndex as number) < 0)
  ) {
    throw new Error(`${path}.memberIndex must be a nonnegative integer (the stored member number).`)
  }
  if (hasStatistic) requireString(grouping.statistic, `${path}.statistic`)
}

function validateDerivation(value: unknown, path: string) {
  const derivation = requireObject(value, path)
  requireKeys(derivation, ['method', 'from', 'meta'], path)
  requireString(derivation.method, `${path}.method`)
  if (derivation.from !== undefined) {
    const ids = derivation.from
    if (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string' && id.length > 0)) {
      throw new TypeError(`${path}.from must be an array of entity ids.`)
    }
  }
  if (derivation.meta !== undefined) requireObject(derivation.meta, `${path}.meta`)
}

function validateValidity(value: unknown, path: string) {
  const validity = requireObject(value, path)
  if (Object.hasOwn(validity, 'months')) {
    requireKeys(validity, ['months'], path)
    const months = validity.months
    if (
      !Array.isArray(months) ||
      months.length === 0 ||
      !months.every((month) => Number.isInteger(month) && month >= 1 && month <= 12)
    ) {
      throw new Error(`${path}.months must be a non-empty array of months 1–12.`)
    }
    return
  }
  requireKeys(validity, ['start', 'end'], path)
  requireFinite(validity.start, `${path}.start`)
  requireFinite(validity.end, `${path}.end`)
  if ((validity.start as number) > (validity.end as number)) {
    throw new Error(`${path}.start must not be after ${path}.end.`)
  }
}

function validateThreshold(value: unknown, path: string) {
  const threshold = requireObject(value, path)
  requireKeys(
    threshold,
    ['label', 'kind', 'severity', 'comparison', 'appliesTo', 'validity', 'meta'],
    path,
  )
  requireString(threshold.label, `${path}.label`)
  if (threshold.kind !== undefined)
    requireOneOf(threshold.kind, ['warning', 'class'], `${path}.kind`)
  if (threshold.severity !== undefined) requireFinite(threshold.severity, `${path}.severity`)
  if (threshold.comparison !== undefined) {
    requireOneOf(threshold.comparison, ['>=', '<=', '>', '<'], `${path}.comparison`)
  }
  if (threshold.appliesTo !== undefined) {
    const ids = threshold.appliesTo
    if (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string' && id.length > 0)) {
      throw new TypeError(`${path}.appliesTo must be an array of mark ids.`)
    }
  }
  if (threshold.validity !== undefined) validateValidity(threshold.validity, `${path}.validity`)
}

function validateReference(value: unknown, path: string) {
  const reference = requireObject(value, path)
  requireKeys(reference, ['label', 'kind', 'meta'], path)
  requireString(reference.label, `${path}.label`)
  requireString(reference.kind, `${path}.kind`)
}

function validateMarkFields(semantics: Record<string, unknown>, path: string) {
  if (semantics.dataModel !== undefined) {
    requireOneOf(semantics.dataModel, dataModels, `${path}.dataModel`)
  }
  if (semantics.dataRole !== undefined) {
    requireOneOf(semantics.dataRole, dataRoles, `${path}.dataRole`)
  }
  if (semantics.horizon !== undefined) {
    requireOneOf(semantics.horizon, horizons, `${path}.horizon`)
  }
  for (const key of ['referenceTime', 'knowledgeTime'] as const) {
    if (semantics[key] !== undefined) requireFinite(semantics[key], `${path}.${key}`)
  }
  if (semantics.afterAsOf !== undefined && typeof semantics.afterAsOf !== 'boolean') {
    throw new TypeError(`${path}.afterAsOf must be boolean.`)
  }
  if (semantics.period !== undefined) validatePeriod(semantics.period, `${path}.period`)
  if (semantics.derivation !== undefined) {
    validateDerivation(semantics.derivation, `${path}.derivation`)
  }
  if (semantics.grouping !== undefined) {
    validateEnsembleGrouping(semantics.grouping, `${path}.grouping`)
  }
}

/**
 * Validates a `semantics` option and returns a frozen deep copy, or `undefined` when absent. The
 * copy is JSON only, so it round-trips through `describe()`/`snapshot()` unchanged.
 */
export function normalizeSemantics<K extends SemanticsKind>(
  value: unknown,
  path: string,
  kind: K,
): Readonly<SemanticsOf<K>> | undefined {
  if (value === undefined) return undefined
  const semantics = requireObject(value, `${path}.semantics`)
  const base = `${path}.semantics`
  requireKeys(semantics, keysByKind[kind], base)
  if (kind !== 'axis') validateMarkFields(semantics, base)
  if (kind === 'rule') {
    if (semantics.threshold !== undefined && semantics.reference !== undefined) {
      throw new Error(`${base} must have threshold or reference, not both.`)
    }
    if (semantics.threshold !== undefined)
      validateThreshold(semantics.threshold, `${base}.threshold`)
    if (semantics.reference !== undefined)
      validateReference(semantics.reference, `${base}.reference`)
  }
  if (semantics.meta !== undefined) requireObject(semantics.meta, `${base}.meta`)
  for (const key of ['threshold', 'reference'] as const) {
    const nested = semantics[key] as Record<string, unknown> | undefined
    if (nested?.meta !== undefined) requireObject(nested.meta, `${base}.${key}.meta`)
  }
  // The copy rejects anything JSON cannot hold, including inside `meta`.
  return copyJson(semantics, base, new Set()) as Readonly<SemanticsOf<K>>
}

/** Stores normalized semantics for a mark or axis handle; `undefined` clears them. */
export function setSemantics(target: object, semantics: Readonly<AnySemantics> | undefined) {
  if (semantics === undefined) carried.delete(target)
  else carried.set(target, semantics)
}

/** Validates and stores the `semantics` option of a frozen (non-updatable) mark. */
export function registerSemantics(
  target: object,
  value: unknown,
  path: string,
  kind: SemanticsKind,
) {
  setSemantics(target, normalizeSemantics(value, path, kind))
}

/**
 * The carried semantics of a mark or axis handle, exactly as the app gave them (as a frozen
 * copy). For the agent contract (#293) and tests; renderers must never call this.
 */
export function semanticsOf(target: object): Readonly<AnySemantics> | undefined {
  return carried.get(target)
}

/**
 * Splits `semantics` off an option patch of an updatable handle, so the rest goes to the option
 * state and `semantics` never reaches a renderer. Validates it; `present` tells whether the patch
 * named the key at all (an explicit `undefined` clears it).
 */
export function splitSemantics<T extends object>(
  patch: T & { readonly semantics?: unknown },
  path: string,
  kind: SemanticsKind,
): {
  readonly options: Omit<T, 'semantics'>
  readonly present: boolean
  readonly semantics: Readonly<AnySemantics> | undefined
} {
  if (!patch || typeof patch !== 'object' || !Object.hasOwn(patch, 'semantics')) {
    return { options: patch, present: false, semantics: undefined }
  }
  const { semantics, ...options } = patch
  return { options, present: true, semantics: normalizeSemantics(semantics, path, kind) }
}
