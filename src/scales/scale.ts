import { scaleBand, scaleLinear, scaleLog, scaleUtc } from 'd3-scale'
import { createOptionState, type OptionPatch, type OptionStateSnapshot } from '../core/options.js'
import {
  reactive,
  optionSignal,
  recordScaleSource,
  restoreScaleSource,
  sourceOf,
  currentDomainChangeSource,
  withSource,
  type DomainChangeSource,
} from '../core/runtime.js'
import type { ReadonlySignal, Signal } from '../core/reactive.js'
import { finiteNonnegative, validateKeys } from '../core/validation.js'
import { niceDegreeSteps } from '../Utils/niceDegreeSteps.js'
import { shiftZonedDays, zonedTicks } from '../time/zoned-time.js'

export type ScaleValue = number | string
export type ScaleKind = 'linear' | 'log' | 'time' | 'band' | 'degrees' | 'angular' | 'radial'
export type ContinuousScaleKind = Exclude<ScaleKind, 'band'>
export type NumericDomain = readonly [number, number]
export type ScaleDomain<K extends ScaleKind = ScaleKind> = ScaleKind extends K
  ? readonly ScaleValue[]
  : K extends 'band'
    ? readonly string[]
    : NumericDomain
export type ScaleRange = readonly [number, number]
export type PolarDirection = 'clockwise' | 'anticlockwise'
export type FollowDuration = number | string

export interface TimeFollowOptions {
  window: FollowDuration
  lead?: FollowDuration
}

export interface AutoscaleContext {
  readonly kind: ScaleKind
  readonly data: readonly ScaleValue[] | undefined
  readonly visible: readonly ScaleValue[] | undefined
  readonly defaultDomain: readonly ScaleValue[]
}

export type AutoscalePolicy =
  | 'data'
  | 'visible'
  | 'fixed'
  | ((context: AutoscaleContext) => readonly ScaleValue[] | undefined)

export interface ScaleOptions<Domain extends readonly ScaleValue[] = readonly ScaleValue[]> {
  domain?: Domain
  defaultDomain: Domain
  autoscale: AutoscalePolicy
  reverse: boolean
  nice: boolean
  includeZero: boolean
  symmetric: boolean
  padding: number
  paddingInner?: number
  paddingOuter?: number
  timeZone: string
  locale: string
  follow?: TimeFollowOptions
  direction?: PolarDirection
  intercept?: number
  range?: readonly [number, number]
  innerRadius?: number
}

export type CartesianScaleOptions<Domain extends readonly ScaleValue[] = NumericDomain> = Omit<
  ScaleOptions<Domain>,
  'direction' | 'intercept' | 'range' | 'innerRadius' | 'follow'
>
export type BandScaleOptions = CartesianScaleOptions<readonly string[]>
export interface TimeScaleOptions extends CartesianScaleOptions {
  follow?: TimeFollowOptions
}
export interface AngularScaleOptions extends CartesianScaleOptions {
  direction?: PolarDirection
  intercept?: number
  range?: readonly [number, number]
}
export interface RadialScaleOptions extends CartesianScaleOptions {
  innerRadius?: number
}

export type ScaleHandle<K extends ScaleKind = ScaleKind> = TypedScaleHandle<ScaleDomain<K>, K>

interface TypedScaleHandle<Domain extends readonly ScaleValue[], K extends ScaleKind> {
  readonly kind: K
  readonly domain: Signal<Domain>
  readonly following: ReadonlySignal<boolean>
  readonly options: ReadonlySignal<OptionStateSnapshot<ScaleOptions<Domain>>>
  update(patch: OptionPatch<ScaleOptions<Domain>>): void
  pauseFollow(): void
  resumeFollow(): void
}

export type ScaleBinding<K extends ScaleKind = ScaleKind> = TypedScaleBinding<ScaleDomain<K>, K>

interface TypedScaleBinding<Domain extends readonly ScaleValue[], K extends ScaleKind> {
  readonly scale: TypedScaleHandle<Domain, K>
  readonly range: ReadonlySignal<ScaleRange>
  project(value: Domain[number]): number
  invert(pixel: number): number
  ticks(count?: number, timeZone?: string): readonly Domain[number][]
  readonly bandwidth: number
}

const handles = new WeakSet<object>()
type ExtentSource = (mode: 'data' | 'visible') => readonly ScaleValue[] | undefined
const extentSources = new WeakMap<ScaleHandle, (source: ExtentSource) => () => void>()
const dataDomains = new WeakMap<ScaleHandle, () => readonly ScaleValue[]>()

