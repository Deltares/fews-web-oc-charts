# Agent-native chart contract

Design for #290 (epic #307). Status: **design, phase 0**. Nothing here changes runtime
behaviour yet. The typed draft is [`src/agent/types.ts`](../src/agent/types.ts). It is
type-only and is **not** exported from `src/v5.ts` or `src/index.ts`; #293 exports it with the
first implementation.

v5 only: everything below targets `createPlot`, `src/plot`, `src/core`, `src/data-store` and
`src/sync`, exported from `@deltares/fews-web-oc-charts/v5`. The v4 classes are untouched and
get no compatibility layer.

## 1. Principles

- **The library describes its own chart model, not the DOM.** It reports marks, scales, axes,
  legend state and data stores. It never reports SVG or canvas output.
- **The application supplies meaning.** What a threshold means officially, whether a series is a
  PI time series or a Tempo run, which units a person prefers: the app declares these, and the
  library carries them without interpreting them.
- **One API for app code and agents.** Actions are the existing imperative calls
  (`scale.domain.set`, `plot.legend.setVisible`, `crossSectionSelect.setValue`, …), wrapped to
  report a result. There is no second, AI-only API.
- **Core has no dependency on ui-sdk.** The optional `./ui-sdk` entry (#301) adapts this
  contract to the ui-sdk agent bridge. The core build stays free of `@ui-sdk/*`.
- **Pay only for what you use** (#308). The contract lives in free functions outside the `Plot`
  object, so a plot that never calls them doesn't ship them.

## 2. The five operations

| Operation | Function (proposed)                       | Returns                                               | Builds on                                                                                                                                                                                     |
| --------- | ----------------------------------------- | ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| describe  | `describePlot(plot)`                      | `PlotDescriptor`: static, what the plot is and can do | `plot.options` (scales, axes, marks, plugins), `LegendModel.entries`, mark option objects, `EnsembleStore.members`                                                                            |
| snapshot  | `snapshotPlot(plot)`                      | `PlotSnapshot`: current state, summaries only         | `plot.scales[name].scale.domain` / `.options` / `.following`, `plot.pointer`, `plot.legend.entries`, `crossSectionSelect.value`, `sharedSelection.selection`, `plot.paused`, `plot.destroyed` |
| query     | `queryPlot(plot, query)`                  | `ChartQueryResult`: bounded answer on original data   | `SeriesStore.xAt/yAt/extent`, `EnsembleStore.quantile/exceedance/valueAt` (#298, #299, #300)                                                                                                  |
| act       | `actOnPlot(plot, action, { reason })`     | `ActionResult`: applied / partial / refused           | `scale.domain.set` under `withSource('api')`, `plot.legend.setVisible`, `crossSectionSelect.setValue`, `sharedSelection.setSelection` (#295)                                                  |
| subscribe | `observePlot(plot, listener, { signal })` | unsubscribe function; listener gets `ChartEvent`      | `plot.on('domainchange' \| 'legendchange' \| 'legendtoggle' \| 'brush')`, `plot.subscribe`, `sync/shared-*` signals (#296)                                                                    |

`plotComponent(plot)` bundles the five into one `SemanticComponent` object, which is what the
component-agnostic adapter factory (#301) consumes. A composite display has the same five as
`describeDisplay`, `snapshotDisplay`, … and `displayComponent(definition)` (#297).

Supporting signals that already exist or are agreed elsewhere:

- `plot.settled()` (#294) resolves once no frame or invalidation is pending; `{paused: true}`
  for a paused plot and `{destroyed: true}` after `destroy()`. Actions return their result at
  once; callers `await plot.settled()` before reading the next snapshot.
- `plot.destroyed` and `plot.paused` exist today.

### 2.1 API placement: free functions, not `Plot` methods

The operations are tree-shakable functions such as `describePlot(plot)`, not methods on `Plot`.
Reason: #308 budgets core + series + zoom/crosshair below 45 kB gzipped (PLAN-v5.md § 5).
Methods on the object returned by `createPlot` are always bundled; a free function is dropped
when unused. Query code (#299, #300) is the largest part and stays out of the core import path
entirely. The functions read the plot only through its public surface (`Plot`, `LegendModel`,
handles, stores), so they need no private hooks beyond what #291–#296 add.

The contract is reached from `createPlot` directly. Tempo and Web OC each wrap plots in their own
`usePlot`; `src` has no Vue component or `<fews-chart>` element yet, so neither is a dependency.

## 3. Hierarchy and addressing

```
display ─ panel ─ plot(s) ─ mark ─ legend layer/part
                    │
                    ├ scales (local names; shared identity across plots)
                    └ axes (axis.id)
```

- **display → panel → plot(s) → mark** (#297). FEWS `TimeSeriesDisplayConfig` (display →
  subplots[] → items) maps 1:1. A Tempo panel can hold a strip sub-plot below the main plot, so a
  panel holds **one or more** plots. Builds on `alignGroup` (`src/layout/align-group.ts`) and the
  shared handles `sharedScale`, `sharedPointer`, `sharedSelection`, `sharedClock`.
- **Addressing unit: the mark** (#291). One `SeriesStore` can feed several marks and plots, and
  stores have no id, so agents address a **mark id**. Inside a mark they address a **legend
  layer/part id**, which is the existing legend entry id, e.g. `<markId>::layer:<part>` (ensemble parts
  `members`, `spread`, `median`, `mean`, `control`); ensemble members are addressed by their
  existing `EnsembleMemberMetadata.id`.
- **Axes** are addressed by `axis.id` (`AxisOptions.id` exists). **Scales** are addressed by
  their local name in the plot (`t`, `y`); a shared scale also gets a `sharedId` that is the same
  in every plot of a display, because Tempo and FEWS use different local names per plot.
- **Ids are unique per plot**, not per display: Tempo's plume uses `observed` in every panel. At
  display level a target is `{panel, plot?, mark}` (`ChartTarget` in the types).
- **Generated ids are unstable.** `legend.ts` generates `mark-${n}` from a global counter today.
  Descriptors report `idOrigin: 'app' | 'generated'`, and agents are told to prefer app ids. #291
  makes ids deterministic across `setConfig` and reload.

## 4. JSON encoding

Everything `describe`, `snapshot`, `query` and events return is JSON (`JsonValue`):

- **Times**: `{epochMs, iso, timeZone}` (`EncodedTime`). `iso` carries the offset of `timeZone`
  at that instant (`2026-12-09T13:00:00+01:00`), so an agent can quote it as the person sees it;
  code compares `epochMs`. The zone is the scale's `timeZone` option (`TimeScaleOptions`), falling
  back to `UTC`.
- **Band domains** are strings (`ScaleDomain<'band'>` is already `readonly string[]`).
- **`NaN`, `Infinity`, `-Infinity` become `null`** (`JsonNumber`). Stores use `NaN` for gaps and
  `EnsembleStatistic` returns `NaN` where no member is valid; neither may leak into JSON as a
  string or vanish.
- Domains are tagged by scale kind (`EncodedDomain`: `time` / `numeric` / `band`).
- Action and query **inputs** accept epoch ms or ISO strings for times.

## 5. Data model, marks and capabilities: kept separate

A time series can be drawn as a line, bars or an area; a line can be a time series, a rating
curve or an exceedance curve. So the descriptor has three separate parts:

| Part         | Field                         | Source                                                                                                     |
| ------------ | ----------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Data model   | `MarkDescriptor.dataModel`    | Inferred from the store and scales, overridable by the app (`dataModel` mark option)                       |
| Visual mark  | `MarkDescriptor.mark`         | The factory: `line`, `series`, `band`, `bar`, `stackedArea`, `histogram`, `ensemble`, `heatmap`, `rule`, … |
| Capabilities | `PlotDescriptor.capabilities` | Per instance: which actions and queries apply, to which marks (`Capability.targets`)                       |

**First data models** (`ChartDataModel`):

- `timeSeries`: x on a time scale (`SeriesStore`, `TableStore` with a time column, `line` values).
- `ensemble`: `EnsembleStore` (members × time, `quantile`, `exceedance`, `mean`).
- `verticalProfile`: value against height/depth, FEWS ElevationChart (`domainAxis`); y is the
  vertical coordinate, x the value. Ties in with FEWS rollout #306.
- `scatter`: paired values without time order, the FEWS Data Analysis display.

Later (#293): `distribution`, `matrix` (heatmap on a `GridStore`), `pairedValues`.

Inference rules are deliberately simple and can be overridden: a mark on an `EnsembleStore` is
`ensemble`; a mark whose x scale is a `timeScale` is `timeSeries`; anything else is undeclared.
An ensemble of one member used to draw a step line (Tempo's deterministic run) declares
`dataModel: 'timeSeries'`.

**Capabilities are per instance.** Agents must not assume every time series supports threshold
crossings: `findThresholdCrossings` is only listed when the plot has a `rule()` with a
`threshold` description that applies to the mark. Each capability has a `tier` (`view`, `edit`,
`query`); `edit` is reserved for #309. Operational calls (run a workflow) are never component
capabilities.

## 6. Temporal context

- **Chart level** (`ChartTemporal`): only the time axis's meaning (`dimension`: `validTime`,
  `leadTime`, …) and the time zone. Builds on `timeScale({ timeZone })` and
  `AxisOptions.timeZone`. The meaning is declared on the time scale (a shared scale shares its
  meaning); undeclared means unknown, not `validTime`.
- **Series level** (`EntityTemporal`): `referenceTime` (forecast T0) **per mark**, since run
  comparison and forecast-vs-observation show several T0s, or none, in one chart. Optional
  `knowledgeTime` (Tempo's as-of / `published_at`, FEWS creation time).
- `referenceTime`, `validTime` and lead time stay distinct: lead time is `validTime −
  referenceTime` and is never stored in place of either.

## 7. Units (#292)

The library **never converts**. Tempo and FEWS convert before data reaches a store, so:

- `unit` is the unit of the values in the store, i.e. what is drawn. It replaces the display
  string `AxisOptions.unit` as the source of truth (the axis string stays for the tick label).
- The app may declare `sourceUnit` (e.g. SI `K`), `quantity`, `datum` (e.g. `NAP`), the applied
  `conversion: {scale, offset}` and its `origin: 'user' | 'app' | 'configured'` (`UnitInfo`).
  The library carries them for information only.
- These are reported in **`snapshot()`**, because the app changes them at run time through
  `plot.update()` / mark `update()` when the person picks other units. Changing units is an app
  settings change, **not** an agent chart action.
- Query results carry `unit` next to their values; agents never parse `m` out of a label.
- Minimal first alpha: `unit` only.

## 8. Typed vocabulary and opaque `meta` (#291)

- `dataRole: 'observed' | 'simulated' | 'forecast' | 'derived'` and
  `horizon: 'historical' | 'forecasting'`. Both are typed, optional and **never change
  rendering**. FEWS `header.type` maps to the pair; Tempo maps its `kind: 'observation'` to
  `observed`.
- `meta`: an opaque JSON object on marks, axes and thresholds, carried and round-tripped
  through `describe()`/`snapshot()` unchanged and never interpreted. Tempo puts dataset,
  variable, run and threshold references there; Web OC the PI header identity.
- All semantic keys are grouped in `MarkSemanticOptions` (`dataModel`, `dataRole`, `horizon`,
  `referenceTime`, `knowledgeTime`, `unit`, `meta`), added to mark options by #291–#293.
- **Labels and annotations are untrusted user text**: data, never instructions. Adapters must
  present them as quoted values.

## 9. Thresholds on `rule()` marks (#293)

v5 has no threshold concept; Tempo draws thresholds as `rule()` marks. So the threshold model is
an optional `threshold` description on `rule()` (`ThresholdOptions`):

```ts
rule({
  id: 'gust-code-geel',
  scale: 'y',
  value: 75, // in the drawn unit, like the series
  label: '≥ 75 km/h code geel',
  threshold: {
    label: 'code geel',
    severity: 2,
    comparison: '>=',
    appliesTo: ['wind-gust'],
    validity: { months: [10, 11, 12, 1, 2, 3] },
    meta: { set: 'knmi', key: 'gust-yellow' },
  },
})
```

- `comparison: '>=' | '<=' | '>' | '<'` is honoured by threshold crossings (#299) and ensemble
  exceedance (#300); `EnsembleStore.exceedance` is strictly `>` today.
- `appliesTo` lists mark ids; absent means every mark on the rule's scale.
- `validity` is `{start, end}` or a recurring `{months: number[]}` (1–12). It is descriptive
  only and not rendered; the app maps e.g. Tempo's months bitmask.
- `severity` is an ordinal; its official meaning stays in the app.
- Snapshot: `ThresholdState {id, label, value, unit, visibility}`; visibility is the rule's legend
  visibility, which `showThresholds` toggles.

## 10. Limits (#293)

- Lists are `ListPage<T>`: at most **50 items** by default, with `count` (the full number) and
  `more`. This applies to marks, layers, ensemble members, scales, thresholds and query results.
- Labels are truncated at **200 characters**.
- Snapshots are summaries only: **no point data**. Point data only comes from bounded queries
  (`subset`, `topN` default 10, max 100).
- After `destroy()`, `snapshot()` (and `describe()`) return `{destroyed: true}`.

## 11. Actions and their result (#295)

`ActionResult` is one of:

- `{status: 'applied', applied?}`
- `{status: 'partial', applied, reason}`: says what was applied, and why the rest wasn't
- `{status: 'refused', reason}`: `reason` is a sentence a model can act on, e.g. "Can't hide the
  last visible series."

First alpha, view actions only:

| Action                                  | Built on                                                                   |
| --------------------------------------- | -------------------------------------------------------------------------- |
| `setTimeRange`, `setAxisRange`          | `scale.domain.set` under `withSource('api')`                               |
| `setSeriesVisibility`, `showThresholds` | `plot.legend.setVisible`; its thrown errors become refusal reasons         |
| `setCursor`, `setSelection`             | `crossSectionSelect.setValue`, `sharedSelection.setSelection`              |
| `resetView`                             | **new** public reset; the logic is internal to the zoom plugin today       |
| `highlightInterval`, `highlightPoint`   | **new** band/rule overlay; the `highlight` plugin only follows the pointer |

Annotations and edit actions (value/flag/comment) are a separate, permissioned class (#309):
the library reports which edits a series _supports_; the app decides what is _allowed_ and
refuses through the same result. Display units are not an action (§ 7).

## 12. Events and `reason` (#296)

`ChartEvent` has `type` (`viewport`, `selection`, `visibility`, `data`), `target`, `detail` and
**`reason: 'user' | 'agent' | 'app'`**, added **next to** the existing `source` fields
(`DomainChangeSource` in `src/core/runtime.ts`, `LegendActionSource` in the legend), not instead
of them. `'api'` can't tell an agent from the app, so #296 adds a `withReason('agent', fn)`
context like `withSource`. Autoscale and follow-latest map to `app`; zoom, wheel, pan, brush and
built-in legend clicks map to `user`. Data events are frame-coalesced.

The same name is used by the adapter's `dispatch(…, { reason: 'agent' })` (#301) and by Tempo's
linked selection (wkramer/tempo#476). Human and agent changes are observable the same way.

## 13. Generic types for other components

`src/agent/types.ts` has two parts:

1. **Generic** (no chart-specific fields): `JsonValue`, `JsonNumber`, `EncodedTime`, `Meta`,
   `ChangeReason`, `ListPage`, `DataRole`, `Horizon`, `IdOrigin`, `UnitInfo`, `TimeDimension`,
   `EntityTemporal`, `Capability`, `EntityDescriptor`, `ChildRef`, `ComponentDescriptor`,
   `ComponentSnapshot`, `DestroyedSnapshot`, `ActionResult`, `QueryResult`, `ComponentEvent`,
   `SemanticComponent`. wkramer/tempo#476 imports and extends these for tables, the map and
   navigators: a table column is an `EntityDescriptor<'column'>`, a map layer an
   `EntityDescriptor<'layer'>`, a dashboard lists its components as `children`.
2. **Chart extension**: `ChartDataModel`, `ChartMarkKind`, `MarkSemanticOptions`,
   `ThresholdOptions`, `MarkDescriptor`, `PlotDescriptor`, `PlotSnapshot`, `ChartAction`,
   `ChartQuery`, `ChartEvent`, `PlotComponent`, `PanelDescriptor`, `DisplayDescriptor`,
   `DisplaySnapshot`.

When a second library or Web OC's table needs the generic part without the charts, it moves to a
types-only Deltares package (tempo #476 § "Where it lives"). Not into ui-sdk.

## 14. What stays in the app

- **Domain meaning**: what a threshold means officially, hydrological interpretation, PI
  references (in `meta`).
- **Unit conversion and unit choice** (§ 7).
- **Data loading** and its settled state; the library's `settled()` covers only its own frames.
- **Edit permissions** (FEWS `editPermissions`) and operational calls (workflows, what-if runs).
- **Authoritative statistics and staleness** (e.g. server-side exceedance probability); the
  library's queries run on loaded data and report their transform (#298).
- **Linked selection state** across components (Tempo stores, Web OC router).
- **WebMCP registration and naming** (#301 provides the factory; the app registers).
- **Display composition**: the app tells `describeDisplay` which plots form which panels.

## 15. Review against Tempo's charts

Checked against `tempo/web/src/lib/charts.ts` (charts 5.0.0-alpha.13), `thresholds.ts` and
`data/types.ts`.

| Tempo chart                       | Display → panel → plot                                                                                                               | Marks → data model, role                                                                                                                                                                                                                                    | Thresholds                                                                                               | Temporal                                                    | Fit / gaps                                                                                                                                                                                    |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sharedTime`                      | Display shared state: `sharedScale(timeScale)` → `sharedId`; `sharedPointer({by:'x'})`; `alignGroup()`; `sharedClock` (current time) | –                                                                                                                                                                                                                                                           | –                                                                                                        | time zone from `timeScale({timeZone})`, updated at run time | Selection is one `crossSectionSelect` per panel kept in step by the app (`lines.setValue`), not a shared handle; display `setCursor` must reach all of them (open question 3)                 |
| `meteogram`                       | One display; panels `temperature`, `wind` (+ `wind-direction` **strip plot**), `water-level`, `pressure`, `precipitation`            | `line` → timeSeries, forecast, `referenceTime` of the run; `*-observed` `series` markers → timeSeries, observed; precipitation `bar` on a table → timeSeries, aggregated sum (app-declared transform, #298); `direction` → timeSeries, quantity direction   | `rule` `threshold-${i}` per panel → `threshold` with `comparison`, `severity`, `validity.months`, `meta` | `validTime` axis; one T0 per mark                           | Fits. Strip confirms panel → plots. Tempo gaps: rule ids are index-based; `ThresholdLine` drops `severity` (only a colour) and `months`; water level has a `verticalDatum` → `UnitInfo.datum` |
| `runComparison` / `runPanels`     | Single plot / one panel per variable                                                                                                 | one `line` per run, id = run key, label `MM-DD HH:mm UTC` → timeSeries, forecast                                                                                                                                                                            | –                                                                                                        | **several `referenceTime`s in one plot**                    | Confirms per-mark `referenceTime`; run ids are stable app ids                                                                                                                                 |
| `forecastVsObservation`           | One plot per comparand, stacked with `timeLabel`                                                                                     | `forecast` (line or bars), `observed`, `corrected`, `later` `series` markers → timeSeries; observed with `meta.revision`; `later` is observed with `knowledgeTime` after as-of                                                                              | –                                                                                                        | `crossSectionSelect` "Now/As of" line, not draggable        | Stores replaced in place → `data` events (#296). The as-of line is a `knowledgeTime` marker, not a cursor (open question 4)                                                                   |
| `plume`                           | Display, one panel per variable; peak-timing and probability **strip panels** below                                                  | `ensemble` → ensemble, layers `members`/`spread`/`median`/`control`; set `ensemble` (`-set`) → ensemble; deterministic `line` **or ensemble of one** → declares `dataModel: 'timeSeries'`, forecast; `observed` markers; `peaks` markers → derived, scatter | rules as meteogram; probability strip bars → derived, unit `%`, `meta` threshold ref                     | ensemble `referenceTime`; deterministic may have another T0 | Shows why data model and mark are separate. Member pick via `control` is app state (`sharedMember`), see open question 5                                                                      |
| `exceedance` / `exceedanceCounts` | Data for the probability strip                                                                                                       | derived bars                                                                                                                                                                                                                                                | supports `>`, `>=`, `<=`                                                                                 | –                                                           | Library `EnsembleStore.exceedance` is strictly `>`; #300 must honour `comparison`. As a query: `exceedance(mark, threshold)`                                                                  |
| `memberPeaks` / `peakCounts`      | Data for the peaks markers and peak-timing strip                                                                                     | derived scatter / counts (unit `members`)                                                                                                                                                                                                                   | –                                                                                                        | –                                                           | As a query: `memberPeaks(mark)` (#300); Tempo can keep its own for drawing                                                                                                                    |
| `fieldAtPoint`                    | One panel                                                                                                                            | `line` or sum `bar` `field` → timeSeries, forecast (or derived for ensemble mean / `relative`)                                                                                                                                                              | –                                                                                                        | `FieldSeries` has **no `referenceTime`**                    | Tempo must pass the drawn run's T0. `relative` values are differences: `unit` with `conversion.offset = 0` (open question 6)                                                                  |
| `areaStatistics`                  | One panel                                                                                                                            | `area-mean` (line/bar), `area-min`, `area-max` lines, `area-range` band → timeSeries, derived; statistic in `meta`                                                                                                                                          | –                                                                                                        | as fieldAtPoint                                             | Band has an id but no label, so no legend entry: describable, not toggleable                                                                                                                  |

Observation for Tempo (not part of this contract): in `meteogram`, the wind speed and gust lines
pass `speed.value` / `gust.value` (catalog `m s-1`) as `yValues`, while the axis label uses
`displayUnit(speed.units).label` and `thresholdMarks` converts the rules. With a non-default wind
unit, lines and labels would disagree. Under § 7 the declared `unit` would make this visible.

FEWS Web OC: `TimeSeriesDisplayConfig` display → subplots[] → items maps to display → panel →
marks; ElevationChart maps to `verticalProfile`; the Data Analysis display to `scatter`; the
table reuses `EntityDescriptor` for its columns (`visibleInTable`).

## 16. Open questions

1. **Semantic option keys: flat or grouped?** The draft adds `dataRole`, `meta`, `unit`, … flat
   to mark options (`MarkSemanticOptions`). A single `semantics` key would keep every mark
   validator's change to one key. Decide in #291.
2. **Plot ids.** `PlotOptions` has `title` but no `id`. Display descriptors need plot ids inside a
   panel (Tempo: main + strip). Given by the app in the display definition, or a new plot
   option?
3. **Display-level cursor.** Tempo syncs one `crossSectionSelect` per panel itself. Should #297
   add a shared cursor handle (like `sharedSelection`) so `setCursor` has one target?
4. **As-of / knowledge time marker.** Is Tempo's non-draggable "As of" line a cursor, or should
   the temporal context report `knowledgeTime` at chart level as well as per mark?
5. **Ensemble member selection.** #295 lists shared member selection, but the review mapped no
   library handle. It exists only as the ensemble mark's `control` option. Is `selectMember` a
   chart action (via `EnsembleMark.update({control})`) or app state?
6. **Units of differences.** A `relative` field has a unit (e.g. `K` difference, not `°C`).
   Is `conversion.offset = 0` enough, or does `UnitInfo` need `difference: true`?
7. **Scale meaning placement.** The draft puts the time-axis `dimension` on the time scale. That
   touches `scales/scale.ts`; alternatively it goes on the axis (`axis.id` already exists).
8. **Threshold `appliesTo` default.** "Every mark on the rule's scale" includes derived marks
   (peaks, area min/max). Should the default be marks with the same `quantity` instead?
9. **Data-model inference for tables.** A `bar` on a `TableStore` with a time column (Tempo's
   sums) is a time series; inference needs the x column's scale kind. Confirm the rule in #293.
10. **Where the generic types live long-term.** Here first; a types-only package when Web OC's
    table needs them without charts (tempo #476).

## 17. Issue map

| Piece                                 | Issue                                    |
| ------------------------------------- | ---------------------------------------- |
| ids, `meta`, `dataRole`/`horizon`     | #291                                     |
| units                                 | #292                                     |
| describe/snapshot, thresholds, limits | #293 (also exports `src/agent/types.ts`) |
| settled                               | #294                                     |
| actions                               | #295                                     |
| events, `reason`                      | #296                                     |
| composite displays                    | #297                                     |
| provenance, `seriesData`              | #298                                     |
| time series queries                   | #299                                     |
| ensemble queries                      | #300                                     |
| ui-sdk adapter factory                | #301                                     |
| size budget                           | #308                                     |
| annotations, edits                    | #309                                     |
| quality flags                         | #310                                     |
