// Agent-native component contract, generic part: typed draft (#290). Type-only: this module has
// no runtime code and is not exported from `src/v5.ts` or `src/index.ts` yet. #293 exports it on
// its own subpath (planned: `@deltares/fews-web-oc-charts/contract`). The design and its
// rationale are in `docs/agent-contract.md`.
//
// These types are shared by every semantic data component: charts here (`./chart.ts`), and
// tables, the map and navigators in wkramer/tempo#476, which imports and extends them. They name
// nothing chart-specific, and this file imports nothing from elsewhere in `src/`, so moving it to
// a types-only package later is a file move.
//
// Nothing here depends on `@ui-sdk/*` (#301 adapts it on top).

/** JSON values only: what `describe()`, `snapshot()`, query results and events may contain. */
export type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue }

/**
 * A number after JSON encoding: `NaN`, `Infinity` and `-Infinity` become `null`, so a missing or
 * unbounded value never turns into a string or disappears.
 */
export type JsonNumber = number | null

/**
 * An instant after JSON encoding. Agents read `iso`; code compares `epochMs`.
 * `iso` is ISO 8601 with the offset of `timeZone` at that instant (`Z` for UTC), e.g.
 * `2026-12-09T13:00:00+01:00` with `timeZone: 'Europe/Amsterdam'`.
 */
export interface EncodedTime {
  readonly epochMs: number
  readonly iso: string
  /** IANA time zone the component shows times in, e.g. `UTC` or `Europe/Amsterdam`. */
  readonly timeZone: string
}

/**
 * Opaque application metadata: carried and round-tripped through `describe()` and `snapshot()`,
 * never read or interpreted by the component (#291). Tempo puts dataset/variable/run keys here,
 * FEWS the PI header identity (and e.g. `approvedDate`, which is approval, not knowledge time).
 */
export type Meta = { readonly [key: string]: JsonValue }

/** Who caused a change (#296). Sits next to any component-specific `source` field. */
export type ChangeReason = 'user' | 'agent' | 'app'

/**
 * A capped list (#293). At most 50 `items` by default; `count` is the full number and `more` is
 * true when items were left out. Components never return unbounded arrays.
 */
export interface ListPage<T> {
  readonly items: readonly T[]
  readonly count: number
  readonly more: boolean
}

/** Typed vocabulary (#291): optional, never affects rendering. Anything else goes in `meta`. */
export type DataRole = 'observed' | 'simulated' | 'forecast' | 'derived'
/** FEWS `header.type` historical/forecasting, beside `dataRole` (#291). */
export type Horizon = 'historical' | 'forecasting'

/**
 * An entity that is one member of an ensemble, or a statistic of one, shown as its own entity
 * (#291): e.g. a line for member 3 of `ecmwf-eps`, or for its `p90`. `ensemble` is the app's
 * ensemble id (FEWS `ensembleId`, a Tempo run key); `memberIndex` is the member number stored
 * with the data (as in `EnsembleMemberKey` and `ensemble({control: {member}})`), never a
 * position in a store.
 */
export type EnsembleGrouping =
  | { readonly ensemble: string; readonly memberIndex: number }
  | { readonly ensemble: string; readonly statistic: string }

/**
 * Where an id came from (#291). Agents should prefer `app` ids. A `generated` id (for a chart
 * mark: `<kind>-<n>`, e.g. `line-2`) is derived from the entity's kind and position, so it is
 * the same after a reload or a `setConfig` with the same configuration, but it changes when
 * entities of that kind are added, removed or reordered. A component never generates an id
 * without reporting `generated`. Some ids are always `app` (plots and panels, see `./chart.ts`).
 */
export type IdOrigin = 'app' | 'generated'

// ---------------------------------------------------------------------------------------------
// Units and datums (#292): stored values stay in the source unit; conversion is presentation only
// ---------------------------------------------------------------------------------------------

/**
 * A circular measure (#292): directions, where 359 and 1 are 2 apart, not 358. `period` is in
 * `sourceUnit`, e.g. `{period: 360}` for degrees. Autoscale, tooltip interpolation, peaks, means,
 * crossings and ensemble statistics use circular maths (wrap, no averaging across 0/360), or are
 * refused with a reason where the result has no meaning (a "peak" direction).
 */