interface ScaleStatus {
  /** Whether the domain comes from a gesture, instead of the configuration or the data. */
  readonly zoomed: ReadonlySignal<boolean>
  /** Whether the scale is zoomed in a plot that still uses it. */
  zoomedInPlot(): boolean
  /** Whether nothing says what the domain should be: no data and no configured domain. */
  readonly empty: ReadonlySignal<boolean>
  /** Whether the scale has no data, also when its domain is configured. */
  readonly noData: ReadonlySignal<boolean>
  /** Whether a zoom of other scales holds the domain of this one. */
  readonly held: ReadonlySignal<boolean>
  /** The domain that the application set last; undefined when it left that to the data. */
  home(): readonly ScaleValue[] | undefined
  /**
   * Sets the domain of a gesture as it is, without `nice`, `padding`, `includeZero` or `symmetric`.
   * A gesture goes on from the domain in view, so those would count again with every step. It lasts
   * until another domain, a reset or a change of one of those options.
   */
  setExact(domain: readonly ScaleValue[]): void
  /** Shows a zoomed domain again that a reset had left. */
  restoreZoom(domain: readonly ScaleValue[]): void
  /**
   * Remembers the domain with who set it and what it follows. The returned function puts that back
   * after a gesture, unless the application or a reset has set the domain since. The change has the
   * source of before the gesture, as it is no choice of the user.
   */
  save(): () => void
  /** Holds the domain, until none of `causes` is zoomed any more when they are given. */
  hold(causes: readonly ScaleHandle[]): void
  /** Lets a held domain follow the data again, also the live window that the hold paused. */
  release(): void
  /** Releases the hold when none of its causes is zoomed. */
  releaseAfterZoom(): void
  /** Registers a scale that is held while this one is zoomed. */
  addDependent(scale: ScaleHandle): void
}

const statuses = new WeakMap<ScaleHandle, ScaleStatus>()

export function scaleStatus(scale: ScaleHandle): ScaleStatus {
  const status = statuses.get(scale)
  if (!status) throw new Error('Expected a scale handle.')
  return status
}

const gestures: ReadonlySet<DomainChangeSource> = new Set(['zoom', 'wheel', 'pan', 'brush'])

function defaultDomainFor(kind: ScaleKind): ScaleOptions['defaultDomain'] {
  if (kind === 'band') return []
  if (kind === 'degrees' || kind === 'angular') return [0, 360]
  return kind === 'log' ? [1, 10] : [0, 1]
}

function niceDomain(kind: ScaleKind, domain: number[]) {
  if (kind === 'time') return scaleUtc().domain(domain).nice().domain().map(Number)
  const scale = kind === 'log' ? scaleLog() : scaleLinear()
  return scale.domain(domain).nice().domain().map(Number)
}

/** Widens a domain by the options that keep zero in it or in its middle. */
export function domainAroundZero(
  { includeZero, symmetric }: Pick<ScaleOptions, 'includeZero' | 'symmetric'>,
  [low, high]: NumericDomain,
): NumericDomain {
  if (symmetric) {
    const end = Math.max(Math.abs(low), Math.abs(high))
    return [-end, end]
  }
  return includeZero ? [Math.min(low, 0), Math.max(high, 0)] : [low, high]
}

/** Options that change a domain; a gesture has already taken them into account. */
const domainShape = ['nice', 'padding', 'includeZero', 'symmetric'] as const

/** Holds the domain of a scale while `causes` are zoomed, or until it is updated without them. */
export function pauseScaleAutoscale(scale: ScaleHandle, causes: readonly ScaleHandle[] = []): void {
  scaleStatus(scale).hold(causes)
}

export function registerScaleExtents(scale: ScaleHandle, source: ExtentSource): () => void {
  const register = extentSources.get(scale)
  if (!register) throw new Error('Expected a scale handle.')
  return register(source)
}

export function autoscaleWindow(scale: ScaleHandle): readonly ScaleValue[] {
  const config = scale.options.get().resolved
  // Two visible policies use data windows rather than recursively constraining each other.
  return config.domain === undefined && config.autoscale === 'visible'
    ? dataDomains.get(scale)!()
    : scale.domain.get()
}

export function isScaleHandle(value: object): value is ScaleHandle {
  return handles.has(value)
}

function equalDomain(left: readonly ScaleValue[], right: readonly ScaleValue[]) {
  return left.length === right.length && left.every((value, i) => value === right[i])
}

/** Whether both are the same domain, also after a trip through `Date`, which has whole ms. */
function sameTimes(left: readonly ScaleValue[], right: readonly ScaleValue[]) {
  return left.every((value, i) => Math.abs(Number(value) - Number(right[i])) < 1)
}

interface ParsedFollowDuration {
  readonly milliseconds?: number
  readonly calendarDays?: number
}

