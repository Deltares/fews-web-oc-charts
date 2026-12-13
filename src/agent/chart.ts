// Agent-native component contract, chart extension: typed draft (#290). Type-only: this module
// has no runtime code and is not exported from `src/v5.ts` or `src/index.ts` yet; #293 exports it
// with the first implementation. The design and its rationale are in `docs/agent-contract.md`.
//
// It extends the generic contract in `./component.ts` for v5 plots and composite displays, and
// may import v5 types. The `…Options` interfaces below are proposed additions to v5 options
// (plots, scales, axes, marks, shared handles); the rest describes what the five operations
// return.
//
// Nothing here depends on `@ui-sdk/*` (#301 adapts it on top).

import type { DomainChangeSource } from '../core/runtime.js'
import type { BrushSelectionMode } from '../plot/plugins/brush/brush.js'
import type { LegendActionSource, LegendVisibility } from '../plot/plugins/legend/legend.js'
import type { ScaleKind } from '../scales/scale.js'
import type { SharedClock } from '../sync/shared-clock.js'
import type {
  Circular,
  ComponentDescriptor,
  ComponentEvent,
  ComponentSnapshot,
  ControlledHandler,
  DataRole,
  DatumShift,
  Derivation,
  DisplayConversion,
  EncodedTime,
  EntityDescriptor,
  Horizon,
  InputUnit,
  JsonNumber,
  JsonValue,
  ListPage,
  Meta,
  Period,
  QueryResult,
  GenericRefusalCode,
  Refusal,
  SemanticComponent,
  SeriesConversion,
  TimeDimension,
  UnitInfo,
} from './component.js'

