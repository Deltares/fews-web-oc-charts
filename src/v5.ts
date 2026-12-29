// Delft-FEWS Web OC Charts v5 API, without the v4 classes. Also exported from the package root.
export { createPlot, createPolarPlot, createSkewTPlot } from './plot/create-plot.js'
export type { SkewTOptions, SkewTPoint, SoundingPoint } from './plot/coordinates/skew-t-geometry.js'
export type {
  Plot,
  PlotConfig,
  PlotOptions,
  PlotPointer,
  PlotEventMap,
  HitTestOptions,
  DomainChangeDetail,
  LayoutChangeDetail,
  LegendChangeDetail,
  PolarPlot,
  PolarPlotConfig,
  PolarPoint,
  SkewTPlot,
  SkewTPlotConfig,
} from './plot/create-plot.js'
export { plotToPng, plotToSvg } from './plot/image/plot-image.js'
export type { PlotImageLegend, PlotImageOptions, PlotPngOptions } from './plot/image/plot-image.js'
export type { PlotImageFont } from './plot/image/image-fonts.js'
export type { PlotImageLegendItem } from './plot/image/image-header.js'
export type { PlotDomEventMap } from './plot/dom-events.js'
export type { PlotMark } from './plot/marks/marks.js'
export type { HoverHit, HoverMark } from './plot/plugins/hover-hits.js'
export type { PlotPlugin } from './plot/plugins/plugins.js'
export { axis } from './plot/axes/axis.js'
export type { AxisHandle, AxisOptions, AxisSemanticsInput, AxisSide } from './plot/axes/axis.js'
export type {
  AxisSemanticOptions,
  ChartDataModel,
  MarkSemanticOptions,
  MarkSemanticsInput,
  ReferenceOptions,
  RuleSemanticOptions,
  ThresholdOptions,
  ThresholdValidity,
} from './plot/semantics.js'
// Generic contract types used by the `semantics` options (#291); the rest of `src/agent` is
// exported with #293.
export type {
  DataRole,
  Derivation,
  EnsembleGrouping,
  Horizon,
  Meta,
  Period,
} from './agent/component.js'
export { zoom } from './plot/plugins/zoom/zoom-plugin.js'
export type {
  ZoomHandle,
  ZoomMode,
  ZoomOptions,
  ZoomResetMode,
  ZoomState,
  ZoomWheelMode,
} from './plot/plugins/zoom/zoom.js'
export { pan } from './plot/plugins/pan/pan-plugin.js'
export type { PanHandle, PanMode, PanOptions } from './plot/plugins/pan/pan.js'
export { brushEvent } from './plot/plugins/brush/brush.js'
export { brush } from './plot/plugins/brush/brush-plugin.js'
export type {
  BrushHandle,
  BrushMode,
  BrushOptions,
  BrushConfig,
  BrushSelection,
  BrushSelectionMode,
} from './plot/plugins/brush/brush.js'
export { crosshair } from './plot/plugins/crosshair/crosshair-plugin.js'
export type {
  CrosshairHandle,
  CrosshairMode,
  CrosshairOptions,
  CrosshairSnapAxis,
  CrosshairSnapOptions,
} from './plot/plugins/crosshair/crosshair.js'
export { crossSectionSelect } from './plot/plugins/cross-section-select/cross-section-select-plugin.js'
export type {
  CrossSectionEndedContext,
  CrossSectionLabelColor,
  CrossSectionMark,
  CrossSectionMarkFilter,
  CrossSectionMissing,
  CrossSectionPoint,
  CrossSectionSample,
  CrossSectionSampleState,
  CrossSectionSelectHandle,
  CrossSectionSelectOptions,
  CrossSectionValueContext,
  CrossSectionValueFormatter,
} from './plot/plugins/cross-section-select/cross-section-select.js'
export { currentTime } from './plot/plugins/current-time/current-time-plugin.js'
export type {
  CurrentTimeHandle,
  CurrentTimeLabel,
  CurrentTimeOptions,
} from './plot/plugins/current-time/current-time.js'
export type { TimeMarkStyle } from './plot/plugins/plain-time-label.js'
export { touchGestures } from './plot/plugins/touch-gestures/touch-gestures-plugin.js'
export type {
  TouchGesturesAxis,
  TouchGesturesHandle,
  TouchGesturesOptions,
} from './plot/plugins/touch-gestures/touch-gestures.js'
export { timeMarkers } from './plot/plugins/time-markers/time-markers-plugin.js'
export type {
  TimeMarker,
  TimeMarkersHandle,
  TimeMarkersOptions,
} from './plot/plugins/time-markers/time-markers.js'
export { tooltip } from './plot/plugins/tooltip/tooltip-plugin.js'
export type {
  TooltipAxis,
  TooltipHandle,
  TooltipMark,
  TooltipOptions,
  TooltipFormatContext,
  TooltipValueFormatter,
  TooltipUnitFormatter,
  TooltipRangeFormatter,
  TooltipPlacementPosition,
  TooltipDetail,
  TooltipDetailKey,
  TooltipEntryComparator,
  TooltipEntryContext,
  TooltipEntryFormatter,
  TooltipEntryKind,
  TooltipEntryOverride,
  TooltipEntryText,
  TooltipHeaderContext,
  TooltipHeaderEntry,
  TooltipHeaderFormatter,
  TooltipLayout,
  TooltipMissingContext,
  TooltipMissingFormatter,
  TooltipMoreContext,
  TooltipMoreFormatter,
  TooltipSampleState,
  TooltipSortContext,
} from './plot/plugins/tooltip/tooltip.js'
export type { MarkHit } from './plot/marks/mark-definition.js'
export type { PointHit } from './plot/interaction/point-hit-testing.js'
export type { CompositeHit } from './plot/interaction/composite-hit-testing.js'
export type { HeatmapHit } from './plot/interaction/heatmap-hit-testing.js'
export type {
  EnsembleHit,
  EnsembleHitPart,
  EnsembleHitStatistic,
} from './plot/interaction/ensemble-hit-testing.js'
export { highlight } from './plot/plugins/highlight/highlight-plugin.js'
export type {
  HighlightAxis,
  HighlightHandle,
  HighlightMark,
  HighlightOptions,
} from './plot/plugins/highlight/highlight.js'
export { legend } from './plot/plugins/legend/legend-plugin.js'
export type {
  LegendHandle,
  LegendOptions,
  LegendPosition,
} from './plot/plugins/legend/legend-plugin.js'
export type {
  LegendActionSource,
  LegendCommandSource,
  LegendEntry,
  LegendModel,
  LegendToggleEventDetail,
  LegendVisibility,
  LegendVisibilityChange,
  SymbolPrimitiveSpec,
  SymbolSpec,
} from './plot/plugins/legend/legend.js'
export { line } from './plot/marks/line/line-mark.js'
export { rule } from './plot/marks/rule/rule-mark.js'
export type { RuleMark, RuleOptions } from './plot/marks/rule/rule.js'
export type { StaticLegendOptions } from './plot/marks/static-legend.js'
export { arrows } from './plot/marks/vector/vector-mark.js'
export type {
  ArrowsMark,
  ArrowsOptions,
  VectorValue,
  VectorValues,
} from './plot/marks/vector/arrows.js'
export { direction } from './plot/marks/vector/vector-mark.js'
export type { DirectionMark, DirectionOptions } from './plot/marks/vector/direction.js'
export { progress } from './plot/marks/progress/progress-mark.js'
export type {
  ProgressAngleRange,
  ProgressAngleRanges,
  ProgressMark,
  ProgressOptions,
  ProgressValue,
  ProgressValues,
} from './plot/marks/progress/progress.js'
export { text } from './plot/marks/text/text-mark.js'
export type {
  TextAnchor,
  TextBaseline,
  TextMark,
  TextOptions,
  TextValue,
  TextValues,
} from './plot/marks/text/text.js'
export { band, band as range } from './plot/marks/band/band-mark.js'
export type {
  BandMark,
  BandOptions,
  BandUpdate,
  BandRange,
  BandRangeValue,
  BandRangeValues,
} from './plot/marks/band/band.js'
export { createSeries, fromObjects } from './data-store/series.js'
export type {
  SeriesInput,
  SeriesStoreOptions,
  SeriesStore,
  SeriesChange,
  SeriesLod,
} from './data-store/series.js'
export { series } from './plot/marks/line/line-mark.js'
export { createLegendSwatch, legendSymbolPrimitives } from './plot/plugins/legend/legend-swatch.js'
export type {
  LegendSwatchOptions,
  LegendSymbolPrimitive,
} from './plot/plugins/legend/legend-swatch.js'
export { resolveCompositeStyle, resolveLineStyles } from './plot/marks/mark-styles.js'
export { createTable } from './data-store/table.js'
export type {
  TableStore,
  TableView,
  TableChange,
  TableInput,
  TableValue,
  TableOptions,
} from './data-store/table.js'
export { bar } from './plot/marks/bar/bar-mark.js'
export type { BarMark, BarOptions, BarLayer, BarSymbol } from './plot/marks/bar/bar.js'
export { histogram } from './plot/marks/histogram/histogram-mark.js'
export type {
  HistogramMark,
  HistogramOptions,
  HistogramBin,
} from './plot/marks/histogram/histogram.js'
export { createEnsemble } from './data-store/ensemble.js'
export type {
  EnsembleInput,
  EnsembleMatrix,
  EnsembleMember,
  EnsembleMemberMetadata,
  EnsembleStoreOptions,
  EnsembleStore,
  EnsembleChange,
  EnsembleStatistic,
} from './data-store/ensemble.js'
export { ensemble } from './plot/marks/ensemble/ensemble-mark.js'
export type {
  EnsembleMark,
  EnsembleOptions,
  EnsembleCurve,
  EnsembleLineOptions,
  EnsembleMembersOptions,
  EnsembleSpreadOptions,
  EnsembleControlOptions,
  EnsembleExceedanceOptions,
  EnsemblePartVisibility,
} from './plot/marks/ensemble/ensemble.js'
export { createGrid } from './data-store/grid.js'
export type { GridInput, GridView, GridStore } from './data-store/grid.js'
export { heatmap } from './plot/marks/heatmap/heatmap-mark.js'
export type { HeatmapMark, HeatmapOptions } from './plot/marks/heatmap/heatmap.js'
export { colorScale } from './scales/color.js'
export type { ColorScale, ColorScaleOptions } from './scales/color.js'
export { stackedArea } from './plot/marks/stacked-area/stacked-area-mark.js'
export type {
  StackedAreaMark,
  StackedAreaOptions,
  StackedAreaLayer,
} from './plot/marks/stacked-area/stacked-area.js'
export type {
  SeriesMark,
  SeriesOptions,
  SeriesLineOptions,
  SeriesMarkerOptions,
} from './plot/marks/line/series.js'
export type {
  LineAreaOptions,
  LineMarkerOptions,
  LineMark,
  LineOptions,
  LineValue,
  LineValues,
} from './plot/marks/line/line.js'
export type { MarkerSymbol } from './plot/marks/line/marker-symbol.js'
export {
  linearScale,
  logScale,
  timeScale,
  bandScale,
  degreesScale,
  angularScale,
  radialScale,
  sharedScale,
} from './scales/scale.js'
export type {
  ScaleHandle,
  ScaleBinding,
  ScaleOptions,
  CartesianScaleOptions,
  BandScaleOptions,
  TimeScaleOptions,
  AngularScaleOptions,
  RadialScaleOptions,
  ScaleValue,
  ScaleRange,
  ScaleRange as PixelRange,
  ScaleKind,
  ContinuousScaleKind,
  NumericDomain,
  ScaleDomain,
  PolarDirection,
  FollowDuration,
  TimeFollowOptions,
  AutoscalePolicy,
  AutoscaleContext,
} from './scales/scale.js'
export { layout } from './layout/layout.js'
export { alignGroup } from './layout/align-group.js'
export type { AlignGroup, AlignmentBounds } from './layout/align-group.js'
export type { PlotLayout, Size, Margins, Region, AxisMeasure } from './layout/layout.js'
export type { ThemeMode, ThemeTokens } from './theme/theme.js'
export type { ColorContrast } from './theme/color-contrast.js'
export { adjustMarkColor } from './theme/adjust-mark-color.js'
export type { MarkColorContext } from './theme/adjust-mark-color.js'
export { batch, effect, subscribe, untracked } from './core/runtime.js'
export type { DomainChangeSource, SubscribeOptions, Unsubscribe } from './core/runtime.js'
export type { EffectHandle } from './core/reactive.js'
export type { OptionPatch, OptionStateSnapshot } from './core/options.js'
export { handleCache } from './core/handle-cache.js'
export type { HandleCache, HandleFactory, UpdatableHandle } from './core/handle-cache.js'
export { sharedPointer } from './sync/shared-pointer.js'
export { sharedSelection } from './sync/shared-selection.js'
export type {
  SharedSelection,
  SharedSelectionValue,
  SharedSelectionRange,
} from './sync/shared-selection.js'
export { sharedClock } from './sync/shared-clock.js'
export type { SharedClock, SharedClockOptions } from './sync/shared-clock.js'
export type {
  SharedPointer,
  SharedPointerOptions,
  SharedPointerState,
  SharedPointerValue,
} from './sync/shared-pointer.js'