function parseFollowDuration(value: FollowDuration, path: string, allowZero: boolean) {
  let result: ParsedFollowDuration
  if (typeof value === 'number' && Number.isFinite(value)) {
    result = { milliseconds: value }
  } else if (typeof value === 'string') {
    const elapsed = /^(\d+(?:\.\d+)?)(ms|s|m|h)$/.exec(value)
    const calendar = /^P(\d+)D$/.exec(value)
    if (elapsed) {
      const units = { ms: 1, s: 1000, m: 60_000, h: 3_600_000 } as const
      result = { milliseconds: Number(elapsed[1]) * units[elapsed[2] as keyof typeof units] }
    } else if (calendar) {
      result = { calendarDays: Number(calendar[1]) }
    } else {
      throw new Error(
        `${path} must be milliseconds, an elapsed duration (ms, s, m, h) or ISO days (PnD).`,
      )
    }
  } else {
    throw new TypeError(`${path} must be a finite number or a supported duration string.`)
  }
  const amount = result.milliseconds ?? result.calendarDays!
  if (!Number.isFinite(amount) || !Number.isSafeInteger(result.calendarDays ?? 0)) {
    throw new RangeError(`${path} must be finite and within the supported range.`)
  }
  if (amount < 0 || (!allowZero && amount === 0)) {
    throw new RangeError(`${path} must be ${allowZero ? 'nonnegative' : 'positive'}.`)
  }
  return result
}

function shiftFollowDuration(
  epochMs: number,
  duration: ParsedFollowDuration,
  direction: -1 | 1,
  timeZone: string,
) {
  const shifted =
    duration.calendarDays === undefined
      ? epochMs + direction * duration.milliseconds!
      : shiftZonedDays(timeZone, epochMs, direction * duration.calendarDays)
  if (!Number.isFinite(shifted) || Math.abs(shifted) > 8.64e15) {
    throw new RangeError('Follow window is outside the JavaScript Date range.')
  }
  return shifted
}