// ---------------------------------------------------------------------------------------------
// Proposed option additions (#291–#297)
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
 * New `PlotOptions` keys (#291, #293, #297). The plot `id` is given by the app: the library never
 * generates one. It is optional, so plots that never use the contract keep working, but
 * `describePlot` and displays **throw** on a plot without one (a programming error). In a display
 * it is unique across panels, e.g. `${panel.id}` for the main plot and `${panel.id}/strip` for a
 * strip below it.
 */
export interface PlotContractOptions {
  id?: string
  temporal?: {
    /** Knowledge cut-off of the view, epoch ms. Absent: the view follows `now`. */
    asOf?: number
    /**
     * System time: the single source of "now", and what the current-time line draws. The
     * `currentTime` plugin's clock is a fallback only while this is unset, so an event clock never
     * shows wall-clock time.
     */
    now?: number | SharedClock
  }
}

/**
 * A scale's unit (#292): the state every mark on it ends in after its `seriesConversions`, plus
 * the display conversion that axes bound to it (unless they carry their own `presentation`), the
 * tooltip, the crosshair, the legend and threshold labels apply. Ticks, nice domains and
 * autoscale padding are computed in display space. The conversion is linear only; on a `log`
 * scale only a factor is allowed (an `offset` throws as a malformed option). The app changes
 * `display` with `update()`: no store is rebuilt and the zoom domain is kept.
 */
export interface ScaleUnitOptions {
  /**
   * Unit of the scale's domain: the marks' source unit, or the unit their last conversion step
   * ends in. A mark that ends in another unit is refused (`unitMismatch`).
   */
  source: string | null
  quantity?: string
  /** Datum of the scale's domain: every mark on it ends up in this datum, or is refused. */
  datum?: string
  difference?: boolean
  /**
   * A circular scale (direction): wrapped autoscale, circular tooltip interpolation. A line is
   * split where consecutive values differ by more than half the period: drawn to the edge and
   * continued from the opposite edge, without a gap (NaN still breaks it). Later alpha.
   */
  circular?: Circular
  display?: DisplayConversion
}

/** New scale option keys: carried for describe/snapshot except `unit.display` (#292, #293). */
export interface ScaleContractOptions {
  /** Meaning of a time scale (Q7). Never rendered. Absent: unknown, not `validTime`. */
  dimension?: TimeDimension
  unit?: ScaleUnitOptions
}

/**
 * A linked reading of an axis's scale (#292, from #312): the left axis in m NAP, the right axis
 * in m LAT or ft LAT over the **same** scale. Ticks are computed in this axis's display space.
 * The axis has no domain of its own: zoom, pan, reset and autoscale act on the shared scale.
 *
 * A linked axis that only changes the unit is always valid. One with a `datum` shift is valid
 * only when every mark bound to the scale has the same location-dependent conversion steps
 * (`datum`, `area`, any step with `locationDependent`): in practice, one place. Otherwise the
 * linked axis is refused (`chart.linkedAxisLocations`), because e.g. LAT lies 0.9–2.5 m below NAP
 * depending on location. Its display conversion is linear only, like the scale's.
 */
export interface AxisPresentation {
  display: DisplayConversion
  /** From the scale's datum to this axis's datum, offset in the scale's unit. */
  datum?: DatumShift
}

/** New `AxisOptions` key. An axis without it is a primary axis and reads the scale's `display`. */
export interface AxisContractOptions {
  presentation?: AxisPresentation
}

/**
 * New key on `tooltip` and `crosshair` options: which axis conversion their read-outs use.
 * Default: the primary axis of each scale. `all`: every linked reading. `{axis}`: one `axis.id`.
 */
export interface ReadoutContractOptions {
  readoutAxis?: 'primary' | 'all' | { axis: string }
}

/**
 * A mark's unit (#292). Read by the library: the conversion steps change where the mark is drawn,
 * and the end state decides whether the mark may sit on its scale. Stored values are never
 * converted. After its `seriesConversions` the mark must end in the scale's `source` unit,
 * `datum` and `circular` state; a mismatched mark is not drawn and is listed in `snapshot()` with
 * a `Refusal`, never drawn in another unit or datum. Malformed steps (non-finite or zero `scale`)
 * throw.
 */
export interface MarkUnitOptions {
  /** Unit of the stored values. Without steps it must equal the scale's `unit.source`. */
  source: string | null
  quantity?: string
  difference?: boolean
  /** Source datum: the datum the stored values are in. */
  datum?: string
  /**
   * Ordered per-series steps, applied before the axis conversion, e.g.
   * `[{kind: 'datum', scale: 1, offset: 1.83, from: 'gauge', to: 'NAP'}]`. Replaces the former
   * separate `datum: {from, to, offset}` shift.
   */
  seriesConversions?: readonly SeriesConversion[]
  /** Direction series: `{period: 360}`. Must match the scale's `circular`. */
  circular?: Circular
}

/**
 * The `semantics` key that #291–#293 add to mark options (`line`, `series`, `ensemble`, `bar`,
 * `rule`, …). Carried for `describe()`/`snapshot()` only: **no renderer reads it**, which a test
 * can check. Units are not here, because they change what is drawn (`MarkUnitOptions`).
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
  meta?: Meta
}

/** The proposed contract keys on every mark's options. */
export interface MarkContractOptions {
  unit?: MarkUnitOptions
  semantics?: MarkSemanticOptions
}

/** Recurring or absolute validity of a threshold. Descriptive only: not rendered (#293). */
export type ThresholdValidity =
  | { readonly start: number; readonly end: number }
  | { readonly months: readonly number[] }

/**
 * Optional `threshold` description on `rule()` marks (#293). The rule's `value` is in the source
 * unit against the source datum, like a series, and converts like one.
 */
export interface ThresholdOptions {
  label: string
  /** An official warning level, or a classification of the same severity (tempo #478). */
  kind?: 'warning' | 'class'
  /** Ordinal; higher is more severe. The official meaning stays in the app. */
  severity?: number
  /** How a value meets the threshold; queries honour it (#299, #300). */
  comparison: '>=' | '<=' | '>' | '<'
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
 * Optional `reference` description on `rule()` marks (#293, from #312): a line that is not a
 * threshold, such as a datum level ("LAT = −2.70 m NAP"), MHW or MSL. The value is in the source
 * unit against the source datum; the line's own datum and place go in `meta`. It converts like a
 * series and is refused on a mismatched axis like one. A rule has `threshold` or `reference`, not
 * both.
 */
export interface ReferenceOptions {
  label: string
  kind: 'datum' | 'level' | (string & {})
  meta?: Meta
}

/**
 * New `rule()` keys (#293): the descriptions above, plus a drawn label that stays visible when
 * zooming (anchored to the plot edge, not to a time). The rule's `label` is its legend label
 * (`LAT`); the drawn text is the separate `text` template.
 */
export interface RuleContractOptions {
  threshold?: ThresholdOptions
  reference?: ReferenceOptions
  /**
   * Drawn text, filled at display time so it follows unit changes, e.g.
   * `'LAT = {value} {unit}'`. Placeholders: `{label}`, `{value}` (in the primary axis's display
   * unit, with its `digits`), `{unit}` (that display unit), `{datum}` (the scale's datum).
   * Replaces `showLabel`: no `text`, no drawn label.
   */
  text?: string
  /** Edge the drawn text is anchored to. Default `'end'`. */
  textAnchor?: 'start' | 'end'
}

/** A cursor value: a time on a time scale (epoch ms), else a number in the scale's source unit. */
export interface CursorValue {
  readonly value: number
}

/**
 * Options of the proposed `sharedCursor()` handle (#297), next to `sharedSelection`. Each
 * plot's `crossSectionSelect` binds to it, so a display-level `setCursor` has one target. With
 * `onChange` it is **controlled**: user drags and agent actions become change requests with a
 * `reason`, and the app applies them with `cursor.set(value)` and fans them out (e.g. to the
 * map's valid time). Without it, the handle applies changes itself. The hover pointer
 * (`sharedPointer`) stays separate.
 */
export interface SharedCursorOptions {
  onChange?: ControlledHandler<CursorValue>
}

/**
 * An ensemble member by the member number stored with the data (FEWS `ensembleMemberIndex`, Tempo
 * `EnsembleSeries.members`), the only member number agents see. Never the member's position in
 * the store (planned rename: `EnsembleMember.index` → `position`). The app keeps the numbers
 * stable across runs (e.g. ENS 0 = control, 1–50).
 */
export interface EnsembleMemberKey {
  readonly memberIndex: number
}

/** The selected scenario: one picked member and a toggled group (Tempo `sharedMember`). */
export interface MemberSelection {
  readonly member: EnsembleMemberKey | null
  readonly group: readonly EnsembleMemberKey[]
}

/**
 * Options of the proposed `sharedMember()` handle (#295, #297). Which member is selected is app
 * state (in Web OC also the map's WMS ensemble member), so `selectMember` is a controlled action:
 * it reaches `onChange` with its `reason`, and the app applies it with `member.set(selection)`.
 * Ensemble marks bound to the handle draw the picked member as their `control` part. Without
 * `onChange`, `selectMember` is refused.
 */
export interface SharedMemberOptions {
  onChange?: ControlledHandler<MemberSelection>
}

// ---------------------------------------------------------------------------------------------
// describe()
// ---------------------------------------------------------------------------------------------

/** A threshold as described: the rule's options, with `appliesTo` resolved. */
export interface ThresholdDescriptor {
  readonly label: string
  readonly kind?: ThresholdOptions['kind']
  readonly severity?: number
  readonly comparison: ThresholdOptions['comparison']
  /** Resolved mark ids: the app's list, or the inferred one. */
  readonly appliesTo: readonly string[]
  /** True when the app gave no `appliesTo`, so the list is the library's guess. */
  readonly appliesToInferred: boolean
  readonly validity?:
    | { readonly start: EncodedTime; readonly end: EncodedTime }
    | { readonly months: readonly number[] }
  readonly meta?: Meta
}

export interface ReferenceDescriptor {
  readonly label: string
  readonly kind: string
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

/** An ensemble member as reported: by `memberIndex`, never by store position. */
export interface EnsembleMemberRef {
  /**
   * The member number stored with the data (`EnsembleMemberMetadata.memberIndex`); `null` when the
   * app gave none, and then the member can't be addressed on its own.
   */
  readonly memberIndex: number | null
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
  /** Present on `rule()` marks the app declared as reference lines. */
  readonly reference?: ReferenceDescriptor
  /** `rule()` marks: the drawn-text template (`RuleContractOptions.text`), unfilled. */
  readonly text?: string
  /** Present for the ensemble data model. */
  readonly ensemble?: {
    readonly memberCount: number
    readonly members: ListPage<EnsembleMemberRef>
    readonly quantileMethod: 'r6' | 'r7'
  }
}

export interface AxisDescriptor {
  /** `axis.id`; axes without one are described but cannot be addressed. */
  readonly id?: string
  readonly scale: string
  readonly position: 'top' | 'right' | 'bottom' | 'left' | 'angular' | 'radial'
  readonly label: string
  /** A linked axis carries its own presentation over the scale; it has no domain of its own. */
  readonly linked: boolean
}

export interface ScaleDescriptor {
  /** Local name in this plot. */
  readonly name: string
  readonly kind: ScaleKind
  readonly direction?: 'x' | 'y'
  /** Identity of a scale shared between plots, the same in every plot of a display (#297). */
  readonly sharedId?: string
  /** Time scales: the axis meaning (Q7); absent: not declared. */
  readonly dimension?: TimeDimension
  /** Time scales: the zone ticks and `EncodedTime.iso` use. */
  readonly timeZone?: string
  /** Source unit, quantity and datum of the scale's domain. */
  readonly unit?: UnitInfo
}

export type ChartActionName =
  | 'setTimeRange'
  | 'setAxisRange'
  | 'resetView'
  | 'setSeriesVisibility'
  | 'showThresholds'
  | 'setCursor'
  | 'setSelection'
  | 'selectMember'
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
  /** Plot ids are always given by the app (`PlotContractOptions.id`). */
  readonly idOrigin: 'app'
  readonly coordinates: 'cartesian' | 'polar' | 'skewT'
  readonly title?: string
  readonly scales: ListPage<ScaleDescriptor>
  readonly axes: ListPage<AxisDescriptor>
  /** Local name of the plot's time scale, if it has one. */
  readonly timeScale?: string
}

// ---------------------------------------------------------------------------------------------
// snapshot()
// ---------------------------------------------------------------------------------------------

/**
 * A domain after JSON encoding: by scale kind. Numeric domains are in the scale's state: the
 * marks' unit and datum after their conversion steps, before the display conversion.
 */
export type EncodedDomain =
  | { readonly type: 'time'; readonly from: EncodedTime; readonly to: EncodedTime }
  | {
      readonly type: 'numeric'
      readonly from: JsonNumber
      readonly to: JsonNumber
      /**
       * Circular scales: the domain runs across the period's end, e.g. 300–60° centred on north.
       * Both ends are normalised to [0, period). Never a bare `from > to`, which reads as an
       * inverted axis. Later alpha.
       */
      readonly wrapped?: true
    }
  | { readonly type: 'band'; readonly values: ListPage<string> }

/** A single scale value after JSON encoding. */
export type EncodedValue =
  | { readonly type: 'time'; readonly value: EncodedTime }
  | { readonly type: 'numeric'; readonly value: JsonNumber }
  | { readonly type: 'band'; readonly value: string }

/** The display conversion in force, with the domain as people read it. */
export interface DisplayState extends DisplayConversion {
  readonly domain: { readonly from: JsonNumber; readonly to: JsonNumber }
}

export interface ScaleState {
  readonly name: string
  /** In the scale's unit and datum (after series steps, before the display conversion). */
  readonly domain: EncodedDomain
  /** Domain of all data on the scale, for "how much is out of view". */
  readonly fullDomain?: EncodedDomain
  /** Set explicitly (zoom, API) rather than autoscaled. */
  readonly explicit: boolean
  readonly following: boolean
  readonly unit?: UnitInfo
  /** The scale's display conversion and the displayed domain; absent: shown in source unit. */
  readonly display?: DisplayState
}

export interface AxisState {
  readonly id?: string
  readonly scale: string
  readonly linked: boolean
  /** The conversion and displayed domain this axis shows; a linked axis has its own. */
  readonly display?: DisplayState
  /** A linked axis's datum shift from the scale's datum. */
  readonly datum?: DatumShift
  /** A refused linked axis is not drawn; the primary axis and the marks still are. */
  readonly drawn: boolean
  readonly refusal?: MarkRefusal
}

/**
 * Why a mark or linked axis is not drawn (#292). The generic `unitMismatch`, `datumMismatch` and
 * `conversionMismatch` (another step kind, e.g. `area` or `timeStep`), plus two chart codes:
 * `chart.circularMismatch` (circular and non-circular on one scale) and
 * `chart.linkedAxisLocations` (a linked axis over location-dependent steps that differ between
 * marks).
 */
export type ChartRefusalCode =
  | Extract<GenericRefusalCode, 'unitMismatch' | 'datumMismatch' | 'conversionMismatch'>
  | 'chart.circularMismatch'
  | 'chart.linkedAxisLocations'

/** A mark's or linked axis's refusal: the `code` is always set. */
export interface MarkRefusal extends Refusal<ChartRefusalCode> {
  readonly code: ChartRefusalCode
}

/** One entry of `PlotSnapshot.refused`: a mark or rule left out of the drawing. */
export interface RefusedMark extends MarkRefusal {
  readonly markId: string
}

export interface MarkState {
  readonly id: string
  readonly label: string
  readonly visibility: LegendVisibility
  /**
   * False when the mark was refused from its scale. It stays in the legend, shown as not drawn,
   * and its `refusal` says why.
   */
  readonly drawn: boolean
  readonly refusal?: MarkRefusal
  readonly unit?: UnitInfo
  /** The mark's conversion steps, in order, applied before its axis's display conversion. */
  readonly seriesConversions?: readonly SeriesConversion[]
  readonly layers?: ListPage<{ readonly id: string; readonly visibility: LegendVisibility }>
  /** Ensemble marks: the selected member and toggled group, from `sharedMember`. */
  readonly memberSelection?: {
    readonly member: EnsembleMemberRef | null
    readonly group: ListPage<EnsembleMemberRef>
  }
}

/** A threshold or reference line's state. */
export interface RuleLineState {
  /** The rule mark's id. */
  readonly id: string
  readonly label: string
  /** Source unit, source datum. */
  readonly value: JsonNumber
  readonly unit?: UnitInfo
  readonly seriesConversions?: readonly SeriesConversion[]
  /** The value as people read it on the primary axis. */
  readonly displayValue?: JsonNumber
  /** The drawn text, with its `text` template filled, e.g. `LAT = −2.70 m`. */
  readonly text?: string
  readonly visibility: LegendVisibility
  readonly drawn: boolean
  readonly refusal?: MarkRefusal
}

export interface PlotSnapshot extends ComponentSnapshot<'plot'> {
  readonly scales: ListPage<ScaleState>
  readonly axes: ListPage<AxisState>
  readonly marks: ListPage<MarkState>
  readonly thresholds: ListPage<RuleLineState>
  /** Listed separately from thresholds (#293). */
  readonly references: ListPage<RuleLineState>
  /** Marks and rules left out of the drawing, with why (#292); also on each entry. */
  readonly refused: ListPage<RefusedMark>
  readonly pointer: {
    readonly active: boolean
    readonly values: readonly { readonly scale: string; readonly value: EncodedValue }[]
  }
  /** Cursor at a value: `crossSectionSelect`, or the `sharedCursor` it binds to. */
  readonly cursor?: { readonly scale: string; readonly value: EncodedValue }
  readonly selection?: {
    readonly mode: BrushSelectionMode
    readonly ranges: readonly { readonly scale: string; readonly range: EncodedDomain }[]
  }
}

// ---------------------------------------------------------------------------------------------
// act(), query(), subscribe()
// ---------------------------------------------------------------------------------------------

/** Where an action applies inside a display; a plain plot ignores `panel` and `plot`. */
export interface ChartTarget {
  readonly panel?: string
  readonly plot?: string
}

/**
 * Times are epoch ms or ISO strings. Axis ranges are in the scale's state (after the series'
 * conversion steps, before the display conversion); values that belong to one series are in its
 * source unit and source datum (`InputState`, stated per input in `Capability.inputState`). With
 * `unit: 'display'` the library undoes the primary axis's display conversion first, then, for
 * series values, the series' steps in reverse order. Input never refers to a linked axis.
 */
export type ChartAction = ChartTarget &
  (
    | {
        readonly type: 'setTimeRange'
        readonly from: number | string
        readonly to: number | string
      }
    | {
        readonly type: 'setAxisRange'
        /** Scale name, or a primary axis's `axis.id`. A linked axis's id is refused. */
        readonly axis: string
        readonly from: number | string
        readonly to: number | string
        readonly unit?: InputUnit
        /** Circular scales: a range across the period's end, ends in [0, period). Later alpha. */
        readonly wrapped?: boolean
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
    /** Controlled through `sharedCursor` when the app passed `onChange`. */
    | { readonly type: 'setCursor'; readonly value: number | string }
    | {
        readonly type: 'setSelection'
        readonly from: number | string
        readonly to: number | string
      }
    /** Controlled: reaches `sharedMember`'s `onChange`; refused without one. */
    | {
        readonly type: 'selectMember'
        readonly mark: string
        readonly member?: EnsembleMemberKey | null
        readonly group?: readonly EnsembleMemberKey[]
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
  /** The mark's declared period (`semantics.period`), e.g. a sum over 3 h stamped at the end. */
  readonly period?: Period
  /** The mark's declared derivation (`semantics.derivation`), for derived series. */
  readonly derivation?: Derivation
}

/** One point in a query answer: time and value, encoded; the value in source unit and datum. */
export interface QueryPoint {
  readonly time: EncodedTime
  readonly value: JsonNumber
  /** Ensemble answers: the member. */
  readonly member?: EnsembleMemberRef
}

export type ChartQueryResult = QueryResult<
  QueryPoint,
  { readonly mark: string; readonly transform: TransformInfo }
>

export type ChartEventType =
  | 'viewport'
  | 'selection'
  | 'cursor'
  | 'member'
  | 'visibility'
  | 'presentation'
  | 'data'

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

// ---------------------------------------------------------------------------------------------
// Composite displays (#297): display → panel → plot(s) → mark
// ---------------------------------------------------------------------------------------------

/**
 * A panel: one entity of a display, holding one or more plots. Panel ids are given by the app
 * (FEWS Web OC: `${plotId}/${subplotIndex}`; Tempo: `Panel.id`).
 */
export interface PanelDescriptor extends EntityDescriptor<'panel'> {
  readonly idOrigin: 'app'
  /** One or more plots: Tempo's panel can hold a strip plot (`${panel.id}/strip`). */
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
    readonly scales: ListPage<{
      readonly sharedId: string
      readonly kind: ScaleKind
      readonly dimension?: TimeDimension
    }>
    readonly pointer: boolean
    readonly selection: boolean
    /** A `sharedCursor`; `controlled` when the app passed `onChange`. */
    readonly cursor: false | { readonly controlled: boolean }
    /** A `sharedMember`; always controlled. */
    readonly member: boolean
    readonly clock: boolean
    readonly aligned: boolean
  }
}

export interface DisplaySnapshot extends ComponentSnapshot<'display'> {
  readonly panels: ListPage<{ readonly id: string; readonly plots: ListPage<PlotSnapshot> }>
  readonly shared: {
    readonly scales: ListPage<{ readonly sharedId: string; readonly domain: EncodedDomain }>
    readonly cursor?: EncodedValue
  }
}