export interface Circular {
  readonly period: number
  /**
   * For directions: whether a value is where the wind or waves come `from` (meteorological and
   * FEWS convention) or go `to` (currents). Descriptive only.
   */
  readonly convention?: 'from' | 'to'
}

/**
 * What the stored values are measured in (#292). Stored values, query results and series-level
 * agent input are in `sourceUnit` against the source `datum`. A component never converts stored
 * data; it converts only what people read (`SeriesConversion`, `DisplayConversion`).
 */
export interface UnitInfo {
  /** Unit of the stored values, e.g. SI `K`, `m`, `m s-1`; `null` when dimensionless or unknown. */
  readonly sourceUnit: string | null
  /** What is measured, e.g. `temperature`, `height`, `speed`, `direction`. */
  readonly quantity?: string
  /** Reference level the stored values are against, e.g. `NAP`, `LAT` or a local gauge zero. */
  readonly datum?: string
  /**
   * The values are intervals or differences (forecast − observed, bias, Tempo's `relative`
   * fields). They convert with the factor only, never the offset, and show at least one decimal.
   * An agent converting a 2 °C difference to °F must not add 32; a change of 10 in `%` is 10
   * percentage points.
   */
  readonly difference?: boolean
  /**
   * Present for circular measures (wind and wave direction). Beaufort and compass points are
   * categorical displays (class breaks, #293) over values that stay in m/s and degrees.
   */
  readonly circular?: Circular
}

/**
 * The presentation conversion of an axis, column or layer (#292):
 * `display = value × scale + offset`, shown with `digits` decimals in `unit`. **Linear (affine)
 * only**, so input, edits and thresholds always convert back exactly; there is no nonlinear
 * variant, and a component rejects a conversion it can't invert (a zero or non-finite `scale`, a
 * non-finite `offset`, an offset on a log scale) as a malformed option. Anything nonlinear (dBZ →
 * Z, Z–R rain rate, rating curves, pH, dB) is a derived series that names its method
 * (`Derivation`), never a display conversion.
 *
 * `value` is the axis's own state: the series' values after their `SeriesConversion` steps. The
 * conversion is applied wherever people read values; the stored values are untouched. The app
 * changes it with `update()`; it is not an agent action.
 */
export interface DisplayConversion {
  /** Display unit, e.g. `°C`, `ft`, `km/h`. */
  readonly unit: string
  readonly scale: number
  /** Ignored (taken as 0) for `difference` values. */
  readonly offset: number
  /** Decimal places; at least 1 for `difference` values. */
  readonly digits: number
  /** Who chose it: the person (`user`), the app's default (`app`) or configuration. */
  readonly origin: 'user' | 'app' | 'configured'
}

/**
 * The kinds of per-series conversion step (#292). `datum`: a datum shift (FEWS `convertDatum`
 * adds the location's z). `area`: a discharge or volume per catchment area (m³/s → mm/h).
 * `timeStep`: a sum per time step to a rate (mm per 3 h → mm/h). Others may follow.
 */
export type SeriesConversionKind = 'datum' | 'area' | 'timeStep' | (string & {})

/**
 * One step of a series' ordered conversion list (#292): `to = from × scale + offset`, where
 * `from` and `to` name the unit or datum before and after (`NAP` → `LAT`, `m3 s-1` → `mm h-1`)
 * and `offset` is in the unit before the step. Linear only, presentation only.
 *
 * The steps run in order **before** the axis's `DisplayConversion`; the reverse path undoes the
 * axis conversion, then the steps in reverse order. Steps are per series because they depend on
 * the series (its location, catchment, time step), not on the axis. A factor that varies per value
 * (mm per calendar month → mm/h) is not a step: that is a derived series.
 */
export interface SeriesConversion {
  readonly kind: SeriesConversionKind
  readonly scale: number
  readonly offset: number
  readonly from: string
  readonly to: string
  /**
   * The step depends on the series' location, so a linked axis over it is valid only for one
   * location (§ 7 of the design). Always true for `datum` and `area`; other kinds declare it.
   */
  readonly locationDependent?: boolean
}

/**
 * A datum shift of a **linked axis** over its scale (#292, from #312):
 * `value in to = value in from + offset`, with `offset` in the scale's unit. Per-series datum
 * shifts are `SeriesConversion` steps of kind `datum`.
 */