function createScale<K extends ScaleKind>(
  kind: K,
  initial: OptionPatch<ScaleOptions<ScaleDomain<K>>>,
): ScaleHandle<K>
function createScale(kind: ScaleKind, initial: OptionPatch<ScaleOptions>) {
  function validateDomain(values: readonly ScaleValue[], path: string) {
    if (!Array.isArray(values)) throw new Error(`${path} must be an array.`)
    if (kind === 'band') {
      if (
        values.some((value) => typeof value !== 'string') ||
        new Set(values).size !== values.length
      ) {
        throw new Error(`${path} must contain unique strings for a band scale.`)
      }
    } else if (
      values.length !== 2 ||
      values.some((value) => typeof value !== 'number' || !Number.isFinite(value)) ||
      Number(values[0]) > Number(values[1])
    ) {
      throw new Error(`${path} must be an ascending pair of finite numbers.`)
    }
    if (kind === 'radial' && values.some((value) => Number(value) < 0)) {
      throw new Error(`${path.replace('scale.', 'radial.')} must contain nonnegative values.`)
    }
    if (kind === 'log' && values.some((value) => Number(value) <= 0)) {
      throw new Error(`${path} must contain strictly positive values for a log scale.`)
    }
    if (kind === 'time' && values.some((value) => Math.abs(Number(value)) > 8.64e15)) {
      throw new Error(`${path} must be within the JavaScript Date range.`)
    }
  }

  function validate(options: Readonly<ScaleOptions>) {
    for (const key of ['domain', 'defaultDomain'] as const) {
      if (key === 'defaultDomain' || options[key] !== undefined) {
        validateDomain(options[key]!, `scale.${key}`)
      }
    }
    if (
      typeof options.autoscale !== 'function' &&
      !['data', 'visible', 'fixed'].includes(options.autoscale)
    ) {
      throw new Error('scale.autoscale must be data, visible, fixed or a function.')
    }
    if (options.follow !== undefined) {
      if (kind !== 'time') throw new Error('scale.follow requires a time scale.')
      validateKeys(options.follow, ['window', 'lead'], 'scale.follow')
      parseFollowDuration(options.follow.window, 'scale.follow.window', false)
      if (options.follow.lead !== undefined) {
        parseFollowDuration(options.follow.lead, 'scale.follow.lead', true)
      }
    }
    for (const key of ['reverse', 'nice', 'includeZero', 'symmetric'] as const) {
      if (typeof options[key] !== 'boolean') throw new Error(`scale.${key} must be boolean.`)
    }
    if (kind === 'angular') {
      if (options.direction !== 'clockwise' && options.direction !== 'anticlockwise') {
        throw new Error('angular.direction must be clockwise or anticlockwise.')
      }
      if (!Number.isFinite(options.intercept)) throw new Error('angular.intercept must be finite.')
      if (
        !Array.isArray(options.range) ||
        options.range.length !== 2 ||
        options.range.some((value) => !Number.isFinite(value))
      ) {
        throw new Error('angular.range must be a pair of finite radians.')
      }
    }
    if (
      kind === 'radial' &&
      (options.innerRadius === undefined ||
        !Number.isFinite(options.innerRadius) ||
        options.innerRadius < 0 ||
        options.innerRadius >= 1)
    ) {
      throw new Error('radial.innerRadius must be between 0 (inclusive) and 1 (exclusive).')
    }
    finiteNonnegative(options.padding, 'scale.padding')
    if (options.padding >= 1) throw new Error('scale.padding must be less than 1.')
    for (const key of ['paddingInner', 'paddingOuter'] as const) {
      if (options[key] === undefined) continue
      if (kind !== 'band') throw new Error(`scale.${key} requires a band scale.`)
      finiteNonnegative(options[key], `scale.${key}`)
      if (options[key] >= 1) throw new Error(`scale.${key} must be less than 1.`)
    }
    if (kind !== 'linear' && (options.includeZero || options.symmetric)) {
      throw new Error('scale.includeZero and scale.symmetric require a linear scale.')
    }
    // Throws a RangeError for an unsupported locale or time zone.
    new Intl.DateTimeFormat(options.locale, { timeZone: options.timeZone }).resolvedOptions()
    resolveDomain(options)
  }
  const defaults = (): ScaleOptions => ({
    defaultDomain: defaultDomainFor(kind),
    autoscale: kind === 'degrees' || kind === 'angular' ? 'fixed' : 'data',
    reverse: false,
    nice: false,
    includeZero: false,
    symmetric: false,
    padding: 0,
    timeZone: 'UTC',
    locale: 'en-GB',
    ...(kind === 'angular'
      ? { direction: 'clockwise' as const, intercept: 0, range: [0, 2 * Math.PI] as const }
      : {}),
    ...(kind === 'radial' ? { innerRadius: 0 } : {}),
  })
  const keys = [...Object.keys(defaults()), 'domain', 'paddingInner', 'paddingOuter', 'follow']
  validateKeys(initial, keys, 'scale')
  const state = createOptionState<ScaleOptions>(initial, { defaults, validate })
  const optionState = optionSignal(state)
  const options = optionState.snapshot
  const followingState = reactive.signal(options.get().resolved.follow !== undefined)
  const following: ReadonlySignal<boolean> = {
    get: () => followingState.get(),
    get version() {
      return followingState.version
    },
  }
  function resolveDomain(
    config: Readonly<ScaleOptions>,
    source = config.domain ?? config.defaultDomain,
    fromData = false,
  ): readonly ScaleValue[] {
    validateDomain(source, 'scale.domain')
    if (kind === 'band') return Object.freeze([...source])
    let low = Number(source[0])
    let high = Number(source[1])
    if (fromData && low === high) {
      if (kind === 'log') {
        low /= 1.01
        high *= 1.01
      } else {
        const delta = kind === 'time' ? 1 : Math.max(Math.abs(low) * 0.01, 1)
        const limit = kind === 'time' ? 8.64e15 : Number.MAX_VALUE
        low = Math.max(-limit, low - delta)
        high = Math.min(limit, high + delta)
      }
    }
    ;[low, high] = domainAroundZero(config, [low, high])
    if (kind === 'log' && config.padding > 0) {
      const pad = (Math.log(high) - Math.log(low)) * config.padding
      low = Math.exp(Math.log(low) - pad)
      high = Math.exp(Math.log(high) + pad)
    } else if (kind !== 'log') {
      const pad = config.padding === 0 ? 0 : (high - low) * config.padding
      low = kind === 'radial' ? Math.max(0, low - pad) : low - pad
      high += pad
    }
    let result = [low, high]
    if (config.nice) {
      result = niceDomain(kind, result)
    }
    if (
      result.some(
        (value) =>
          !Number.isFinite(value) ||
          (kind === 'log' && value <= 0) ||
          (kind === 'time' && Math.abs(value) > 8.64e15),
      )
    ) {
      throw new Error('scale.domain resolution overflowed.')
    }
    return Object.freeze(result)
  }
  const sources = new Set<ExtentSource>()
  const sourceVersion = reactive.signal(0)
  function union(mode: 'data' | 'visible'): readonly ScaleValue[] | undefined {
    sourceVersion.get()
    const categories = new Set<string>()
    let low = Infinity
    let high = -Infinity
    for (const source of sources) {
      const extent = source(mode)
      if (!extent) continue
      if (kind === 'band') {
        for (const value of extent) categories.add(String(value))
      } else {
        low = Math.min(low, Number(extent[0]))
        high = Math.max(high, Number(extent[1]))
      }
    }
    if (kind === 'band') return categories.size ? Object.freeze([...categories]) : undefined
    return low <= high ? Object.freeze([low, high]) : undefined
  }
  const dataState = reactive.computed(() => ({ extent: union('data') }))
  const followOverride = reactive.signal<
    { readonly domain: readonly ScaleValue[]; readonly dataVersion: number } | undefined
  >(undefined)
  const pausedDomain = reactive.signal<readonly ScaleValue[] | undefined>(undefined)
  /** The configured domain, when that is the exact result of a gesture. */
  const exactDomain = reactive.signal<readonly ScaleValue[] | undefined>(undefined)
  /** Whether the update that runs now sets an exact domain. */
  let settingExact = false
  /** The domain held by a zoom of the scales in `causes`. */
  const hold = reactive.signal<
    | {
        readonly domain: readonly ScaleValue[]
        readonly causes: readonly ScaleHandle[]
        /** Whether the hold also paused the live window. */
        readonly pausedFollow: boolean
      }
    | undefined
  >(undefined)
  /** Scales that are held while this one is zoomed. */
  const dependents = new Set<ScaleHandle>()
  function policyExtent(
    config: Readonly<ScaleOptions>,
    policy: Exclude<AutoscalePolicy, 'fixed'>,
  ): readonly ScaleValue[] | undefined {
    if (typeof policy !== 'function') return union(policy)
    return policy(
      Object.freeze({
        kind,
        get data() {
          return union('data')
        },
        get visible() {
          return union('visible')
        },
        defaultDomain: config.defaultDomain,
      }),
    )
  }
  /** The extent by the policy of the scale; undefined when there is no data for it. */
  const automaticExtent = reactive.computed(() => {
    const config = options.get().resolved
    return config.autoscale === 'fixed' ? undefined : policyExtent(config, config.autoscale)
  })
  function automaticDomain(config: Readonly<ScaleOptions>, policy = config.autoscale) {
    const held = hold.get()
    if (held !== undefined) return held.domain
    if (config.follow !== undefined && !followingState.get()) {
      const paused = pausedDomain.get()
      if (paused !== undefined) return paused
    }
    if (kind === 'time' && config.follow !== undefined && followingState.get()) {
      const currentData = dataState.get()
      const override = followOverride.get()
      if (override?.dataVersion === dataState.version) {
        return resolveDomain(config, override.domain)
      }
      const extent = currentData.extent
      if (!extent) return resolveDomain(config, config.domain ?? config.defaultDomain)
      const window = parseFollowDuration(config.follow.window, 'scale.follow.window', false)
      const lead = parseFollowDuration(config.follow.lead ?? 0, 'scale.follow.lead', true)
      const end = shiftFollowDuration(Number(extent[1]), lead, -1, config.timeZone)
      const start = shiftFollowDuration(end, window, -1, config.timeZone)
      return resolveDomain(config, [start, end], true)
    }
    const exact = exactDomain.get()
    if (exact !== undefined) return exact
    if (config.domain !== undefined || policy === 'fixed') return resolveDomain(config)
    const extent =
      policy === config.autoscale ? automaticExtent.get() : policyExtent(config, policy)
    return resolveDomain(config, extent ?? config.defaultDomain, extent !== undefined)
  }
  const domain = reactive.computed(() => automaticDomain(options.get().resolved), equalDomain)
  const zoomed = reactive.signal(false)
  /** Whether the application set the domain; a gesture does not change that. */
  const configured = reactive.signal(options.get().explicit.domain !== undefined)
  let home = options.get().explicit.domain
  const empty = reactive.computed(() => {
    const { explicit, resolved } = options.get()
    const { autoscale } = resolved
    if (configured.get() || explicit.defaultDomain !== undefined || autoscale === 'fixed') {
      return false
    }
    return automaticExtent.get() === undefined
  })
  const noData = reactive.computed(() => dataState.get().extent === undefined)
  /** Only read when it counts: a failing autoscale policy must stay replaceable. */
  function domainToCompare(patch: OptionPatch<ScaleOptions>, source: DomainChangeSource) {
    const compares = patch.domain !== undefined && (zoomed.get() || gestures.has(source))
    return compares ? domain.get() : undefined
  }
  /** Whether an application writes back the domain that it got from the scale. */
  const echoes = kind === 'time' ? sameTimes : equalDomain
  /** A held domain that is written back stays held, instead of becoming the application's own. */
  function withoutHeldDomain(
    patch: OptionPatch<ScaleOptions>,
    source: DomainChangeSource,
  ): OptionPatch<ScaleOptions> {
    const held = hold.get()?.domain
    if (!held || !patch.domain || source === 'reset' || gestures.has(source)) return patch
    // These end the hold, so the domain counts.
    if (Object.hasOwn(patch, 'autoscale') || Object.hasOwn(patch, 'follow')) return patch
    if (!echoes(patch.domain, held)) return patch
    const { domain: _domain, ...rest } = patch
    return rest
  }
  /** Follows whether the domain is exact, given the options before; returns whether that changed. */
  function recordExactDomain(
    patch: OptionPatch<ScaleOptions>,
    source: DomainChangeSource,
    before: Readonly<ScaleOptions>,
  ) {
    const previous = exactDomain.get()
    const { resolved } = options.get()
    const reshaped = domainShape.some((key) => resolved[key] !== before[key])
    if (!reshaped && !Object.hasOwn(patch, 'domain')) return false
    const { domain } = patch
    // An application that writes an exact domain back does not make it a domain to round.
    const writtenBack =
      !reshaped && source !== 'reset' && !!domain && !!previous && echoes(domain, previous)
    const next = domain && (settingExact || writtenBack) ? Object.freeze([...domain]) : undefined
    // The same domain is no change, or an application that writes it back would never be done.
    const same = next && previous ? equalDomain(next, previous) : next === previous
    if (!same) exactDomain.set(next)
    return !same
  }
  /** Follows who set the domain, given the domain before the update. */
  function recordDomainOwner(
    patch: OptionPatch<ScaleOptions>,
    source: DomainChangeSource,
    previous: readonly ScaleValue[] | undefined,
  ) {
    if (source === 'reset') zoomed.set(false)
    if (!Object.hasOwn(patch, 'domain')) return
    const compared = patch.domain && previous ? { next: patch.domain, previous } : undefined
    if (gestures.has(source)) {
      if (!compared || !equalDomain(compared.next, compared.previous)) zoomed.set(true)
      return
    }
    // An application that writes a zoomed domain back does not make it its own.
    if (compared && echoes(compared.next, compared.previous)) return
    zoomed.set(false)
    configured.set(patch.domain !== undefined)
    if (source !== 'reset') home = options.get().explicit.domain
  }
  /** Ends the holds that lasted for as long as this scale was zoomed. */
  function releaseDependents() {
    if (zoomed.get()) return
    for (const scale of dependents) {
      const status = scaleStatus(scale)
      status.releaseAfterZoom()
      if (!status.held.get()) dependents.delete(scale)
    }
  }
  const handle: ScaleHandle = {
    kind,
    options,
    following,
    domain: reactive.register<readonly ScaleValue[], Signal<readonly ScaleValue[]>>(
      {
        get: () => domain.get(),
        get version() {
          return domain.version
        },
        set: (value) => handle.update({ domain: value }),
        update: (updater) => handle.update({ domain: updater(domain.get()) }),
      },
      equalDomain,
    ),
    update(requested: OptionPatch<ScaleOptions>) {
      validateKeys(requested, keys, 'scale')
      const previousOptions = options.get().resolved
      const previousFollow = previousOptions.follow
      const source = currentDomainChangeSource() ?? 'api'
      const patch = withoutHeldDomain(requested, source)
      const previousOverride = followOverride.get()
      const previousDomain = domainToCompare(patch, source)
      const optionsChanged = state.update(patch)
      const changed = recordExactDomain(patch, source, previousOptions) || optionsChanged
      recordDomainOwner(patch, source, previousDomain)
      const configuredFollow = options.get().resolved.follow
      if (Object.hasOwn(patch, 'domain') || configuredFollow === undefined || source === 'reset') {
        pausedDomain.set(undefined)
      }
      if (
        Object.hasOwn(patch, 'domain') ||
        Object.hasOwn(patch, 'autoscale') ||
        Object.hasOwn(patch, 'follow') ||
        source === 'reset'
      ) {
        hold.set(undefined)
      }
      let followChanged = false
      const setFollowing = (value: boolean) => {
        if (followingState.get() === value) return
        followingState.set(value)
        followChanged = true
      }
      if (configuredFollow === undefined) {
        setFollowing(false)
      } else if (
        source === 'reset' ||
        (previousFollow === undefined && configuredFollow !== undefined)
      ) {
        setFollowing(true)
      } else if (
        source === 'zoom' ||
        source === 'wheel' ||
        source === 'pan' ||
        source === 'brush'
      ) {
        setFollowing(false)
      }
      if (
        (source === 'api' &&
          followingState.get() &&
          Object.hasOwn(patch, 'domain') &&
          patch.domain !== undefined) ||
        (Object.hasOwn(patch, 'domain') && patch.domain === undefined) ||
        Object.hasOwn(patch, 'follow') ||
        source === 'reset' ||
        source === 'zoom' ||
        source === 'wheel' ||
        source === 'pan' ||
        source === 'brush'
      ) {
        followOverride.set(
          source === 'api' &&
            followingState.get() &&
            Object.hasOwn(patch, 'domain') &&
            patch.domain !== undefined
            ? {
                domain: Object.freeze([...patch.domain]),
                dataVersion: dataState.version,
              }
            : undefined,
        )
      }
      if (changed) optionState.publish()
      if (changed || followChanged || previousOverride !== followOverride.get()) {
        // Reading the computed version records the source after follow state has settled.
        recordScaleSource(handle, domain.version)
      }
      releaseDependents()
    },
    pauseFollow() {
      if (kind !== 'time' || options.get().resolved.follow === undefined) {
        throw new Error('pauseFollow requires a time scale with follow configured.')
      }
      if (!followingState.get()) return
      pausedDomain.set(domain.get())
      followingState.set(false)
      followOverride.set(undefined)
      recordScaleSource(handle, domain.version)
    },
    resumeFollow() {
      if (kind !== 'time' || options.get().resolved.follow === undefined) {
        throw new Error('resumeFollow requires a time scale with follow configured.')
      }
      if (followingState.get()) return
      zoomed.set(false)
      followingState.set(true)
      pausedDomain.set(undefined)
      hold.set(undefined)
      followOverride.set(undefined)
      recordScaleSource(handle, domain.version)
      releaseDependents()
    },
  }
  handles.add(handle)
  const held = reactive.computed(() => hold.get() !== undefined)
  function setExact(domain: readonly ScaleValue[]) {
    settingExact = true
    try {
      handle.update({ domain })
    } finally {
      settingExact = false
    }
  }
  function release() {
    const current = hold.get()
    if (!current) return
    if (current.pausedFollow && !followingState.get()) handle.resumeFollow()
    else hold.set(undefined)
  }
  function save() {
    const domainOption = options.get().explicit.domain
    const before = {
      exact: exactDomain.get(),
      held: hold.get(),
      following: followingState.get(),
      paused: pausedDomain.get(),
      override: followOverride.get(),
      zoomed: zoomed.get(),
      configured: configured.get(),
      source: sourceOf(handle),
    }
    return () => {
      if (!zoomed.get()) return
      state.update({ domain: domainOption })
      exactDomain.set(before.exact)
      hold.set(before.held)
      followingState.set(before.following)
      pausedDomain.set(before.paused)
      followOverride.set(before.override)
      zoomed.set(before.zoomed)
      configured.set(before.configured)
      optionState.publish()
      restoreScaleSource(handle, before.source, domain.version)
      releaseDependents()
    }
  }
  statuses.set(handle, {
    zoomed,
    zoomedInPlot: () => zoomed.get() && sources.size > 0,
    empty,
    noData,
    held,
    home: () => home,
    release,
    releaseAfterZoom() {
      const causes = hold.get()?.causes ?? []
      if (causes.length && !causes.some((scale) => scaleStatus(scale).zoomedInPlot())) release()
    },
    setExact,
    save,
    addDependent: (scale) => dependents.add(scale),
    hold(causes) {
      if (options.get().resolved.domain !== undefined && !followingState.get()) return
      const previous = hold.get()
      const pausedFollow = followingState.get() || (previous?.pausedFollow ?? false)
      // Linked plots can hold a shared scale together.
      const earlier = previous?.causes.filter((scale) => scaleStatus(scale).zoomedInPlot()) ?? []
      const all = [...new Set([...earlier, ...causes])]
      hold.set({ domain: domain.get(), causes: all, pausedFollow })
      if (followingState.get()) handle.pauseFollow()
      for (const cause of causes) scaleStatus(cause).addDependent(handle)
    },
    restoreZoom(previous) {
      const owned = configured.get()
      withSource('reset', () => setExact(previous))
      configured.set(owned)
      zoomed.set(true)
    },
  })
  extentSources.set(handle, (source) => {
    sources.add(source)
    sourceVersion.update((value) => value + 1)
    return () => {
      if (sources.delete(source)) {
        sourceVersion.update((value) => value + 1)
        // Release subscriptions to stores/options owned by the removed plot.
        reactive.untracked(() => [domain.get(), empty.get(), noData.get()])
      }
    }
  })
  dataDomains.set(handle, () => automaticDomain(options.get().resolved, 'data'))
  return Object.freeze(handle)
}

