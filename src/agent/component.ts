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
 * Where an id came from (#291). Agents should prefer `app` ids: `generated` ids (such as
 * `mark-3`) are not stable across reloads or `setConfig`. A component never generates an id
 * without reporting `generated`. Some ids are always `app` (plots and panels, see `./chart.ts`).
 */
export type IdOrigin = 'app' | 'generated'

// ---------------------------------------------------------------------------------------------
// Units and datums (#292): stored values stay in the source unit; conversion is presentation only
// ---------------------------------------------------------------------------------------------

/**
 * What the stored values are measured in (#292). Stored values, query results and agent input
 * (by default) are in `sourceUnit` against the source `datum`. A component never converts stored
 * data; it converts only what people read (`DisplayConversion`, `DatumShift`).
 */
export interface UnitInfo {
  /** Unit of the stored values, e.g. SI `K`, `m`, `m s-1`; `null` when dimensionless or unknown. */
  readonly sourceUnit: string | null
  /** What is measured, e.g. `temperature`, `height`, `speed`. */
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
}

/**
 * The presentation conversion of an axis, column or layer (#292):
 * `display = source × scale + offset`, shown with `digits` decimals in `unit`. Affine only. It is
 * applied wherever people read values; the stored values are untouched. The app changes it with
 * `update()`; it is not an agent action.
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
 * A datum shift for one series, reference line or linked reading (#292):
 * `value in to = value in from + offset`, with `offset` in `sourceUnit`. Per series, because the
 * offset depends on the place (FEWS `convertDatum` adds each location's z). Applied before the
 * display conversion; presentation only.
 */
export interface DatumShift {
  readonly from: string
  readonly to: string
  readonly offset: number
}

/**
 * The unit of values an agent passes in (#295). `source` (default): `sourceUnit` and source
 * datum, the same values `snapshot()` and queries report. `display`: the current display unit;
 * the component undoes the display conversion first, then the datum shift.
 */
export type InputUnit = 'source' | 'display'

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
  readonly temporal?: EntityTemporal
  /** Source unit, quantity and source datum (#292). */
  readonly unit?: UnitInfo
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
 * "Can't hide the last visible series."
 */
export type ActionResult<Applied extends JsonValue = JsonValue> =
  | { readonly status: 'applied'; readonly applied?: Applied }
  | { readonly status: 'partial'; readonly applied: Applied; readonly reason: string }
  | { readonly status: 'refused'; readonly reason: string }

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

/** The result of a query (#299): bounded, in the source unit, or refused with a reason. */
export type QueryResult<Item, Extra extends object = object> =
  | ({
      readonly status: 'ok'
      readonly items: ListPage<Item>
      /** The values' unit: always `sourceUnit` and source datum. */
      readonly unit?: UnitInfo
      /** The current display conversion, so an agent can quote values as the person reads them. */
      readonly display?: DisplayConversion
    } & Extra)
  | { readonly status: 'refused'; readonly reason: string }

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