export interface DatumShift {
  readonly from: string
  readonly to: string
  readonly offset: number
}

/**
 * How a derived series was computed from others (#292, #298): the nonlinear transforms that are
 * never conversions (dBZ → rain rate by Marshall–Palmer, a rating curve, pH, dB), and conversions
 * whose factor varies per value (mm per calendar month → mm/h). Carried on entities with
 * `dataRole: 'derived'`; the component does not compute it.
 */
export interface Derivation {
  /** The method, e.g. `marshall-palmer`, `rating-curve`, `monthly-to-hourly`. */
  readonly method: string
  /** Ids of the entities it was derived from, when they are shown too. */
  readonly from?: readonly string[]
  readonly meta?: Meta
}

/**
 * The unit of values an agent passes in (#295). `source` (default): the space the input belongs
 * to (`InputState`), the same values `snapshot()` and queries report. `display`: the current
 * display unit of the **primary** axis; the component undoes the display conversion, and for
 * series-level input then the series' conversion steps in reverse order.
 */
export type InputUnit = 'source' | 'display'

/**
 * Which state an input expects (#292, #295); `describe()` states it per input, so an agent
 * doesn't have to infer it. `scale`: the axis's (or column's) own state, after the series'
 * conversion steps and before the display conversion, e.g. axis ranges and zoom. `source`: the
 * series' source unit and source datum, e.g. threshold values, value bounds and edits. Input never
 * refers to a linked axis's display: a linked axis is a reading only.
 */
export type InputState = 'scale' | 'source'

/**
 * The generic refusal codes (#295, wkramer/tempo#476), shared by charts, tables, the map and
 * navigators. Component- or app-specific codes are namespaced (`chart.…`, `app.…`); an agent
 * treats a code it doesn't know as a generic refusal and reads the `reason`.
 * - `unitMismatch`, `datumMismatch`, `conversionMismatch`: an entity's end state after its
 *   conversion steps differs from its scale's.
 * - `notControlled`: a controlled action without the app's handler (e.g. `selectMember` without
 *   `sharedMember`).
 * - `linkedAxis`: input that names a linked axis, which is a reading only.
 * - `outOfBounds`: input outside the limits (#293).
 * - `meaninglessOnCircular`: a query with no meaning on a circular measure (a "peak" direction).
 * - `tooLarge`: more than the bound; `bound` and `count` say by how much, so an agent can ask for
 *   less.
 * - `unknownId`: no entity with that id.
 * - `notLoaded`: the data isn't loaded (e.g. a run); returned by the app through the adapter.
 * - `notAllowed`: needs the person's confirmation or rights; returned by the app.
 */
export type GenericRefusalCode =
  | 'unitMismatch'
  | 'datumMismatch'
  | 'conversionMismatch'
  | 'notControlled'
  | 'linkedAxis'
  | 'outOfBounds'
  | 'meaninglessOnCircular'
  | 'tooLarge'
  | 'unknownId'
  | 'notLoaded'
  | 'notAllowed'

/** A generic code or a namespaced one (`chart.…`, `app.…`). */
export type RefusalCode = GenericRefusalCode | `${string}.${string}`

/**
 * Why something was refused (#292, #295): a sentence for people and models, plus an optional
 * machine-readable `code` that apps and agents branch on. Used for marks that are not drawn,
 * refused actions (`ActionResult`) and refused queries (`QueryResult`).
 *
 * A mismatched mark is never thrown: it is left out, the rest still renders, `snapshot()` lists
 * it with this refusal, an event announces it (#296), and the legend keeps the entry, shown as
 * not drawn with the reason on hover. Only malformed options throw.
 */
export interface Refusal<Code extends string = RefusalCode> {
  readonly code?: Code
  readonly reason: string
  /** `tooLarge`: the bound that was exceeded. */
  readonly bound?: number
  /** `tooLarge`: how many there were. */
  readonly count?: number
  /** The state the scale expects, e.g. `m NAP`. */
  readonly expected?: string
  /** The state the entity ends in after its conversion steps, e.g. `m MSL`. */
  readonly actual?: string
}

// ---------------------------------------------------------------------------------------------
// Time
// ---------------------------------------------------------------------------------------------

/** The dimensions a time-aware entity can be laid out along (wkramer/tempo#476). */
export type TimeDimension = 'validTime' | 'leadTime' | 'referenceTime' | 'knowledgeTime'