export const linearScale = (options: OptionPatch<CartesianScaleOptions> = {}) =>
  createScale('linear', options)
export const logScale = (options: OptionPatch<CartesianScaleOptions> = {}) =>
  createScale('log', options)
export const timeScale = (options: OptionPatch<TimeScaleOptions> = {}) =>
  createScale('time', options)
export const bandScale = (options: OptionPatch<BandScaleOptions> = {}) =>
  createScale('band', options)
export const degreesScale = (options: OptionPatch<CartesianScaleOptions> = {}) =>
  createScale('degrees', options)
export const angularScale = (options: OptionPatch<AngularScaleOptions> = {}) =>
  createScale('angular', options)
export const radialScale = (options: OptionPatch<RadialScaleOptions> = {}) =>
  createScale('radial', options)

/**
 * A copy of a scale that keeps its current domain, whatever happens to the data, the zoom or the
 * original. A scale without data stays one, so its axis can be blank.
 */
export function frozenScale(scale: ScaleHandle): ScaleHandle {
  const { domain: _domain, defaultDomain: _default, ...options } = scale.options.get().resolved
  const settings = {
    ...options,
    follow: undefined,
    // Already part of the domain.
    nice: false,
    includeZero: false,
    symmetric: false,
    padding: scale.kind === 'band' ? options.padding : 0,
  }
  return createScale(
    scale.kind,
    scaleStatus(scale).empty.get()
      ? { ...settings, autoscale: 'data' }
      : { ...settings, autoscale: 'fixed', domain: scale.domain.get() },
  )
}

