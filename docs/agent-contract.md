# Agent-native chart contract

Design for #290 (epic #307). Status: **design, phase 0**, revised with the agreed answers to
the open questions (§ 16), Tempo's 2026-12-10 amendments (linear conversions only, per-series
conversion steps, circular measures) and the answers to the follow-up questions (§ 17). **Phase 1
has started:** #291 implements stable ids, `semantics` and opaque `meta` (§ 3, § 8), and
#292 the unit model without linked axes (§ 7.7); everything else here is still design. The typed draft is in two
type-only files:

- [`src/agent/component.ts`](../src/agent/component.ts): the generic contract, shared with
  tables, the map and navigators. It imports nothing from elsewhere in `src/`.
- [`src/agent/chart.ts`](../src/agent/chart.ts): the chart extension. It may import v5 types.

Neither is exported from `src/v5.ts` or `src/index.ts`. #293 exports them with the first
implementation, the generic part on its own subpath (planned:
`@deltares/fews-web-oc-charts/contract`).

v5 only: everything below targets `createPlot`, `src/plot`, `src/core`, `src/data-store` and
`src/sync`, exported from `@deltares/fews-web-oc-charts/v5`. The v4 classes are untouched and
get no compatibility layer.

Governance: Tempo's design (wkramer/tempo#476) leads. The contract still covers FEWS needs:
flags, edits and approval are planned in #309 and #310 (§ 11, § 14).

## 1. Principles

- **The library describes its own chart model, not the DOM.** It reports marks, scales, axes,
  legend state and data stores. It never reports SVG or canvas output.
- **The application supplies meaning.** What a threshold means officially, whether a series is a
  PI time series or a Tempo run, which units a person prefers: the app declares these, and the
  library carries them without interpreting them.
- **Stored data is never converted.** Values stay in their source unit and source datum. The
  library converts only what people read, and only linearly (§ 7).
- **One API for app code and agents.** Actions are the existing imperative calls
  (`scale.domain.set`, `plot.legend.setVisible`, `crossSectionSelect.setValue`, …), wrapped to
  report a result. There is no second, AI-only API.
- **State the app owns stays with the app.** The shared cursor and the selected ensemble member
  are controlled: the library hands change requests to the app with a `reason` (§ 11).