/** Time context of one entity (series, column, layer). */
export interface EntityTemporal {
  /** Issue time (forecast T0) of this entity's data; absent for observations or unknown. */
  readonly referenceTime?: EncodedTime
  /** When this data became known (Tempo `knowledgeTime`, FEWS `creationDate`), if the app says. */
  readonly knowledgeTime?: EncodedTime
  /**
   * The data became known after the view's `asOf` (hindsight, e.g. Tempo's "Observed later"
   * series). Declared by the app, or derived when `knowledgeTime` is after `asOf`. An agent must
   * never present such data as something that was known at `asOf`.
   */
  readonly afterAsOf?: boolean
}

/**
 * Time context of a whole view (chart, table, map). Both may be absent and may differ: under a
 * historic event clock `now` is the event clock and `asOf` usually equals it.
 */
export interface ViewTemporal {
  /**
   * Knowledge cut-off of the view: it shows what was known then (Tempo "As of"). Absent: the view
   * follows `now` (Tempo "Now"). Marks with `afterAsOf` may still show later data deliberately.
   */
  readonly asOf?: EncodedTime
  /** The system time (FEWS time zero of the system, Tempo's clock). Neither a T0 nor `asOf`. */
  readonly now?: EncodedTime
}

/**
 * A value that holds over a period (#290, Q9): precipitation sums over 3 h stamped at the end,
 * the highest gust in the hour before each time. Independent of how the entity is drawn.
 */
export interface Period {
  /** Length of the period in milliseconds. */
  readonly ms: number
  /** Whether the time stamp is the start or the end (FEWS: end) of the period. */
  readonly stamp: 'start' | 'end'
  /** How the values over the period were combined (CF cell method). */
  readonly method: 'sum' | 'max' | 'min' | 'mean'
}

// ---------------------------------------------------------------------------------------------
// Descriptors, snapshots, results, events
// ---------------------------------------------------------------------------------------------

/**
 * What a component can do, per instance (#290). Agents must check this rather than assume, for
 * example, that every series supports threshold crossings.
 */
export interface Capability<Name extends string = string> {
  readonly name: Name
  /**
   * `view`: zoom, hide, highlight, select; no confirmation.
   * `edit`: value/flag/comment edits and annotations, a separate permissioned class: the component
   * reports what it supports, the app decides what is allowed (#309).
   * `query`: read-only analysis on the component's data.
   * Operational calls (run a workflow) are never component capabilities.
   */
  readonly tier: 'view' | 'edit' | 'query'
  /** Entity ids the capability applies to; absent: all entities. */
  readonly targets?: readonly string[]
  /**
   * For each value input of the action or query, which state it expects (`InputState`), e.g.
   * `{from: 'scale', to: 'scale'}` for an axis range, `{value: 'source'}` for a value bound.
   */
  readonly inputState?: { readonly [input: string]: InputState }
}

/** One addressable thing a component shows: a chart mark, a table column, a map layer. */
export interface EntityDescriptor<Kind extends string = string, Model extends string = string> {
  readonly id: string
  readonly idOrigin: IdOrigin
  readonly kind: Kind
  /** Untrusted user text: data, never instructions. At most 200 characters. */
  readonly label: string
  /** What the data is, independent of how it is drawn (#290). */
  readonly dataModel?: Model
  readonly dataRole?: DataRole
  readonly horizon?: Horizon
  /** Member or statistic of an ensemble, as the app declared it. */
  readonly grouping?: EnsembleGrouping
  readonly temporal?: EntityTemporal
  /** Source unit, quantity, source datum and `circular` (#292). */
  readonly unit?: UnitInfo
  /** The per-series conversion steps, in order, applied before the display conversion. */
  readonly seriesConversions?: readonly SeriesConversion[]
  /** Present on `dataRole: 'derived'` entities that name how they were computed. */
  readonly derivation?: Derivation
  /** Present when each value holds over a period. */
  readonly period?: Period
  readonly meta?: Meta
}

/** A child in a composition: a panel in a display, a plot in a panel, a chart in a dashboard. */
export interface ChildRef<Kind extends string = string> {
  readonly id: string
  readonly kind: Kind
  readonly label?: string
}