/** Scales are shareable by default; this documents ownership without copying state. */
export function sharedScale<T extends ScaleHandle>(scale: T): T {
  if (!isScaleHandle(scale)) throw new Error('sharedScale requires a scale handle.')
  return scale
}

export function bindScale<K extends ScaleKind>(
  scale: ScaleHandle<K>,
  range: ReadonlySignal<ScaleRange>,
): ScaleBinding<K>
export function bindScale(scale: ScaleHandle, range: ReadonlySignal<ScaleRange>): ScaleBinding {
  const derived = reactive.computed(() => {
    const domain = scale.domain.get()
    const config = scale.options.get().resolved
    const pixels = [...range.get()]
    if (config.reverse) pixels.reverse()
    if (scale.kind === 'band') {
      return scaleBand<ScaleValue>()
        .domain([...domain])
        .range(pixels)
        .padding(config.padding)
        .paddingInner(config.paddingInner ?? config.padding)
        .paddingOuter(config.paddingOuter ?? config.padding)
    }
    return (scale.kind === 'log' ? scaleLog() : scaleLinear())
      .domain(domain.map(Number))
      .range(pixels)
  })
  return {
    scale,
    range,
    project(value) {
      const current = derived.get()
      if (!('bandwidth' in current) && typeof value !== 'number') {
        throw new Error(`Cannot project "${value}" on ${scale.kind} scale.`)
      }
      if (scale.kind === 'log' && Number(value) <= 0) {
        throw new Error(`Cannot project "${value}" on a positive log scale.`)
      }
      const pixel = 'bandwidth' in current ? current(value) : current(Number(value))
      if (pixel === undefined || !Number.isFinite(pixel)) {
        throw new Error(`Cannot project "${value}" on ${scale.kind} scale.`)
      }
      return pixel
    },
    invert(pixel) {
      if (!Number.isFinite(pixel)) throw new Error('scale.invert requires a finite pixel.')
      const current = derived.get()
      if (!('invert' in current)) throw new Error('Cannot invert a band scale.')
      return current.invert(pixel)
    },
    ticks(count = 10, timeZone = scale.options.get().resolved.timeZone) {
      if (!Number.isInteger(count) || count <= 0)
        throw new Error('scale.tickCount must be a positive integer.')
      const current = derived.get()
      if (scale.kind === 'time') {
        const [start, end] = scale.domain.get().map(Number)
        return zonedTicks(timeZone, start, end, count)
      }
      if (scale.kind === 'degrees' || scale.kind === 'angular') {
        const [low, high] = scale.domain.get().map(Number)
        const step = niceDegreeSteps((high - low) / count)
        if (step === 0) return [low]
        const first = Math.ceil(low / step) * step
        return Array.from(
          { length: Math.floor((high - first) / step) + 1 },
          (_, i) => first + i * step,
        )
      }
      return 'ticks' in current ? current.ticks(count) : current.domain()
    },
    get bandwidth() {
      const current = derived.get()
      return 'bandwidth' in current ? current.bandwidth() : 0
    },
  }
}
