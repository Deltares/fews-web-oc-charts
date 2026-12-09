// Agent-native component contract: typed draft (#290). Type-only: this module has no runtime code
// and is not exported from `src/v5.ts` or `src/index.ts` yet; #293 exports it with the first
// implementation. The design and its rationale are in `docs/agent-contract.md`.
//
// Part 1 holds the generic types every semantic data component shares (charts here; tables, the
// map and navigators in wkramer/tempo#476, which imports and extends them). They name nothing
// chart-specific. Part 2 extends them for v5 plots and composite displays.
//
// Nothing here depends on `@ui-sdk/*` (#301 adapts it on top).

import type { DomainChangeSource } from '../core/runtime.js'
import type { BrushSelectionMode } from '../plot/plugins/brush/brush.js'
import type { LegendActionSource, LegendVisibility } from '../plot/plugins/legend/legend.js'
import type { ScaleKind } from '../scales/scale.js'

// ---------------------------------------------------------------------------------------------
// Part 1 · Generic component contract (no chart-specific fields)
// ---------------------------------------------------------------------------------------------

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
 * FEWS the PI header identity.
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
 * Where an id came from. Agents should prefer `app` ids: `generated` ids (such as `mark-3`) are
 * not stable across reloads or `setConfig` (#291).
 */
export type IdOrigin = 'app' | 'generated'

/**
 * Units (#292). A component never converts: `unit` is the unit of the values it holds and draws.
 * The rest is declared by the app for information and reported as given.
 */
export interface UnitInfo {
  /** Unit of the stored and drawn values, e.g. `°C`, `m`, `m³/s`; `null` when dimensionless or unknown. */
  readonly unit: string | null
  /** Unit at the data's source before the app converted it, e.g. SI `K`. */
  readonly sourceUnit?: string
  /** What is measured, e.g. `temperature`, `height`, `speed`. */
  readonly quantity?: string
  /** Reference level for heights, e.g. `NAP`. */
  readonly datum?: string
  /** `value = source * scale + offset`, as the app applied it. Absent: no conversion declared. */
  readonly conversion?: { readonly scale: number; readonly offset: number }
  /** Who chose the unit: the person (`user`), the app's default (`app`) or configuration. */
  readonly origin?: 'user' | 'app' | 'configured'
}

/** The dimensions a time-aware entity can be laid out along (wkramer/tempo#476). */
export type TimeDimension = 'validTime' | 'leadTime' | 'referenceTime' | 'knowledgeTime'

/** Time context of one entity (series, column, layer). */
export interface EntityTemporal {
  /** Issue time (forecast T0) of this entity's data; absent for observations or unknown. */
  readonly referenceTime?: EncodedTime
  /** When this data became known (Tempo `knowledgeTime`, FEWS creation time), if the app says. */
  readonly knowledgeTime?: EncodedTime
}

/**
 * What a component can do, per instance (#290). Agents must check this rather than assume, for
 * example, that every series supports threshold crossings.
 */
export interface Capability<Name extends string = string> {
  readonly name: Name
  /**
   * `view`: zoom, hide, highlight, select; no confirmation.
   * `edit`: value/flag/comment edits; the component proposes, the app authorises (#309).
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

/** The result of a query (#299): bounded, with units in the values, or refused with a reason. */
export type QueryResult<Item, Extra extends object = object> =
  | ({
      readonly status: 'ok'
      readonly items: ListPage<Item>
      readonly unit?: UnitInfo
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

// ---------------------------------------------------------------------------------------------
// Part 2 · Chart extension (v5 plots and composite displays)
// ---------------------------------------------------------------------------------------------

/**
 * The first chart data models (#290, Web OC input). Later: `distribution`, `matrix` (heatmap),
 * `pairedValues` (#293).
 */
export type ChartDataModel = 'timeSeries' | 'ensemble' | 'verticalProfile' | 'scatter'

/** The v5 mark factories, i.e. how an entity is drawn. */
export type ChartMarkKind =
  | 'line'
  | 'series'
  | 'band'
  | 'bar'
  | 'stackedArea'
  | 'histogram'
  | 'ensemble'
  | 'heatmap'
  | 'rule'
  | 'text'
  | 'arrows'
  | 'direction'
  | 'progress'

/**
 * Optional semantic keys that #291–#293 add to mark options (`line`, `series`, `ensemble`, `bar`,
 * …). All are carried for `describe()`/`snapshot()` only and never change rendering.
 */
export interface MarkSemanticOptions {
  /** Overrides the inferred data model, e.g. `timeSeries` for an ensemble of one member. */
  dataModel?: ChartDataModel
  dataRole?: DataRole
  horizon?: Horizon
  /** Forecast T0 of this mark's data, epoch ms (#293: per series, not per chart). */
  referenceTime?: number
  knowledgeTime?: number
  /** The app's unit declaration; `unit` must match the values given to the store (#292). */
  unit?: UnitInfo
  meta?: Meta
}

/** Recurring or absolute validity of a threshold. Descriptive only: not rendered (#293). */
export type ThresholdValidity =
  | { readonly start: number; readonly end: number }
  | { readonly months: readonly number[] }

/** Optional `threshold` description on `rule()` marks (#293). */
export interface ThresholdOptions {
  label: string
  /** Ordinal; higher is more severe. The official meaning stays in the app. */
  severity?: number
  /** How a value meets the threshold; queries honour it (#299, #300). */
  comparison: '>=' | '<=' | '>' | '<'
  /** Mark ids the threshold applies to; absent: every mark on the rule's scale. */
  appliesTo?: readonly string[]
  /** `months` are 1–12; the app maps e.g. Tempo's bitmask. */
  validity?: ThresholdValidity
  meta?: Meta
}

/** A threshold as described: the rule's options plus its encoded validity. */
export interface ThresholdDescriptor {
  readonly label: string
  readonly severity?: number
  readonly comparison: ThresholdOptions['comparison']
  readonly appliesTo?: readonly string[]
  readonly validity?:
    | { readonly start: EncodedTime; readonly end: EncodedTime }
    | { readonly months: readonly number[] }
  readonly meta?: Meta
}

/**
 * A legend layer or part inside a mark: ensemble `members`/`spread`/`median`/`mean`/`control`,
 * a stacked bar's layer. `id` is the legend entry id (`<markId>::layer:<part>`).
 */
export interface MarkLayerDescriptor {
  readonly id: string
  readonly part: string
  readonly label: string
}

/** One mark in a plot: the chart's addressing unit (#291). */
export interface MarkDescriptor extends EntityDescriptor<'mark', ChartDataModel> {
  readonly mark: ChartMarkKind
  /** Local scale names, e.g. `{ x: 't', y: 'y' }`. */
  readonly scales: { readonly [role: string]: string }
  readonly layers?: ListPage<MarkLayerDescriptor>
  /** Present on `rule()` marks the app declared as thresholds. */
  readonly threshold?: ThresholdDescriptor
  /** Present for the ensemble data model. */
  readonly ensemble?: {
    readonly memberCount: number
    readonly members: ListPage<{ readonly id: string; readonly label: string }>
    readonly quantileMethod: 'r6' | 'r7'
  }
}

/** The meaning of a plot's time axis; per-series `referenceTime` is on the marks. */
export interface ChartTemporal {
  /** Local name of the time scale. */
  readonly scale: string
  /** Absent: not declared by the app. */
  readonly dimension?: TimeDimension
  readonly timeZone: string
}

export interface AxisDescriptor {
  /** `axis.id`; axes without one are described but cannot be addressed. */
  readonly id?: string
  readonly scale: string
  readonly position: 'top' | 'right' | 'bottom' | 'left' | 'angular' | 'radial'
  readonly label: string
}

export interface ScaleDescriptor {
  /** Local name in this plot. */
  readonly name: string
  readonly kind: ScaleKind
  readonly direction?: 'x' | 'y'
  /** Identity of a scale shared between plots, the same in every plot of a display (#297). */
  readonly sharedId?: string
}

export type ChartActionName =
  | 'setTimeRange'
  | 'setAxisRange'
  | 'resetView'
  | 'setSeriesVisibility'
  | 'showThresholds'
  | 'setCursor'
  | 'setSelection'
  | 'highlightInterval'
  | 'highlightPoint'

export type ChartQueryName =
  | 'summary'
  | 'findPeaks'
  | 'findThresholdCrossings'
  | 'missingIntervals'
  | 'subset'
  | 'ensemblePercentiles'
  | 'memberPeaks'
  | 'exceedance'

export interface PlotDescriptor extends ComponentDescriptor<
  'plot',
  MarkDescriptor,
  ChartActionName | ChartQueryName
> {
  readonly coordinates: 'cartesian' | 'polar' | 'skewT'
  readonly title?: string
  readonly scales: ListPage<ScaleDescriptor>
  readonly axes: ListPage<AxisDescriptor>
  readonly temporal?: ChartTemporal
}

/** A domain after JSON encoding: by scale kind. */
export type EncodedDomain =
  | { readonly type: 'time'; readonly from: EncodedTime; readonly to: EncodedTime }
  | { readonly type: 'numeric'; readonly from: JsonNumber; readonly to: JsonNumber }
  | { readonly type: 'band'; readonly values: ListPage<string> }

/** A single scale value after JSON encoding. */
export type EncodedValue =
  | { readonly type: 'time'; readonly value: EncodedTime }
  | { readonly type: 'numeric'; readonly value: JsonNumber }
  | { readonly type: 'band'; readonly value: string }

export interface ScaleState {
  readonly name: string
  readonly domain: EncodedDomain
  /** Domain of all data on the scale, for "how much is out of view". */
  readonly fullDomain?: EncodedDomain
  /** Set explicitly (zoom, API) rather than autoscaled. */
  readonly explicit: boolean
  readonly following: boolean
  readonly unit?: UnitInfo
}

export interface MarkState {
  readonly id: string
  readonly label: string
  readonly visibility: LegendVisibility
  readonly unit?: UnitInfo
  readonly layers?: ListPage<{ readonly id: string; readonly visibility: LegendVisibility }>
}

export interface ThresholdState {
  /** The rule mark's id. */
  readonly id: string
  readonly label: string
  readonly value: JsonNumber
  readonly unit?: UnitInfo
  readonly visibility: LegendVisibility
}

export interface PlotSnapshot extends ComponentSnapshot<'plot'> {
  readonly scales: ListPage<ScaleState>
  readonly marks: ListPage<MarkState>
  readonly thresholds: ListPage<ThresholdState>
  readonly pointer: {
    readonly active: boolean
    readonly values: readonly { readonly scale: string; readonly value: EncodedValue }[]
  }
  /** Cursor at a value, e.g. `crossSectionSelect`. */
  readonly cursor?: { readonly scale: string; readonly value: EncodedValue }
  readonly selection?: {
    readonly mode: BrushSelectionMode
    readonly ranges: readonly { readonly scale: string; readonly range: EncodedDomain }[]
  }
}

/** Where an action applies inside a display; a plain plot ignores `panel` and `plot`. */
export interface ChartTarget {
  readonly panel?: string
  readonly plot?: string
}

/** Times and values are given as epoch ms / numbers in the drawn `unit`, or ISO strings. */
export type ChartAction = ChartTarget &
  (
    | {
        readonly type: 'setTimeRange'
        readonly from: number | string
        readonly to: number | string
      }
    | {
        readonly type: 'setAxisRange'
        /** Scale name, or `axis.id`. */
        readonly axis: string
        readonly from: number | string
        readonly to: number | string
      }
    | { readonly type: 'resetView'; readonly axis?: string }
    | {
        readonly type: 'setSeriesVisibility'
        /** Mark id or legend layer id. */
        readonly ids: readonly string[]
        readonly visible: boolean
      }
    | {
        readonly type: 'showThresholds'
        readonly visible: boolean
        readonly ids?: readonly string[]
      }
    | { readonly type: 'setCursor'; readonly value: number | string }
    | {
        readonly type: 'setSelection'
        readonly from: number | string
        readonly to: number | string
      }
    | {
        readonly type: 'highlightInterval'
        readonly from: number | string
        readonly to: number | string
      }
    | { readonly type: 'highlightPoint'; readonly mark: string; readonly at: number | string }
  )

/** A time interval for a query; absent ends mean the data's own. */
export interface QueryInterval {
  readonly from?: number | string
  readonly to?: number | string
}

export type ChartQuery = ChartTarget &
  (
    | { readonly type: 'summary'; readonly mark: string; readonly interval?: QueryInterval }
    | {
        readonly type: 'findPeaks'
        readonly mark: string
        readonly interval?: QueryInterval
        /** Default 10, max 100. */
        readonly topN?: number
      }
    | {
        readonly type: 'findThresholdCrossings'
        readonly mark: string
        /** Rule mark id with a `threshold`. */
        readonly threshold: string
        readonly interval?: QueryInterval
      }
    | {
        readonly type: 'missingIntervals'
        readonly mark: string
        /** Expected step in ms; inferred and reported when absent. */
        readonly step?: number
      }
    | { readonly type: 'subset'; readonly mark: string; readonly interval: QueryInterval }
    | {
        readonly type: 'ensemblePercentiles'
        readonly mark: string
        readonly probabilities: readonly number[]
        readonly at?: number | string
        readonly interval?: QueryInterval
      }
    | { readonly type: 'memberPeaks'; readonly mark: string; readonly interval?: QueryInterval }
    | {
        readonly type: 'exceedance'
        readonly mark: string
        readonly threshold: string
        readonly interval?: QueryInterval
      }
  )

/** What a drawn series is relative to the stored data (#298). */
export interface TransformInfo {
  readonly kind: 'original' | 'downsampled' | 'evicted' | 'aggregated'
  /** Declared by the app for aggregation, e.g. `sum` over 3 h. */
  readonly method?: string
}

/** One point in a query answer: time and value, encoded. */
export interface QueryPoint {
  readonly time: EncodedTime
  readonly value: JsonNumber
  readonly member?: string
}

export type ChartQueryResult = QueryResult<
  QueryPoint,
  { readonly mark: string; readonly transform: TransformInfo }
>

export type ChartEventType = 'viewport' | 'selection' | 'visibility' | 'data'

/** A chart event: the generic event plus the existing `source` fields of v5. */
export interface ChartEvent extends ComponentEvent<ChartEventType, JsonValue> {
  readonly source?: DomainChangeSource | LegendActionSource
}

export type PlotComponent = SemanticComponent<
  PlotDescriptor,
  PlotSnapshot,
  ChartQuery,
  ChartQueryResult,
  ChartAction,
  ChartEvent
>

// Composite displays (#297): display → panel → plot(s) → mark.

/** A panel: one entity of a display, holding one or more plots. */
export interface PanelDescriptor extends EntityDescriptor<'panel'> {
  /** One or more plots: Tempo's panel can hold a strip plot below the main one. */
  readonly plots: ListPage<PlotDescriptor>
}

/** A display's entities are its panels; marks are addressed as panel → plot → mark. */
export interface DisplayDescriptor extends ComponentDescriptor<
  'display',
  PanelDescriptor,
  ChartActionName | ChartQueryName
> {
  /** Shared handles across panels, by shared identity. */
  readonly shared: {
    readonly scales: ListPage<{ readonly sharedId: string; readonly kind: ScaleKind }>
    readonly pointer: boolean
    readonly selection: boolean
    readonly aligned: boolean
  }
  readonly temporal?: ChartTemporal
}

export interface DisplaySnapshot extends ComponentSnapshot<'display'> {
  readonly panels: ListPage<{ readonly id: string; readonly plots: ListPage<PlotSnapshot> }>
  readonly shared: {
    readonly scales: ListPage<{ readonly sharedId: string; readonly domain: EncodedDomain }>
  }
}