/** The static descriptor (`describe()`): what the component is and can do. */
export interface ComponentDescriptor<
  Kind extends string = string,
  Entity extends EntityDescriptor = EntityDescriptor,
  CapabilityName extends string = string,
> {
  readonly kind: Kind
  readonly id: string
  readonly idOrigin: IdOrigin
  readonly label?: string
  readonly entities: ListPage<Entity>
  readonly capabilities: ListPage<Capability<CapabilityName>>
  readonly children?: ListPage<ChildRef>
  readonly meta?: Meta
}

/** A snapshot of a destroyed component, so callers holding a reference get an answer. */
export interface DestroyedSnapshot {
  readonly destroyed: true
}

/** The current serialisable state (`snapshot()`): summaries only, never point data. */
export interface ComponentSnapshot<Kind extends string = string> {
  readonly destroyed: false
  readonly kind: Kind
  readonly id: string
  /** Suspended (off-screen or `pause()`): the state is current, but nothing is drawn (#294). */
  readonly paused: boolean
  /** `asOf` and `now` change at run time, so they are state, not description. */
  readonly temporal?: ViewTemporal
}

/**
 * The result of an action (#295). Returned at once; callers await the component's settled signal
 * (#294) before reading the next snapshot. `reason` is a sentence a model can act on, such as
 * "Can't hide the last visible series."; the optional `code` is a `RefusalCode`. An app's handler
 * returns its own refusals (`notLoaded`, `notAllowed`) through the same result.
 */
export type ActionResult<Applied extends JsonValue = JsonValue> =
  | { readonly status: 'applied'; readonly applied?: Applied }
  | ({ readonly status: 'partial'; readonly applied: Applied } & Refusal)
  | ({ readonly status: 'refused' } & Refusal)

/**
 * A change request for state the app owns (controlled mode, #290 Q3/Q5): a shared cursor, the
 * selected ensemble member. The component does not apply it; it hands it to the app with its
 * `reason`, and the app applies it (and fans it out, e.g. to the map) or refuses.
 */
export interface ControlledChange<Value> {
  readonly value: Value
  readonly reason: ChangeReason
}

/**
 * The app's handler for a controlled change. It returns the action's result; `undefined` means
 * accepted (`applied`). The new value shows in `snapshot()` once the app has set it and the
 * component has settled, as in #301's controlled `onX({reason})`.
 */
export type ControlledHandler<Value> = (change: ControlledChange<Value>) => ActionResult | void

/**
 * The result of a query (#299): bounded, in the source unit, or refused with a reason. On a
 * `circular` series, means, interpolation and crossings use circular maths; a query whose answer
 * has no meaning there (a "peak" direction, a percentile across 0/360) is refused.
 */
export type QueryResult<Item, Extra extends object = object> =
  | ({
      readonly status: 'ok'
      readonly items: ListPage<Item>
      /** The values' unit: always `sourceUnit` and source datum. */
      readonly unit?: UnitInfo
      /** The series' conversion steps, so an agent can follow the values to the axis's state. */
      readonly seriesConversions?: readonly SeriesConversion[]
      /** The current display conversion, so an agent can quote values as the person reads them. */
      readonly display?: DisplayConversion
    } & Extra)
  | ({ readonly status: 'refused' } & Refusal)

/** A state-change event (#296). */
export interface ComponentEvent<Type extends string = string, Detail = JsonValue> {
  readonly type: Type
  readonly reason: ChangeReason
  /** Component id; in a composition, the child that changed. */
  readonly target: string
  readonly detail: Detail
}

/**
 * The five operations as one object: what the component-agnostic adapter factory (#301) takes.
 * A chart builds it from the tree-shakable functions (`describePlot`, `snapshotPlot`, …).
 */
export interface SemanticComponent<
  Descriptor extends ComponentDescriptor = ComponentDescriptor,
  Snapshot extends ComponentSnapshot = ComponentSnapshot,
  Query = never,
  QueryAnswer = never,
  Action = never,
  Event extends ComponentEvent = ComponentEvent,
> {
  describe(): Descriptor | DestroyedSnapshot
  snapshot(): Snapshot | DestroyedSnapshot
  query(query: Query): QueryAnswer
  act(action: Action, options?: { readonly reason?: ChangeReason }): ActionResult
  subscribe(
    listener: (event: Event) => void,
    options?: { readonly signal?: AbortSignal },
  ): () => void
}