- **Core has no dependency on ui-sdk.** The optional `./ui-sdk` entry (#301) adapts this
  contract to the ui-sdk agent bridge. The core build stays free of `@ui-sdk/*`.
- **Pay only for what you use** (#308). The contract lives in free functions outside the `Plot`
  object, so a plot that never calls them doesn't ship them.

## 2. The five operations

| Operation | Function (proposed)                       | Returns                                               | Builds on                                                                                                                                                                                                                                                                 |
| --------- | ----------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| describe  | `describePlot(plot)`                      | `PlotDescriptor`: static, what the plot is and can do | `plot.options` (scales, axes, marks, plugins), `LegendModel.entries`, mark option objects, `EnsembleStore.members`; **new** option keys `PlotOptions.id`, scale `dimension`/`unit`, axis `presentation`, mark `unit`/`semantics`, rule `semantics.threshold`/`.reference` |
| snapshot  | `snapshotPlot(plot)`                      | `PlotSnapshot`: current state, summaries only         | `plot.scales[name].scale.domain` / `.options` / `.following`, `plot.pointer`, `plot.legend.entries`, `crossSectionSelect.value`, `sharedSelection.selection`, `sharedClock.time`, `plot.paused`, `plot.destroyed`; **new** `sharedCursor`, `sharedMember`                 |
| query     | `queryPlot(plot, query)`                  | `ChartQueryResult`: bounded answer on original data   | `SeriesStore.xAt/yAt/extent`, `EnsembleStore.quantile/exceedance/valueAt` (#298, #299, #300)                                                                                                                                                                              |
| act       | `actOnPlot(plot, action, { reason })`     | `ActionResult`: applied / partial / refused           | `scale.domain.set` under `withSource('api')`, `plot.legend.setVisible`, `crossSectionSelect.setValue`, `sharedSelection.setSelection` (#295); **new** controlled `sharedCursor`, `sharedMember`                                                                           |
| subscribe | `observePlot(plot, listener, { signal })` | unsubscribe function; listener gets `ChartEvent`      | `plot.on('domainchange' \| 'legendchange' \| 'legendtoggle' \| 'brush')`, `plot.subscribe`, `sync/shared-*` signals (#296)                                                                                                                                                |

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
handles, stores), so they need no private hooks beyond what #291–#297 add.

The contract is reached from `createPlot` directly. Tempo and Web OC each wrap plots in their own
`usePlot`; `src` has no Vue component or `<fews-chart>` element yet, so neither is a dependency.

## 3. Hierarchy and addressing

```
display ─ panel ─ plot(s) ─ mark ─ legend layer/part
                    │
                    ├ scales (local names; shared identity across plots)
                    └ axes (axis.id; primary or linked)
```

- **display → panel → plot(s) → mark** (#297). FEWS `TimeSeriesDisplayConfig` (display →
  subplots[] → items) maps 1:1. A Tempo panel can hold a strip sub-plot below the main plot, so a
  panel holds **one or more** plots. Builds on `alignGroup` (`src/layout/align-group.ts`) and the
  shared handles `sharedScale`, `sharedPointer`, `sharedSelection`, `sharedClock`, plus the new
  `sharedCursor` and `sharedMember` (§ 11).
- **Plot and panel ids are given by the app and required** (Q2). `PlotOptions.id` exists since
  #291: optional, a non-empty string, carried and never rendered, so plots that never use the
  contract keep working. `PlotDescriptor.idOrigin` is always `app`, and the library never
  generates a plot id: `describePlot` on a plot without one **throws** (a programming error, like
  other option errors; settled in #291). Plot ids are unique within a display and strips get one
  too: Tempo uses `${panel.id}` and `${panel.id}/strip`, FEWS Web OC
  `${plotId}/${subplotIndex}` (FEWS subplots have no id of their own; the configured order is
  stable). Panel ids come with displays (#297). The plot id is **not locked** (decided in #291):
  `update()` and `setConfig()` may change or drop it like any other plot option, because the app
  owns it. An app that changes it changes the plot's address; agents see the new id in the next
  `describe()`.
- **Addressing unit: the mark** (#291). One `SeriesStore` can feed several marks and plots, and
  stores have no id, so agents address a **mark id**. Inside a mark they address a **legend
  layer/part id**, which is the existing legend entry id, e.g. `<markId>::layer:<part>`
  (ensemble parts `members`, `spread`, `median`, `mean`, `control`). Ensemble members are
  addressed only by the member number stored with the data, `memberIndex`, never by store
  position (`EnsembleMemberKey`, § 11).
- **Axes** are addressed by `axis.id` (`AxisOptions.id` exists). **Scales** are addressed by
  their local name in the plot (`t`, `y`); a shared scale also gets a `sharedId` that is the same
  in every plot of a display, because Tempo and FEWS use different local names per plot.
- **Mark ids are unique per plot**, not per display: Tempo's plume uses `observed` in every
  panel. At display level a target is `{panel, plot?, mark}` (`ChartTarget` in the types).
- **Mark ids: app ids preferred, generated ids deterministic and always reported** (#291). A
  mark's `id` option is its address (`idOrigin: 'app'`). A mark without one gets `<kind>-<n>`
  (`idOrigin: 'generated'`), e.g. `line-1`, `series-2`, `stackedArea-1`: `<kind>` is the factory
  name and `n` counts the marks of that kind in plot order, from 1, with or without an id
  (`src/plot/marks/mark-ids.ts`). It depends only on the plot's mark list, so it is the same
  after a reload or a `setConfig` with the same configuration, also when the app recreates its
  mark handles. It replaces the global `mark-${n}` counter, which changed on every `setConfig`
  that recreated handles. A generated id that an app id already uses gets a `~2`, `~3`, …
  suffix (format accepted in #291). **Generated ids are still unstable**: adding, removing or reordering marks of that kind
  changes them, so agents must prefer app ids, and apps that want their marks addressed give
  every mark an id. The legend's fallback label `Mark <n>` is positional in the same way.
  **Until #293, generated ids appear only in legend entries and legend events.** The DOM's
  `data-mark-id` and the cross-section sample ids stay unset for marks without an app id, so a
  generated id is never written into the drawing.
- **Legend layer and part ids** derive from the mark id: `<markId>::layer:<part>` and
  `<markId>::stack:<stack>`, and `group:<legendGroup>` for legend groups. They are as stable as
  the mark id they derive from.

## 4. JSON encoding

Everything `describe`, `snapshot`, `query` and events return is JSON (`JsonValue`):

- **Times**: `{epochMs, iso, timeZone}` (`EncodedTime`). `iso` carries the offset of `timeZone`
  at that instant (`2026-12-09T13:00:00+01:00`), so an agent can quote it as the person sees it;
  code compares `epochMs`. The zone is the scale's `timeZone` option (`ScaleOptions.timeZone`),
  falling back to `UTC`.
- **Band domains** are strings (`ScaleDomain<'band'>` is already `readonly string[]`).
- **`NaN`, `Infinity`, `-Infinity` become `null`** (`JsonNumber`). Stores use `NaN` for gaps and
  `EnsembleStatistic` returns `NaN` where no member is valid; neither may leak into JSON as a
  string or vanish.
- Domains are tagged by scale kind (`EncodedDomain`: `time` / `numeric` / `band`). Numeric
  domains are in the scale's state: the marks' unit and datum after their conversion steps,
  before the display conversion (§ 7).
- Action and query **inputs** accept epoch ms or ISO strings for times.

## 5. Data model, marks and capabilities: kept separate

A time series can be drawn as a line, bars or an area; a line can be a time series, a rating
curve or an exceedance curve. So the descriptor has three separate parts:

| Part         | Field                         | Source                                                                                                     |
| ------------ | ----------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Data model   | `MarkDescriptor.dataModel`    | Inferred from the store and scales, overridable by the app (`semantics.dataModel`)                         |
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
`ensemble`; a mark whose x scale is a `timeScale` is `timeSeries`, **whatever the store and the
mark** (Q9: a `bar` on a `TableStore` with a time column is a time series); anything else is
undeclared. An ensemble of one member used to draw a step line (Tempo's deterministic run)
declares `semantics.dataModel: 'timeSeries'`.

**Period values** (Q9). Any time-series mark may declare `semantics.period: {ms, stamp, method}`
(`Period`): `stamp: 'start' | 'end'`, `method: 'sum' | 'max' | 'min' | 'mean'`. Examples: Tempo's
precipitation, 3-hour bars, `sum`, end-stamped; ECMWF gusts as a **line** of the highest gust in
the hour before each time, `max`, 1 h, end-stamped. Without it, "when was the peak rainfall" is
off by one period. The descriptor reports it on the mark and query results carry it in
`TransformInfo.period` (#298). Tempo fills it from its data dictionary (CF cell method and
period), FEWS from the parameter type and PI `startDate`/`endDate`.

**Capabilities are per instance.** Agents must not assume every time series supports threshold
crossings: `findThresholdCrossings` is only listed when the plot has a `rule()` with a
`threshold` that applies to the mark. Each capability has a `tier` (`view`, `edit`, `query`);
`edit` is reserved for #309. Operational calls (run a workflow) are never component
capabilities.

## 6. Temporal context

Four times, kept distinct:

| Time                          | Where                                   | FEWS                                  | Tempo                                      |
| ----------------------------- | --------------------------------------- | ------------------------------------- | ------------------------------------------ |
| Forecast T0                   | per mark: `semantics.referenceTime`     | `header.forecastDate`                 | run issue time                             |
| When this data became known   | per mark: `semantics.knowledgeTime`     | `creationDate` (not `approvedDate`)   | `knowledgeTime` / `published_at`           |
| Knowledge cut-off of the view | chart: `temporal.asOf` (`ViewTemporal`) | –                                     | "As of"; absent: follows the clock ("Now") |
| System time                   | chart: `temporal.now`                   | system time zero (`systemTime` store) | clock, or the event clock                  |

- **`asOf` and `now`** (Q4) are set with the new `PlotOptions.temporal: {asOf?, now?}`. `now` is
  epoch ms or a `SharedClock`, and it is the **single source** of "now": the current-time line
  draws it. The `currentTime` plugin's clock is a fallback only while `temporal.now` is unset,
  so an event clock never shows wall-clock time; `update()` on `temporal.now` moves the line. Both are reported in `snapshot().temporal`, because they change at run time, and both are
  reported even when they are equal (under a historic event clock they usually are).
- **As-of is not a cursor.** Tempo's non-draggable "Now / As of" line is a `crossSectionSelect`
  today; under the contract it is `temporal.asOf`, not `snapshot().cursor`.
- **Hindsight** (Tempo addition). `asOf` is the view's cut-off, not a promise that every mark is
  before it. A mark that deliberately shows later data (Tempo's "Observed later (hindsight)")
  declares `semantics.afterAsOf: true`; it is also derived when `knowledgeTime > asOf`. The
  descriptor reports it in `EntityTemporal.afterAsOf`, so an agent never presents hindsight as
  something the forecaster could have known.
- **Time-axis meaning on the scale** (Q7). `dimension` (`validTime`, `leadTime`,
  `referenceTime`, `knowledgeTime`) is a carried, never-rendered option on the time scale
  (`ScaleContractOptions`), so a shared scale shares its meaning and strip plots without an axis
  still have it. `ScaleDescriptor` reports `dimension` and `timeZone`. Undeclared means unknown,
  not `validTime`. Builds on `timeScale({ timeZone })`.
- Lead time is `validTime − referenceTime` and is never stored in place of either.

## 7. Units and datums (#292)

Agreed with Tempo, which leads (#292 "Decision: convert for presentation, not the data", the
per-series datum amendment, the linked-axis proposal with Tempo's condition, and the amendment
"linear conversions only, per-series conversion steps, circular measures").

**Stored values stay in `sourceUnit` and the source datum.** The library never converts stored
data. Queries and series-level agent input use the same values.

Two kinds of conversion, both presentation only, applied in this order:

1. **Per-series conversion steps** (`MarkUnitOptions.seriesConversions`), which depend on the
   series: its location, catchment or time step.
2. **The axis conversion** on the scale (`DisplayConversion`), which depends on the person's
   unit choice.

The **scale's state** is what every mark on it ends in after step 1: the scale's `unit.source`,
`datum` and `circular`. `snapshot()` domains and axis-range input are in that state.

### 7.1 The axis conversion: linear only

The scale carries `ScaleUnitOptions`:
`{source, quantity?, datum?, difference?, circular?, display: {unit, scale, offset, digits, origin}}`,
with `display = value × scale + offset` and `origin: 'user' | 'app' | 'configured'`
(`DisplayConversion`).

- Applied wherever people read values: axis ticks, tooltip, crosshair, legend values and
  threshold/reference labels. Builds on the existing hooks it replaces in apps: `axis.format`,
  `AxisOptions.unit` (the display string), `tooltip`'s `format`/`formatUnit`/`digits`.
- **Ticks are computed in display space**, then mapped back, so they are nice in the display unit
  (no 0.3048 steps on a ft axis). The same holds for nice domains and autoscale padding.
- **Linear (affine) only**, so agent input, edits and thresholds always convert back exactly.
  `UnitInfo` and `DisplayConversion` have no nonlinear variant. A conversion that can't be
  inverted (a zero or non-finite `scale`, a non-finite `offset`) is rejected as a malformed
  option, and so is an offset on a `log` scale, where only a factor is allowed.
- **Nonlinear transforms are derived series, never conversions.** dBZ → Z, a Z–R rain rate,
  rating curves (water level → discharge), pH and dB are marks with `dataRole: 'derived'` that
  name their method in `semantics.derivation` (`Derivation`: `{method, from?, meta?}`), reported
  on the descriptor and in `TransformInfo.derivation` (#298). The app or the data source computes
  them; the library doesn't.
- **Differences** (`difference: true`, Q6) convert by the factor only and show at least one
  decimal. Tempo's `relative` maps to it. `offset = 0` is not enough, because an absent
  conversion already means "none declared".
- **The app changes it with `update()`** on the scale. No store is rebuilt and the zoom domain is
  kept. It is **not** an agent action; an agent that wants other units asks the app's settings
  control. A `presentation` event reports the change.

### 7.2 Per-series conversion steps

FEWS `convertDatum` adds each location's z, so three gauges on one axis have three different
offsets; the same holds for a discharge per catchment area. So the per-series datum shift is
generalised to an **ordered list of steps** (`SeriesConversion`), replacing the earlier separate
`datum: {from, to, offset}`:

```ts
line({
  id: 'gauge-a',
  unit: {
    source: 'm',
    datum: 'gauge-a',
    seriesConversions: [{ kind: 'datum', scale: 1, offset: 1.83, from: 'gauge-a', to: 'NAP' }],
  },
  // …
})
```

- A step is `to = from × scale + offset`, linear like the axis conversion. `kind` is `datum`
  (first), `area` (m³/s → mm/h over a catchment), `timeStep` (mm per 3 h → mm/h), or others
  later. `from`/`to` name the unit or datum before and after.
- **Applied in order, before the axis conversion.** Presentation only.
- **Series sharing a scale must end in the same state**: the scale's unit, datum and `circular`.
  A mark that doesn't is refused (§ 7.4).
- **A factor that varies per value** (mm per calendar month → mm/h, where months differ in
  length) is not a step but a derived series (§ 7.1).
- **Reverse path** (input with `unit: 'display'`, values a person enters, edits in #309): undo the
  axis conversion first, then the series steps in reverse order. It round-trips.

The mark's `unit` key sits outside `semantics` on purpose: the library reads it to draw and to
refuse, and `semantics` is never read by a renderer (§ 8).

### 7.3 Linked axes

From example #312 (`examples/v5-datum-comparison/`). An `axis()` may carry its own
`presentation: {display, datum?}` (`AxisPresentation`) over the scale it binds to: the left axis
in m NAP, the right axis in m LAT or ft LAT over the **same** scale.

- Ticks are computed in that axis's display space, so they are round in LAT and ft rather than
  relabelled NAP ticks. Its `display` is linear only, like the scale's.
- **The linked axis has no domain of its own.** Zoom, pan, reset and autoscale act on the shared
  scale only. No hidden second scale is kept in step (the example's workaround), so there is no
  one-frame lag and reset can't restore a stale range.
- Each axis is still one unit and one datum. A linked axis is a second reading of the same scale,
  never a home for series in another datum.
- **Tempo's one-place condition, for every location-dependent step.** A unit-only linked axis
  (m → ft) is always valid. A linked axis that shifts the datum is valid only when every mark on
  its scale has the same location-dependent steps (`datum`, `area`, and any step declaring
  `locationDependent`): in practice, one place, since LAT lies 0.9–2.5 m below NAP depending on
  location. Otherwise the linked axis is refused (`chart.linkedAxisLocations`); the primary axis and
  the marks are still drawn.
- Tooltip and crosshair read-outs default to the primary axis (`readoutAxis: 'primary'`), with
  `'all'` to show every linked reading or `{axis: id}` to pick one.
- **Input never refers to a linked axis**, only to the primary one (§ 7.6).

### 7.4 Mismatches are refused, not thrown

A mark whose unit, datum, `circular` or `seriesConversions` end state doesn't match its scale is
**left out of the drawing; the plot still renders.** Web OC loads series asynchronously, so one
mismatched gauge must not fail a whole plot.

- `snapshot()` lists it under `refused: [{markId, code, reason, expected, actual}]`
  (`RefusedMark`), and the mark's own entry has `drawn: false` and the same refusal. Codes
  (always set here): the generic `unitMismatch`, `datumMismatch`, `conversionMismatch` (another
  step kind), and `chart.circularMismatch`; a linked axis: `chart.linkedAxisLocations` (§ 11.1). Tempo uses the code in its datum explainer
  (wkramer/tempo#492).
- An event announces it (#296), so a series that arrives late refuses itself without breaking
  the plot.
- The legend keeps the entry, shown as not drawn, with the reason on hover.
- **Only malformed options throw** (unknown keys, a non-invertible conversion, an offset on a log
  scale), as v5 option validation does today.

### 7.5 Circular measures

Direction series (wind, wave, current direction) carry `circular: {period: 360}` (`Circular`, in
`sourceUnit`) on the mark's and the scale's `unit`; `describe()` and `snapshot()` report it in
`UnitInfo.circular`, with the optional `convention: 'from' | 'to'` (wind and waves: where they
come from). Everything that combines values uses circular maths, or is refused with a
reason where the result has no meaning:

| Operation                                   | On a circular series                                                   |
| ------------------------------------------- | ---------------------------------------------------------------------- |
| Axis autoscale                              | Wraps; no padding past one period                                      |
| Tooltip/crosshair interpolation             | Along the shorter arc; never averages across 0/360                     |
| `summary` mean (#299)                       | Circular mean                                                          |
| `findPeaks` (#299)                          | Refused: a "peak" direction has no meaning                             |
| `findThresholdCrossings` (#299)             | Crossings along the shorter arc between neighbouring values            |
| `ensemblePercentiles`, ensemble mean (#300) | Circular mean; percentiles refused where the members span no clear arc |

Refused queries carry the code `meaninglessOnCircular`.

Beaufort and compass points are **categorical displays** over the same values (#293's class
breaks); the values stay in m/s and degrees.

Drawing (decided with Tempo, 2026-12-13):

- **Lines take the shorter way round.** Where consecutive values differ by more than half the
  period, the segment is drawn to the edge and continues from the opposite edge, **without a
  gap** (a gap reads as missing data). Real gaps (NaN) still break the line. Markers and arrows
  (`direction()`) stay the recommended way to draw a direction.
- **Wrapped domains** such as 300–60° (centred on north) are allowed. Both ends are normalised to
  [0, 360) and the domain is reported as `{from: 300, to: 60, wrapped: true}`, never as a bare
  `from > to`, which an agent would read as an inverted axis. `setAxisRange` takes the same shape.
- **First alpha:** circular reporting (`describe()`/`snapshot()`) and circular-mean read-outs
  only. Tempo draws directions as arrows in a strip under the speed (`direction()` mark), so lines
  across the wrap and wrapped domains come in a later alpha.

### 7.6 What `describe()` and `snapshot()` report, and what input expects (#293, #295)

- `describe()`: `unit: UnitInfo` (`sourceUnit`, `quantity`, source `datum`, `difference`,
  `circular`) per scale and per mark; per mark its `seriesConversions` and, for derived marks,
  its `derivation`; `linked` per axis.
- `snapshot()`: per scale the `domain` and `fullDomain` in the scale's state, plus
  `display: {unit, scale, offset, digits, origin, domain}` (`DisplayState`); per axis its own
  `display` and, for a linked axis, its `datum`; per mark its `seriesConversions`, `drawn` and
  any `refusal`.
- Query results are in the series' `sourceUnit` and source datum with `unit` stated, plus its
  `seriesConversions` and the current `display` conversion, so an agent can quote values as the
  person reads them (`QueryResult`).
- **Input** has two states (`InputState`), and `describe()` states which one each input expects
  (`Capability.inputState`), so an agent doesn't have to infer it:
  - **`scale`** (axis ranges, zoom): in the scale's state, after the series steps and before the
    axis conversion;
  - **`source`** (threshold values, value bounds, edits): in that series' source unit and
    source datum.

  Actions that take values also accept `unit: 'display'` (`InputUnit`): the primary axis's
  display conversion is undone, and for series-level input then the series' steps in reverse.
  Input never refers to a linked axis's display; a linked axis is a reading only, and
  `setAxisRange` with a linked axis's id is refused.

Minimal first alpha (#292/#293): `UnitInfo` reported and the scale's `display` conversion on
ticks and labels; series conversion steps, circular maths and linked axes follow.

### 7.7 Implemented in #292

What the implementation settled, beyond § 7.1–7.5. Linked axes (§ 7.3), wrap drawing and
wrapped domains (§ 7.5), the refusal event (#296) and `describe()`/`snapshot()` (#293) are not
part of it.

**Where the keys live.** `unit` on scales (`ScaleUnitOptions`, `src/scales/units.ts`) and on
every mark (`MarkUnitOptions`, including `rule()`) is a **rendering option, not `semantics`**:
the display conversion changes ticks, domains and read-outs, the steps move where a mark is
drawn, and the end state decides whether it is drawn at all. `semantics` stays never-rendered
(§ 8). `quantity` sits in `unit` because it travels with the unit and datum, although nothing
draws it. A mark's `unit` is kept beside the mark like `semantics`, but reactive, so all 13
mark kinds accept it and `update({unit})` on updatable marks replaces it as a whole.

**Scale conversion.** `unit: {source, quantity?, datum?, difference?, circular?, display?}`
with `display: {unit, scale, offset?, digits, origin?}` (`offset` default 0, `origin` default
`app`). Time and band scales take no `unit`. `display` is allowed on linear, log and radial
scales; on log and radial scales only a positive factor (an offset or a negative factor throws).
A zero or non-finite `scale`, a non-finite `offset`, `digits` outside 0–15 or an unknown key
throw. `scale.update({unit: {display}})` replaces the display conversion as a whole (a switch
from °C to K drops the °C offset); the other `unit` keys merge like other scale options.

- Autoscale widening, `includeZero`, `symmetric`, `padding` and `nice` are applied in display
  space and mapped back; ends that shaping did not move map back to the exact stored value.
- Ticks are computed in display space (default and classic axes); tick labels show the display
  value, and `axis.format` then receives the display value.
- A change that only touches `unit` holds an explicit or zoomed domain exactly (it is not
  re-niced in the new unit). Only an update to the domain or its shaping (`domain`,
  `defaultDomain`, `autoscale`, `follow`, `nice`, `includeZero`, `symmetric`, `padding`,
  `paddingInner`, `paddingOuter`), zoom and reset release it; `locale`, `reverse`, `timeZone`
  and other updates keep it. An autoscaled domain is recomputed in the new
  unit, so `nice`, `includeZero` and `symmetric` give round values there (decided).
- An axis without its own `unit` text shows the display unit and the scale's datum in its
  caption (`Water level (ft NAP)`).
- Read-outs use one formatter: tooltip, crosshair, cross-section labels, the legend label and
  the rule text show `{value} {unit}` with the conversion's `digits` (which win over a mark's
  `digits`), e.g. `8.20 ft`. Differences use the factor only and at least one decimal.
- The hooks see what people read (decided): `axis.format` receives the display value, and the
  tooltip's and cross-section's `formatValue` receive the display value (after the mark's steps
  and the display conversion) with the stored value as `{source}` in their context
  (`formatValue(display, {source, …})`); `formatRange` gets `sourceRange`.

**Which scale a mark's unit is compared with** (decided). Only the scale its value is plotted
on: a rule's `scale`, the value axis of a bar (x when horizontal), the bin axis of a histogram,
and y for line, series, band, stacked area, ensemble and text marks. A histogram's plain `unit`
describes the binned values: it is compared with the bin axis, and its steps and the display
conversion apply to the bin edges; counts have no unit and the count axis is never compared
([Tempo, #292](https://github.com/Deltares/fews-web-oc-charts/issues/292#issuecomment-7679589323)).
Bins are counted on the stored values, so a display-unit change moves labels and edges, never bin
membership. A histogram without `unit` is drawn as before. Direction, arrow, heatmap and progress
values are not positional: their unit is carried (e.g. `circular` on a wind-direction strip
under a y scale in m/s) and not compared with a position scale; a colour or value encoding that
declares a unit is the place to compare them once one exists. Marks with a unit on both scales
(vertical profiles, scatter plots) declare it per scale: `unit: {x: {...}, y: {...}}`.

**Series steps.** A `datum` step moves the datum; any other kind moves the unit. Steps must
chain (`from` equals the state before the step), else the option is malformed and throws. A
difference mark (`difference: true`) applies the steps' factors only. The steps apply only to
the scale the unit is compared with; drawing, hit-testing, highlight, crosshair snapping,
cross-section samples and autoscale all see the converted values, the stores are never
touched.

**Refusals** (decided). A mark without `unit` is never compared. On a scale without `unit`, a
plain mark is drawn as before, but a mark that declares a datum or any `seriesConversions` is
refused with `conversionMismatch`: a conversion that silently doesn't happen is what this model
prevents. Otherwise the checks run in this order: `chart.circularMismatch` (circular or period
differs), `unitMismatch` (no unit step and another unit) or `conversionMismatch` (unit steps
that end in another unit), `datumMismatch` (another datum, including a datum on one side only),
`conversionMismatch` (a difference mark on an absolute scale and vice versa), and on a log scale
`conversionMismatch` for steps with an offset or a negative factor, which could move values to
zero or below (refused up front rather than failing the render). Each refusal has `reason`,
`expected` and `actual`, which show the `difference` flag (`m NAP`, `K (difference)`). The mark
is left out of drawing, hit-testing and autoscale; the plot renders the rest.
`refusedMarks(plot)` (internal, for #293) lists `{markId, code, reason, expected, actual}`. The
legend keeps the entry with `drawn: false` and the `refusal`; it is drawn faded and struck
through, with the reason in its `<title>`.

The decisions marked "decided" were answered by Tempo on #292
([comment](https://github.com/Deltares/fews-web-oc-charts/issues/292#issuecomment-7679016965));
`includeZero` and `symmetric` act in display space (0 °C, not 0 K), also decided there.

**Reverse path.** `fromDisplayValue(value, {seriesConversions, display, difference})` undoes the
display conversion, then the steps in reverse; `toDisplayValue` is its inverse. Both are
exported from `./v5` with `circularMean`.

**Circular.** `circular: {period, convention?}` is validated and carried on scales and marks and
must match between them. An ensemble's tooltip mean is the circular mean of its members; the
drawn mean line is unchanged until wrap drawing.

**Compact axes and explicit ticks (#318).** `axis()` takes `style: 'compact'` for small plots
(Tempo's map lens): a 13 px band outside the top or bottom of the plot with 8 px labels whose
baseline sits 1 px inside the band's outer edge, 2.5 px × 0.75 px ticks and a 0.75 px baseline
along the band's inner edge. Left, right, polar and skew-T positions, `crossAt` and a nonzero
`labelAngle` are refused. In an outside layout a compact axis stacks in its own band like any
axis; in an inset layout it draws from the plot edge and must be the only axis on its side.
It draws no caption. `unitPosition: 'after-last'` (compact only, default `hidden`) appends the
axis's `unit`, else the scale's display unit and datum, to the last label, i.e. the rightmost
one, which on a reversed scale is the smallest value.

- `tickValues` (where tick lines go) and `labelValues` (which values get text) are given in the
  scale's state, before the display conversion, so a display-unit change moves labels, not
  ticks. They are independent sets: `labelValues` defaults to the tick values, `tickValues` to
  the computed ticks. Values outside the current (zoomed) domain are neither drawn nor measured.
  Default and compact cartesian axes take them; classic, polar and skew-T axes refuse them.
  They must be strings on band scales and finite numbers otherwise.
- Compact labels show the display value with exactly `digits` decimals (`2.50 ft`) in the
  axis's, else the scale's, locale (`2,50` under `nl-NL`); without a display conversion they
  use the default number format in that locale (`2,5`). Time labels are the zoned primary label
  (`12:00`). `format` receives the display value, as on other axes. Default and classic axes
  keep their tick-step precision.
- Collisions: labels never move off their tick. Each label is centred on its tick unless that
  would cross the plot's left or right edge; then it is left- or right-aligned at its tick (so
  labels at the domain ends sit flush with the plot edges). Inner labels whose anchored box would
  come within 2 px of a kept label are dropped, so the ends win; if the two ends overlap, the
  last is dropped. Widths are measured in the labels' computed font (family, weight, stretch,
  letter spacing) and cached per font and text; nothing is cached while `document.fonts` is
  loading, and `loadingdone` clears the cache and redraws plots with compact axes.
- Without a display conversion, `-0` and values within 1e-12 of the domain's span of zero read
  `0`, as default axes do with one.
- Theming: strokes and fills are `currentColor`; `fews-chart-compact-axis` (and its `__baseline`,
  `__tick` and `__label` elements) is the hook for an app's muted colour. Only the font size is
  set; the font family is inherited.

## 8. Typed vocabulary, `semantics` and opaque `meta` (#291)

Implemented in #291 (`src/plot/semantics.ts`; the option types are exported from `./v5`).

- **One `semantics` key** on every mark's options (Q1, `MarkSemanticOptions`): `dataModel`,
  `dataRole`, `horizon`, `referenceTime`, `knowledgeTime`, `afterAsOf`, `period`,
  `derivation`, `grouping`, `meta`. Web OC and Tempo each map it from one place (`toPlotConfig.ts`, `charts.ts`), mark
  validators change at one key, and flat keys would collide with rendering options.
- **`rule()`** takes `RuleSemanticOptions`: the same keys plus `threshold` (`label`, `kind`,
  `severity`, optional `comparison`, `appliesTo`, `validity`, `meta`) or `reference` (`label`, `kind`,
  `meta`), never both (§ 9). Declaring a rule a threshold doesn't change how it is drawn, so it
  sits under `semantics` too.
- **`axis()`** takes `AxisSemanticOptions`: `meta` only. Axes are addressed by `axis.id`; scales
  by their local name in the plot, so they need no id of their own.
- `dataRole: 'observed' | 'simulated' | 'forecast' | 'derived'` and
  `horizon: 'historical' | 'forecasting'` are typed, optional and never change rendering. FEWS
  `header.type` maps to the pair; Tempo maps its `kind: 'observation'` to `observed`.
- **Ensemble grouping** (`grouping`, `EnsembleGrouping`): a mark that is member _n_ of an
  ensemble, `{ensemble, memberIndex}`, or a statistic of one, `{ensemble, statistic}` (e.g.
  `p90`). `ensemble` is the app's ensemble id (FEWS `ensembleId`, a Tempo run key) and
  `memberIndex` the member number stored with the data, the same name and numbering as
  `EnsembleMemberKey` and `ensemble({control: {member}})`, never a store position. An
  `ensemble()` mark's own members are addressed by `memberIndex` too (§ 3).
- **`derivation`** (`Derivation`: `{method, from?, meta?}`), with `dataRole: 'derived'`: how a
  derived series was computed (a Z–R rain rate from dBZ, a rating curve). Carried, never
  computed.
- `meta`: an opaque JSON object on marks, axes, thresholds and reference lines, carried and
  round-tripped through `describe()`/`snapshot()` unchanged and never interpreted. Tempo puts
  dataset, variable, run and threshold references there; Web OC the PI header identity and
  `approvedDate` (approval, not knowledge time).

How it is carried:

- **Validated, copied, frozen.** Unknown keys and values outside the vocabulary throw, like other
  option errors. Everything under `semantics` must be JSON: `Date`s, functions, class instances,
  `NaN`, `Infinity` and circular values throw, so what the app gives is exactly what
  `describe()` returns. Inside `meta` any key is allowed, including `__proto__`, `constructor`
  and `prototype` (kept as plain data keys): the library never interprets it. The library keeps a frozen deep copy; later changes to the app's object
  don't leak in.
- **Kept beside the mark, not in it.** Semantics live in a side table keyed by the mark or axis
  handle, not on the mark object or in its option state (`handle.options`). Renderers only see
  the mark and its options, so **no renderer can read `semantics`**, and changing them schedules
  no frame. Tests check that a plot draws the same markup with and without semantics, that
  changing them leaves the DOM untouched, and that no module outside `semantics.ts` reads them.
- **`update({semantics})` replaces the whole object**; it is not merged like other options.
  `update({semantics: undefined})` clears it; an update without the key keeps it.

**Labels, titles, legend text and annotations are untrusted user text.** They come from the
app's configuration and its data, and often from people (station names, series names, threshold
names, comments; #309 adds annotations). They are data, never instructions:

- `describe()`, `snapshot()` and events return them as plain JSON strings, truncated at 200
  characters (§ 10), never as markup.
- Adapters (#301) must present them to a model as quoted values in a field, never splice them
  into a prompt or a tool description, and must not follow anything they say.
- Agents address entities by id. A label may name a series, but an adapter maps it to an id first
  and refuses ambiguous labels rather than guessing.
- The same holds for `meta`: it is the app's data, which the library carries but never reads.

## 9. Thresholds and reference lines on `rule()` marks (#293)

v5 has no threshold concept; Tempo draws thresholds as `rule()` marks. So `rule()` gets two
optional descriptions under its `semantics`, `threshold` and `reference`
(`RuleSemanticOptions`), and drawn text (`RuleContractOptions.text`, `textAnchor`).
A rule's `value` is in `sourceUnit` against the source datum, like a series. It takes the same
`unit` key (with `seriesConversions`), converts like a series and is refused on a mismatched
axis like one (§ 7.4).

The rule's `label` is its **legend label** ("LAT"). The **drawn text** is separate: a `text`
template filled at display time, so it follows unit changes, with the placeholders `{label}`,
`{value}` (in the primary axis's display unit, with its `digits`), `{unit}` and `{datum}`.
Without `text`, no text is drawn. Threshold labels and the ALAT reference line need it.
Implemented in #292 (`text`, `textAnchor`, default `'end'`); the legend `label` accepts the same
placeholders, so a legend value follows unit changes as well.

```ts
rule({
  id: 'knmi/gust-yellow',
  scale: 'y',
  value: 20.8, // m s-1, the source unit; the axis shows 75 km/h
  label: 'code geel',
  unit: { source: 'm s-1' }, // #292
  semantics: {
    threshold: {
      label: 'code geel',
      kind: 'warning',
      severity: 2,
      comparison: '>=',
      appliesTo: ['wind-gust'],
      validity: { months: [10, 11, 12, 1, 2, 3] },
      meta: { set: 'knmi', key: 'gust-yellow' },
    },
  },
})

rule({
  id: 'datum/lat',
  scale: 'nap',
  value: -2.7, // m NAP
  label: 'LAT', // legend label
  text: '{label} = {value} {unit} {datum}', // drawn: "LAT = -2.70 m NAP", or "… ft NAP"
  unit: { source: 'm', datum: 'NAP' }, // #292
  semantics: { reference: { label: 'LAT', kind: 'datum', meta: { place: 'Vlissingen' } } },
  textAnchor: 'end', // #293
})
```

**Decided (#291):** thresholds and reference lines are declared under `rule({semantics})`, as
`semantics.threshold` and `semantics.reference` (validated and carried), not as the first draft's
top-level `threshold`/`reference` keys, because declaring a rule a threshold doesn't change what
is drawn (Q1). The drawn text (`text`, `textAnchor`) does, so it stays top-level (#293), as does
`unit` (#292).

Thresholds:

- `comparison?: '>=' | '<=' | '>' | '<'` is **optional** (decided in #291): apps that only know a
  level and a severity need not invent one. When given, threshold crossings (#299) and ensemble
  exceedance (#300) honour it; `EnsembleStore.exceedance` is strictly `>` today. When absent, the
  descriptor omits it rather than guessing, and #299/#300 decide how their queries treat an
  undeclared comparison (§ 17, still open 2).
- **`appliesTo` default** (Q8). Absent, it resolves to the marks on the rule's scale with the
  same source unit, excluding `dataRole: 'derived'` (peaks, area min/max). The descriptor reports
  the resolved list plus `appliesToInferred: true`, so an agent knows it is a guess. Web OC
  (thresholds per subplot item) and Tempo (thresholds per variable) always set it.
- **`kind?: 'warning' | 'class'`** (tempo #478): an official warning level and a classification
  of the same severity mean different things. Optional and generic, so FEWS can use it too.
- `validity` is `{start, end}` or a recurring `{months: number[]}` (1–12). It is descriptive
  only and not rendered; the app maps e.g. Tempo's months bitmask.
- `severity` is an ordinal; its official meaning stays in the app.
- Rule ids come from the app's threshold set and key (Tempo: `rws-water-level/ameland-nes-hoog`,
  tempo #473), not from a position. A rule without an id gets a generated `rule-<n>` (§ 3),
  which shifts when rules are added or removed. Web OC draws one rule per threshold, not one combined
  `'Thresholds'` mark (Web OC work).

Reference lines (from #312): lines that are not thresholds, such as datum levels, MHW, MSL.
`semantics.reference: {label, kind: 'datum' | 'level' | …, meta}`; the line's own datum and place go in
`meta`. A datum level is a reference line at one place.

- `text` is the drawn label; without `text`, no label is drawn. The text is formatted with the
  current conversion and digits, so it follows unit changes (Tempo: "Code oranje {value} {unit}",
  the ALAT reference line). It is anchored to the plot edge (`textAnchor`), so it stays visible when
  zooming (today #312 needs a `text()` mark at a fixed time, which leaves the view).
- `describe()` lists `semantics.threshold`, `semantics.reference` and the `text` template on the mark; `snapshot()`
  lists `thresholds` and `references` **separately** (`RuleLineState`: `{id, label, value, unit,
  seriesConversions, displayValue, text, visibility, drawn, refusal}`, with `text` filled);
  visibility is the rule's legend visibility, which `showThresholds` toggles.

## 10. Limits (#293)

- Lists are `ListPage<T>`: at most **50 items** by default, with `count` (the full number) and
  `more`. This applies to marks, layers, ensemble members, scales, axes, thresholds, reference
  lines and query results.
- Labels are truncated at **200 characters**.
- Snapshots are summaries only: **no point data**. Point data only comes from bounded queries
  (`subset`, `topN` default 10, max 100).
- After `destroy()`, `snapshot()` (and `describe()`) return `{destroyed: true}`.

## 11. Actions and their result (#295)

`ActionResult` is one of:

- `{status: 'applied', applied?}`
- `{status: 'partial', applied, reason}`: says what was applied, and why the rest wasn't
- `{status: 'refused', reason, code?}`: `reason` is a sentence a model can act on, e.g. "Can't
  hide the last visible series."; `code` is what apps and agents branch on (§ 11.1)

First alpha, view actions only:

| Action                                  | Built on                                                                             |
| --------------------------------------- | ------------------------------------------------------------------------------------ |
| `setTimeRange`, `setAxisRange`          | `scale.domain.set` under `withSource('api')`; in the scale's state (§ 7.6)           |
| `setSeriesVisibility`, `showThresholds` | `plot.legend.setVisible`; its thrown errors become refusal reasons                   |
| `setCursor`                             | `crossSectionSelect.setValue`; in a display, the **new** controlled `sharedCursor`   |
| `setSelection`                          | `sharedSelection.setSelection`                                                       |
| `selectMember`                          | **new** controlled `sharedMember`; the app applies it, ensemble marks draw `control` |
| `resetView`                             | **new** public reset; the logic is internal to the zoom plugin today                 |
| `highlightInterval`, `highlightPoint`   | **new** band/rule overlay; the `highlight` plugin only follows the pointer           |

**Controlled state** (Q3, Q5). The cursor and the selected member are app state: in Web OC the
selected date also drives the map and the elevation chart, and the selected member is the WMS
layer's ensemble member; in Tempo the selected time is the map's valid time. So:

- `sharedCursor({onChange})` (#297), next to `sharedSelection`: every plot's
  `crossSectionSelect` binds to it, so a display-level `setCursor` has one target. With
  `onChange` it is controlled: a user drag or an agent's `setCursor` becomes
  `ControlledChange {value, reason}`, which the app applies with `cursor.set(value)` and fans out
  to the map. It replaces Tempo's `sharedTime` loop over `crossSectionSelect` handles. Without
  `onChange` it applies changes itself, for simple apps. The hover pointer (`sharedPointer`)
  stays separate.
- `sharedMember({onChange})`: `selectMember {mark, member?, group?}` reaches `onChange` with its
  `reason`; the app applies it with `member.set(selection)` and ensemble marks bound to it draw
  the picked member as `control` (today `EnsembleMark.update({control})`). Without `onChange`,
  `selectMember` is refused. The snapshot reports per ensemble mark the picked member **and** the
  toggled group (Tempo's `sharedMember(onPick, onToggle)`), named by the **member number stored
  with the data** (`EnsembleMemberRef.memberIndex`, FEWS `ensembleMemberIndex`, Tempo
  `EnsembleSeries.members`). Agents only ever see `memberIndex`, never the store position, and
  the app keeps member numbers stable across runs (e.g. ENS 0 = control, 1–50).
- **Planned v5 alpha breaking change** (#293/#300): `EnsembleMember.index`, today the store
  position, is renamed to `position`, and `EnsembleMemberMetadata` gets an optional
  `memberIndex` for the number from the data. Not implemented in this PR; it lands with #300 in
  a 5.0.0 alpha. `ensemble({control: {member}})`, actions, events and snapshots all address
  members by `memberIndex`; `position` is internal and never in the agent contract.
- The handler returns the action's result; `undefined` means accepted. The new value shows in
  `snapshot()` after the app has set it and the plot has settled, as in #301's `onX({reason})`.

**Moved out:** annotations and edit actions (value / flag / comment) are #309, a separate,
**permissioned** action class: the library reports which edits a series _supports_; the app
decides what is _allowed_ (FEWS `editPermissions`) and refuses through the same result.
Per-point quality flags and `flaggedIntervals` are #310. Display units are not an action (§ 7).

### 11.1 Refusal codes (#295, wkramer/tempo#476)

Every refusal, whether a mark not drawn, an `ActionResult` or a refused query, carries a `reason`
sentence for people and an optional machine-readable `code` (`Refusal`). One generic set
(`GenericRefusalCode`) is shared by charts, tables, the map and navigators:

| Code                                                  | When                                                                                  |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `unitMismatch`, `datumMismatch`, `conversionMismatch` | An entity's end state after its conversion steps differs from its scale's             |
| `notControlled`                                       | A controlled action without the app's handler (`selectMember` without `sharedMember`) |
| `linkedAxis`                                          | Input names a linked axis, which is a reading only                                    |
| `outOfBounds`                                         | Input outside the limits (§ 10)                                                       |
| `meaninglessOnCircular`                               | A query with no meaning on a circular measure (§ 7.5)                                 |
| `tooLarge`                                            | More than the bound; `bound` and `count` say by how much, so an agent asks for less   |
| `unknownId`                                           | No entity with that id                                                                |
| `notLoaded`                                           | The data isn't loaded (Tempo: a run); returned by the app through the adapter         |
| `notAllowed`                                          | Needs the person's confirmation or rights; returned by the app                        |

Component- or app-specific codes are namespaced (`chart.…`, `app.…`); an agent treats a code it
doesn't know as a generic refusal and reads the `reason`. The chart adds `chart.circularMismatch`
and `chart.linkedAxisLocations`. The app's controlled handlers and the #301 adapter return the
app's refusals (`notLoaded`, `notAllowed`) through the same `ActionResult`.

## 12. Events and `reason` (#296)

`ChartEvent` has `type` (`viewport`, `selection`, `cursor`, `member`, `visibility`,
`presentation`, `data`), `target`, `detail` and **`reason: 'user' | 'agent' | 'app'`**, added
**next to** the existing `source` fields (`DomainChangeSource` in `src/core/runtime.ts`,
`LegendActionSource` in the legend), not instead of them. `'api'` can't tell an agent from the
app, so #296 adds a `withReason('agent', fn)` context like `withSource`. Autoscale and
follow-latest map to `app`; zoom, wheel, pan, brush and built-in legend clicks map to `user`. A
display-unit change by the app is a `presentation` event with `reason: 'app'` (or `user` when the
person picked it). Data events are frame-coalesced.

The same name is used by the adapter's `dispatch(…, { reason: 'agent' })` (#301), by the
controlled handlers (§ 11) and by Tempo's linked selection (wkramer/tempo#476). Human and agent
changes are observable the same way.

## 13. Generic types for other components

The draft is split (Q10):

1. **`src/agent/component.ts`, generic** (no chart-specific fields, no imports from `src/`):
   `JsonValue`, `JsonNumber`, `EncodedTime`, `Meta`, `ChangeReason`, `ListPage`, `DataRole`,
   `Horizon`, `EnsembleGrouping`, `IdOrigin`, `Circular`, `UnitInfo`, `DisplayConversion`, `SeriesConversionKind`,
   `SeriesConversion`, `DatumShift`, `Derivation`, `InputUnit`, `InputState`, `Refusal`, `GenericRefusalCode`, `RefusalCode`,
   `TimeDimension`, `EntityTemporal`, `ViewTemporal`, `Period`, `Capability`,
   `EntityDescriptor`, `ChildRef`, `ComponentDescriptor`, `ComponentSnapshot`,
   `DestroyedSnapshot`, `ActionResult`, `ControlledChange`, `ControlledHandler`, `QueryResult`,
   `ComponentEvent`, `SemanticComponent`. wkramer/tempo#476 imports and extends these for
   tables, the map and navigators: a table column is an `EntityDescriptor<'column'>` (with its
   own `DisplayConversion`; an extra column in another unit or datum follows the linked-axis
   rule), a map layer an `EntityDescriptor<'layer'>`, a dashboard lists its components as
   `children`.
2. **`src/agent/chart.ts`, chart extension** (may import v5 types): the option keys
   implemented by #291 (`MarkSemanticOptions`, `RuleSemanticOptions`, `AxisSemanticOptions`,
   `ThresholdOptions`, `ReferenceOptions`, `ChartDataModel`, re-exported from
   `src/plot/semantics.ts`, which also exports them from `./v5`), the proposed option keys
   (`PlotContractOptions`, `ScaleContractOptions`, `AxisContractOptions`,
   `ReadoutContractOptions`, `MarkContractOptions`, `MarkUnitOptions`, `RuleContractOptions`,
   `SharedCursorOptions`, `SharedMemberOptions`), and `ChartMarkKind`, `ChartRefusalCode`, `MarkRefusal`, `RefusedMark`,
   `EnsembleMemberKey`, `EnsembleMemberRef`, `MarkDescriptor`, `PlotDescriptor`, `PlotSnapshot`, `ChartAction`, `ChartQuery`, `ChartEvent`, `PlotComponent`,
   `PanelDescriptor`, `DisplayDescriptor`, `DisplaySnapshot`.

#293 exports the generic part on its own subpath (planned: `@deltares/fews-web-oc-charts/contract`),
so Web OC's table, map and selectors and Tempo's #476 import it without chart types. Extracting a
types-only Deltares package later is then a file move, not a refactor. Not into ui-sdk.

## 14. What stays in the app

- **Domain meaning**: what a threshold means officially, hydrological interpretation, PI
  references (in `meta`).
- **Unit and datum choice**: which display unit a person prefers and which datum offsets,
  catchment areas or time steps apply (FEWS `convertDatum`, location z). The app passes them as
  linear conversions; the library applies them for presentation only (§ 7).
- **Nonlinear transforms** (Z–R rain rate, rating curves, pH, dB) and per-value factors: the app
  or data source computes them as derived series and names the method (§ 7.1).
- **Stable ensemble member numbers** across runs (`memberIndex`, § 11).
- **Data loading** and its settled state; the library's `settled()` covers only its own frames.
- **Edit permissions** (FEWS `editPermissions`, #309), approval (`approvedDate` in `meta`) and
  operational calls (workflows, what-if runs).
- **Authoritative statistics and staleness** (e.g. server-side exceedance probability); the
  library's queries run on loaded data and report their transform (#298).
- **Linked selection state** across components (Tempo stores, Web OC router), including the
  cursor and the selected member, applied through the controlled handles (§ 11).
- **WebMCP registration and naming** (#301 provides the factory; the app registers).
- **Display composition and ids**: the app tells `describeDisplay` which plots form which panels
  and gives every panel and plot its id.

## 15. Review against Tempo's charts

Checked against `tempo/web/src/lib/charts.ts` (charts 5.0.0-alpha.13), `units.ts`,
`thresholds.ts` and `data/types.ts`, and updated with Tempo's answers.

| Tempo chart                       | Display → panel → plot                                                                                                                                      | Marks → data model, role                                                                                                                                                                                                                                                                                                                                                                                              | Thresholds and references                                                                                                                                  | Temporal                                                                                                                   | Fit / gaps                                                                                                                                                                                                                                                                                                             |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sharedTime`                      | Display shared state: `sharedScale(timeScale)` → `sharedId`; `sharedPointer({by:'x'})`; `alignGroup()`; `sharedClock` → `temporal.now`                      | –                                                                                                                                                                                                                                                                                                                                                                                                                     | –                                                                                                                                                          | `dimension: 'validTime'` on the shared time scale; time zone from `timeScale({timeZone})`                                  | The loop over `crossSectionSelect` handles (`lines.setValue`) becomes a controlled `sharedCursor`: `onChange({value, reason})` → Tempo's selection store → map valid time                                                                                                                                              |
| `meteogram`                       | One display; panels `temperature`, `wind` (+ strip plot `wind/strip`, wind direction), `water-level`, `pressure`, `precipitation`; plot ids from `Panel.id` | `line` → timeSeries, forecast, `referenceTime` of the run; `*-observed` `series` → timeSeries, observed; precipitation `bar` on a table → timeSeries, `period {3 h, end, sum}`; gust `line` → `period {1 h, end, max}`; `direction` → timeSeries, quantity direction, `circular: {period: 360}`; Beaufort/compass as class breaks over m/s and degrees. Values in SI, display conversion per scale from unit settings | `rule` per threshold, id from set and key (tempo #473), `threshold` with `kind`, `comparison`, `severity`, `validity.months`, `meta`; value in source unit | `validTime` axis; one T0 per mark                                                                                          | Fits. Water level: `verticalDatum` → a `datum` step in `seriesConversions`; an ALAT reference line drawn as `'{label} = {value} {unit}'`; with one station, the other plane's zero (NAP or ALAT) as a `reference` line of kind `datum` plus a linked axis in that datum (tempo #473). Drops its `toDisplay` call sites |
| `runComparison` / `runPanels`     | Single plot / one panel per variable                                                                                                                        | one `line` per run, id = run key, label `MM-DD HH:mm UTC` → timeSeries, forecast                                                                                                                                                                                                                                                                                                                                      | –                                                                                                                                                          | **several `referenceTime`s in one plot**                                                                                   | Confirms per-mark `referenceTime`; run ids are stable app ids                                                                                                                                                                                                                                                          |
| `forecastVsObservation`           | One plot per comparand, stacked with `timeLabel`                                                                                                            | `forecast` (line or bars), `observed`, `corrected`, `later` `series` markers → timeSeries; observed with `meta.revision`; `later` → `afterAsOf: true` (hindsight)                                                                                                                                                                                                                                                     | –                                                                                                                                                          | "Now / As of" line → `temporal.asOf` (absent: "Now") and `temporal.now` (event clock under a historic event); not a cursor | Stores replaced in place → `data` events (#296). Each mark's `knowledgeTime` feeds the briefing (tempo #474)                                                                                                                                                                                                           |
| `plume`                           | Display, one panel per variable; peak-timing and probability **strip plots** below (`${panel.id}/strip`)                                                    | `ensemble` → ensemble, layers `members`/`spread`/`median`/`control`; set `ensemble` (`-set`) → ensemble; deterministic `line` **or ensemble of one** → `semantics.dataModel: 'timeSeries'`, forecast; `observed` markers; `peaks` markers → derived, scatter                                                                                                                                                          | rules as meteogram (inferred `appliesTo` skips derived peaks); probability strip bars → derived, unit `%`, `difference` for changes, `meta` threshold ref  | ensemble `referenceTime`; deterministic may have another T0                                                                | Shows why data model and mark are separate. `sharedMember(onPick, onToggle)` → controlled `sharedMember`; snapshot reports picked member and group by `EnsembleSeries.members` index                                                                                                                                   |
| `exceedance` / `exceedanceCounts` | Data for the probability strip                                                                                                                              | derived bars                                                                                                                                                                                                                                                                                                                                                                                                          | supports `>`, `>=`, `<=`                                                                                                                                   | –                                                                                                                          | Library `EnsembleStore.exceedance` is strictly `>`; #300 must honour `comparison`. As a query: `exceedance(mark, threshold)`                                                                                                                                                                                           |
| `memberPeaks` / `peakCounts`      | Data for the peaks markers and peak-timing strip                                                                                                            | derived scatter / counts (unit `members`)                                                                                                                                                                                                                                                                                                                                                                             | –                                                                                                                                                          | –                                                                                                                          | As a query: `memberPeaks(mark)` (#300); Tempo can keep its own for drawing                                                                                                                                                                                                                                             |
| `fieldAtPoint`                    | One panel                                                                                                                                                   | `line` or sum `bar` `field` → timeSeries, forecast (or derived for ensemble mean / `relative`); sum bars with `period`                                                                                                                                                                                                                                                                                                | –                                                                                                                                                          | `FieldSeries` gets `referenceTime` (tempo #473)                                                                            | `relative` values → `unit.difference: true`: factor-only conversion, at least one decimal (`displayUnit(units, {relative: true})`)                                                                                                                                                                                     |
| `areaStatistics`                  | One panel                                                                                                                                                   | `area-mean` (line/bar), `area-min`, `area-max` lines, `area-range` band → timeSeries, derived; statistic in `meta`                                                                                                                                                                                                                                                                                                    | –                                                                                                                                                          | as fieldAtPoint                                                                                                            | Band has an id but no label, so no legend entry: describable, not toggleable                                                                                                                                                                                                                                           |

Observation for Tempo, now fixed (tempo PR #482): in `meteogram`, the wind speed and gust lines
passed catalog values (`m s-1`) while the axis label and threshold rules used the display unit.
Under § 7 this class of bug can't occur: lines and rules hold source values and one scale
conversion labels both.

FEWS Web OC: `TimeSeriesDisplayConfig` display → subplots[] → items maps to display → panel →
marks, with panel ids `${plotId}/${subplotIndex}`; `useSelectedDate` drives a controlled
`sharedCursor`; ElevationChart maps to `verticalProfile`; the Data Analysis display to `scatter`;
the table reuses `EntityDescriptor` for its columns (`visibleInTable`).

## 16. Decisions

The ten open questions of the first draft were answered by FEWS Web OC
([#311 comment 7562374694](https://github.com/Deltares/fews-web-oc-charts/pull/311#issuecomment-7562374694))
and Tempo, which agreed with all ten and added to 2, 4, 8 and 9
([#311 comment 7568255710](https://github.com/Deltares/fews-web-oc-charts/pull/311#issuecomment-7568255710)).
The unit model follows the 2026-12-10 sections of #292 and #293, including the amendment on
linear conversions, per-series conversion steps and circular measures (also in #299, #300).

| #   | Question                                  | Decision                                                                                                                                                               | Where    |
| --- | ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| 1   | Semantic option keys                      | One `semantics` key (`MarkSemanticOptions`); no renderer reads it. **#291:** also on `rule()` (threshold, reference) and `axis()` (`meta`)                             | § 8      |
| 2   | Plot ids                                  | Given by the app, required, `idOrigin: 'app'`; never generated silently. Strips get ids too (`${panel.id}/strip`)                                                      | § 3      |
| 3   | Display-level cursor                      | Controlled `sharedCursor`; changes carry `reason` and are applied by the app. Hover pointer stays separate                                                             | § 11     |
| 4   | As-of / knowledge time                    | Not a cursor. `temporal.asOf` and `temporal.now` at chart level; `referenceTime`, `knowledgeTime` per mark. **Tempo:** `afterAsOf` for hindsight data                  | § 6      |
| 5   | Ensemble member selection                 | App state through a controlled `selectMember`. **Tempo:** snapshot reports the picked member and the toggled group, by member index as stored                          | § 11     |
| 6   | Units of differences                      | `UnitInfo.difference?: boolean`: factor-only conversion, at least one decimal                                                                                          | § 7      |
| 7   | Time-axis meaning                         | On the scale, carried and never rendered                                                                                                                               | § 6      |
| 8   | Threshold `appliesTo` default             | Same scale and same unit, excluding `derived`; reported with `appliesToInferred: true`. **Tempo:** optional `kind: 'warning' \| 'class'`; ids from set and key         | § 9      |
| 9   | Data-model inference                      | A mark on a time scale is a `timeSeries`, whatever the store. **Tempo:** `period: {ms, stamp, method}` on any time-series mark, not only bars                          | § 5      |
| 10  | Where the generic types live              | Split now: `component.ts` (generic, no `src/` imports) and `chart.ts`; generic part on its own subpath                                                                 | § 13     |
| –   | Units (#292, supersedes "never converts") | Stored values in `sourceUnit`; presentation conversion on the scale; per-series datum shift; linked axes with Tempo's condition; reference lines on `rule()` (#293)    | § 7, § 9 |
| –   | Amendment: linear only (#292)             | Axis conversions `{unit, scale, offset, digits, origin}` + factor-only `difference`; non-affine rejected; nonlinear transforms are derived series naming their method  | § 7.1    |
| –   | Amendment: series steps (#292, #293)      | Ordered `seriesConversions` (`datum`, `area`, `timeStep`, …) replace `datum: {from, to, offset}`; same end state per scale; one-place rule per location-dependent step | § 7.2    |
| –   | Amendment: circular (#292, #299, #300)    | `circular: {period: 360}` on direction series; circular maths or a refusal in autoscale, interpolation, queries and ensemble statistics; Beaufort/compass categorical  | § 7.5    |

## 17. Resolved questions

The eight questions raised while applying the decisions were answered on 2026-12-13
([#311 comment 7670140241](https://github.com/Deltares/fews-web-oc-charts/pull/311#issuecomment-7670140241)),
with Tempo's design leading (wkramer/tempo#476). Tempo's detailed reply also settled how a
numeric `control.member` reads after the rename (`memberIndex`) and how the legend shows a
refused mark (kept, marked not drawn, reason on hover).

| #   | Question                       | Answer                                                                                                                                                                                                                                                   | Where     |
| --- | ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| 1   | Mismatched mark (#292)         | Not thrown. Left out of the drawing, the plot still renders; `snapshot().refused` lists it with a machine-readable code, `expected` and `actual`; an event announces it; the legend shows it as not drawn, reason on hover. Only malformed options throw | § 7.4     |
| 2   | Member index vs store position | Store position renamed to `position` (planned v5 alpha breaking change, with #300); the data's member number is `memberIndex`, the only one agents, actions, events and `control.member` use; numbers stay stable across runs                            | § 3, § 11 |
| 3   | Plot without an id (#291)      | `describePlot` throws; the id stays changeable through `update()`/`setConfig()` (#291)                                                                                                                                                                   | § 3       |
| 4   | Two sources of `now` (#293)    | `PlotOptions.temporal.now` is the single source and the current-time line draws it; the `currentTime` plugin's clock is a fallback only while it is unset; `update()` moves the line                                                                     | § 6       |
| 5   | Datum of agent input (#292)    | Scale-level input (axis ranges) in the scale's state after series steps, before the axis conversion; series-level input in the series' source unit and datum; never a linked axis; `describe()` states `inputState` per input                            | § 7.6     |
| 6   | Rule label option (#293)       | Legend `label` separate from the drawn text; the drawn text is a `text` template filled at display time, e.g. `'LAT = {value} {unit}'`, anchored with `textAnchor`                                                                                       | § 9       |

### Answered later the same day

Raised while applying the answers and amendments, answered by Tempo
([#311 comment](https://github.com/Deltares/fews-web-oc-charts/pull/311#issuecomment-7670439830)) and recorded in
wkramer/tempo#476.

| #   | Question                       | Answer                                                                                                                                                                                      | Where  |
| --- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| 7   | Drawing across the wrap (#292) | Shorter way round, split at the edge without a gap (NaN still breaks); wrapped domains allowed as `{from, to, wrapped: true}`, ends in [0, 360); lines and wrapped domains in a later alpha | § 7.5  |
| 8   | Codes on other refusals (#295) | Yes: an optional `code` on every refusal, one generic set shared with #476, namespaced extras, unknown codes read as generic; `tooLarge` carries `bound` and `count`                        | § 11.1 |

### Still open

Raised in #291. Neither blocks it.

1. **Public access to carried semantics.** #291 keeps `semanticsOf(handle)` internal: apps read
   their own semantics from what they passed in, and agents get them from `describe()`. Whether
   to make it public is deferred to #293, together with `describe()`/`snapshot()`.
2. **Undeclared threshold comparison.** `semantics.threshold.comparison` is optional (#291).
   Should threshold-crossing and exceedance queries without one refuse with a reason, or use a
   documented default (e.g. `>=`) and report it as inferred, like `appliesTo`? Decide in
   #299/#300.

## 18. Issue map

| Piece                                                       | Issue                                                     |
| ----------------------------------------------------------- | --------------------------------------------------------- |
| ids (marks, plots, panels), `semantics`, `meta`, vocabulary | #291                                                      |
| units, series conversion steps, circular, linked axes       | #292                                                      |
| describe/snapshot, thresholds, reference lines, limits      | #293 (also exports `src/agent/*`, generic on `/contract`) |
| settled                                                     | #294                                                      |
| actions, controlled cursor and member                       | #295                                                      |
| events, `reason`                                            | #296                                                      |
| composite displays, `sharedCursor`, `sharedMember`          | #297                                                      |
| provenance, `seriesData`, `period` in transforms            | #298                                                      |
| time series queries                                         | #299                                                      |
| ensemble queries                                            | #300                                                      |
| ui-sdk adapter factory                                      | #301                                                      |
| size budget                                                 | #308                                                      |
| annotations, edits (permissioned class)                     | #309                                                      |
| quality flags, `flaggedIntervals`                           | #310                                                      |
