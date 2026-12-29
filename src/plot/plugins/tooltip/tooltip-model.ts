import type { PlotContext } from '../plugin-definition.js'
import type {
  TooltipDetail,
  TooltipEntryContext,
  TooltipEntryKind,
  TooltipEntryOverride,
  TooltipEntryText,
  TooltipFormatContext,
  TooltipHeaderEntry,
  TooltipLayout,
  TooltipMark,
  TooltipMissingContext,
  TooltipOptions,
  TooltipPlacementPosition,
  TooltipSampleState,
  TooltipSortContext,
} from './tooltip.js'
import { isLineMark } from '../../marks/line/line.js'
import { isSeriesMark } from '../../marks/line/series.js'
import { isBarMark } from '../../marks/bar/bar.js'
import { isStackedAreaMark } from '../../marks/stacked-area/stacked-area.js'
import {
  displayInspectionValue as displayValue,
  type CrosshairInspection,
} from '../../interaction/inspection.js'
import type { Region } from '../../../layout/layout.js'
import type { PlotPointer } from '../../interaction/pointer-hub.js'
import { isHistogramMark } from '../../marks/histogram/histogram.js'
import { isHeatmapMark } from '../../marks/heatmap/heatmap.js'
import { isEnsembleMark } from '../../marks/ensemble/ensemble.js'
import { ensemblePartSymbol, ensembleSymbol } from '../../marks/ensemble/ensemble-mark.js'
import { isEnsembleHit } from '../../interaction/ensemble-hit-testing.js'
import {
  hoverTarget,
  isHeatmapHit,
  isHoverMark,
  markHitsAt,
  selectHoverHits,
  type HoverTarget,
} from '../hover-hits.js'
import { timeSamples, type TimeSample } from '../../interaction/time-sampling.js'
import { mutedTooltipColor } from '../../../theme/color-contrast.js'
import { markDefinition } from '../../marks/marks.js'
import type { MarkHit, MarkLegend } from '../../marks/mark-definition.js'
import type { SymbolSpec } from '../legend/legend.js'
import { lineLegendSymbol } from '../../marks/mark-styles.js'
import type { ScaleValue } from '../../../scales/scale.js'
import type { ThemeTokens } from '../../../theme/theme.js'

type TooltipHit = MarkHit
type TooltipContext = Pick<PlotContext, 'scales' | 'inspectCrosshair' | 'theme'>

interface TooltipHitEntry {
  readonly mark: TooltipMark
  readonly hit: TooltipHit
  readonly index: number
}

/** A series without a value at the inspected time. */
interface TooltipMissingEntry {
  readonly mark: TooltipMark
  readonly index: number
  readonly sample: TimeSample
}

export interface TooltipEntry {
  readonly label: string
  readonly state: TooltipSampleState
  /** Color of the row's text; the symbol keeps the color of the series. */
  readonly color: string
  /** Details for the inline layout, each preceded by ' · '. */
  readonly details: string
  /** Details joined by ' · ', for the columns layout. */
  readonly values: string
  readonly accessibleLabel: string
  readonly symbol: SymbolSpec
}

export interface TooltipModel {
  readonly point: { readonly x: number; readonly y: number }
  /** The pointer, which differs from `point` when a crosshair snaps. */
  readonly pointer: { readonly x: number; readonly y: number }
  readonly position: TooltipPlacementPosition
  readonly layout: TooltipLayout
  readonly header: string | undefined
  /** All rows in their order, also those that may not fit. */
  readonly entries: readonly TooltipEntry[]
  readonly maxRows: number | undefined
  /** Text of the line for the rows that are left out. */
  moreText(this: void, hidden: number): string
  /** Names all rows, also those that are left out. */
  readonly accessibleLabel: string
}

export const isTooltipMark: (mark: object) => mark is TooltipMark = isHoverMark

/** The name of a mark in a tooltip: its label, id, or a default. */
export function markName(mark: TooltipMark, index: number, legend: MarkLegend | undefined) {
  if (legend?.label) return legend.label
  if (isSeriesMark(mark)) return mark.id || `Series ${index + 1}`
  if (isBarMark(mark) || isStackedAreaMark(mark)) return mark.id || `Mark ${index + 1}`
  if (isHistogramMark(mark)) return mark.id || `Histogram ${index + 1}`
  if (isEnsembleMark(mark)) return mark.id || `Ensemble ${index + 1}`
  return mark.id || mark.y
}

function compositeValueAxis(mark: TooltipMark): 'x' | 'y' {
  return (isBarMark(mark) || isHistogramMark(mark)) &&
    mark.options.get().resolved.orientation === 'horizontal'
    ? 'x'
    : 'y'
}

function formatterText(value: string, hook: string): string {
  if (typeof value !== 'string') throw new TypeError(`tooltip.${hook} must return a string.`)
  return value
}

const hitLayer = (hit: TooltipHit) =>
  'layerId' in hit ? { id: hit.layerId, label: hit.layerLabel } : undefined

function tooltipFormatter(
  mark: TooltipMark,
  hit: TooltipHit,
  context: TooltipContext,
  options: Readonly<TooltipOptions>,
) {
  const formatContext = (
    axis: TooltipFormatContext['axis'],
    digits: number | undefined,
    defaultText: string,
  ): TooltipFormatContext => ({
    mark,
    hit,
    layer: hitLayer(hit),
    axis,
    scale: axis === 'value' ? undefined : mark[axis],
    digits,
    defaultText,
  })
  const valueText = (value: ScaleValue, info: TooltipFormatContext) => {
    const defaultText = displayValue(value, context, info.scale ?? mark.y, info.digits)
    return options.formatValue
      ? formatterText(options.formatValue(value, { ...info, defaultText }), 'formatValue')
      : defaultText
  }
  const withUnit = (text: string, info: TooltipFormatContext) => {
    const unit = options.formatUnit
      ? formatterText(options.formatUnit({ ...info, defaultText: text }), 'formatUnit')
      : ''
    return unit ? `${text} ${unit}` : text
  }
  return {
    value(value: ScaleValue, axis: TooltipFormatContext['axis'], digits?: number) {
      const info = formatContext(axis, digits, '')
      return withUnit(valueText(value, info), info)
    },
    range(lower: ScaleValue, upper: ScaleValue, axis: 'x' | 'y', digits?: number) {
      const info = formatContext(axis, digits, '')
      const defaultText = `${valueText(lower, info)}–${valueText(upper, info)}`
      const text = options.formatRange
        ? formatterText(options.formatRange(lower, upper, { ...info, defaultText }), 'formatRange')
        : defaultText
      return withUnit(text, info)
    },
  }
}

/** A row before `formatEntry`: its default text, accessible-only details and context. */
interface DraftEntry {
  readonly context: TooltipEntryContext
  readonly name: string
  readonly details: readonly TooltipDetail[]
  /** All details in accessible order, including coordinates the crosshair already shows. */
  readonly accessibleDetails: readonly TooltipDetail[]
  readonly symbol: SymbolSpec
}

type Formatter = ReturnType<typeof tooltipFormatter>

const detailText = (detail: TooltipDetail) =>
  detail.label ? `${detail.label}: ${detail.text}` : detail.text

function entryContext(
  kind: TooltipEntryKind,
  { mark, hit }: TooltipHitEntry,
  legend: MarkLegend | undefined,
  extra: Partial<TooltipEntryContext> = {},
): TooltipEntryContext {
  return {
    kind,
    mark,
    hit,
    markLabel: legend?.label || undefined,
    layer: undefined,
    part: undefined,
    exceedance: undefined,
    ownX: undefined,
    ...extra,
  }
}

function draft(
  context: TooltipEntryContext,
  name: string,
  details: readonly TooltipDetail[],
  symbol: SymbolSpec,
  accessibleDetails: readonly TooltipDetail[] = details,
): DraftEntry {
  return { context, name, details, accessibleDetails, symbol }
}

/** One row per drawn band, statistic and control member, styled like its legend layer. */
function ensemblePartDrafts(
  item: TooltipHitEntry,
  context: TooltipContext,
  options: Readonly<TooltipOptions>,
): DraftEntry[] {
  const { mark, hit } = item
  if (!isEnsembleMark(mark) || !isEnsembleHit(hit)) return []
  const format = tooltipFormatter(mark, hit, context, options)
  const tokens = context.theme.get()
  const legend = markDefinition(mark).legend?.(mark, tokens)
  const ensembleOptions = mark.options.get().resolved
  const drafts = hit.parts.map((part) => {
    const detail: TooltipDetail =
      part.part === 'spread'
        ? { key: 'range', text: format.range(part.lower!, part.upper!, 'y', options.digits) }
        : { key: 'value', text: format.value(part.value!, 'y', options.digits) }
    return draft(
      entryContext('ensemblePart', item, legend, { part }),
      part.label,
      [detail],
      ensemblePartSymbol(ensembleOptions, tokens, part.part),
    )
  })
  const exceedance = hit.exceedance
  if (exceedance && Number.isFinite(exceedance.probability)) {
    const name = `P(>${format.value(exceedance.threshold, 'y', options.digits)})`
    const probability = `${Math.round(exceedance.probability * 100)}%`
    drafts.push(
      draft(
        entryContext('exceedance', item, legend, { exceedance }),
        name,
        [{ key: 'probability', text: probability }],
        { type: 'line', stroke: tokens.foreground, strokeDasharray: '2 2' },
      ),
    )
  }
  return drafts
}

/**
 * Like the legend, a layer of an unlabelled mark is named by its own label alone;
 * a labelled mark prefixes its layers with the mark label.
 */
function layerEntryName(
  name: string,
  legend: MarkLegend | undefined,
  layerLabel: string | undefined,
) {
  if (!layerLabel) return name
  return legend?.label ? `${name} · ${layerLabel}` : layerLabel
}

interface DraftSetup {
  readonly item: TooltipHitEntry
  readonly context: TooltipContext
  readonly options: Readonly<TooltipOptions>
  readonly format: Formatter
  readonly legend: MarkLegend | undefined
  readonly name: string
  readonly showX: boolean
  readonly showY: boolean
  readonly coordinate: (axis: 'x' | 'y', text: string) => TooltipDetail
}

function heatmapDraft(setup: DraftSetup): DraftEntry | undefined {
  const { item, format, options, showX, showY, coordinate } = setup
  const { mark, hit } = item
  if (!isHeatmapMark(mark) || !isHeatmapHit(hit)) return undefined
  const color = mark.options.get().resolved.color.map(hit.value)
  const details: TooltipDetail[] = [
    ...(showX ? [coordinate('x', format.range(hit.xStart, hit.xEnd, 'x'))] : []),
    ...(showY
      ? [
          coordinate(
            'y',
            typeof hit.y === 'string'
              ? format.value(hit.y, 'y')
              : format.range(hit.yStart, hit.yEnd, 'y'),
          ),
        ]
      : []),
    { key: 'value', label: 'value', text: format.value(hit.value, 'value', options.digits ?? 2) },
  ]
  // An unnamed categorical mark is identified by its row rather than by its scale name.
  const name = typeof hit.y === 'string' && !setup.legend?.label && !mark.id ? hit.y : setup.name
  return draft(entryContext('heatmap', item, setup.legend), name, details, {
    type: 'bar',
    fill: color,
  })
}

function ensembleDraft(setup: DraftSetup): DraftEntry | undefined {
  const { item, format, options, showX, showY, coordinate, legend } = setup
  const { mark, hit } = item
  if (!isEnsembleMark(mark) || !isEnsembleHit(hit)) return undefined
  const tokens = setup.context.theme.get()
  const details: TooltipDetail[] = [
    ...(showX ? [coordinate('x', format.value(hit.x, 'x'))] : []),
    ...(showY && hit.member
      ? [
          {
            key: 'member' as const,
            label: hit.member.label,
            text: format.value(hit.y, 'y', options.digits),
          },
        ]
      : []),
  ]
  return draft(
    entryContext('ensemble', item, legend),
    setup.name,
    details,
    rowSymbol(mark, legend, tokens, undefined),
  )
}

/** Raw value, stack and (by `bounds`) the stacked bounds of a bar or stacked-area layer. */
function compositeDetails(
  hit: Extract<MarkHit, { layerId: string }>,
  axis: 'x' | 'y',
  setup: DraftSetup,
  digits: number | undefined,
): TooltipDetail[] {
  const { format, options } = setup
  const details: TooltipDetail[] = [{ key: 'value', text: format.value(hit.value, axis, digits) }]
  if (hit.stack !== undefined) details.push({ key: 'stack', label: 'stack', text: hit.stack })
  const bounds = options.bounds ?? 'stacked'
  if (bounds === 'always' || (bounds === 'stacked' && hit.stack !== undefined)) {
    const text = format.range(hit.lower, hit.upper, axis, digits)
    details.push({ key: 'bounds', label: 'bounds', text })
  }
  return details
}

/**
 * The x and y coordinates of a sample, except a composite's value axis. Coordinates the
 * crosshair already shows identically stay in the accessible text only.
 */
function coordinateDetails(
  setup: DraftSetup,
  inspection: CrosshairInspection | undefined,
  valueAxis: 'x' | 'y' | undefined,
  digits: number | undefined,
) {
  const { item, context, format, coordinate } = setup
  const { mark, hit } = item
  const details: TooltipDetail[] = []
  const accessibleDetails: TooltipDetail[] = []
  for (const axis of ['x', 'y'] as const) {
    if (valueAxis === axis || !(axis === 'x' ? setup.showX : setup.showY)) continue
    const text = format.value(hit[axis], axis, axis === 'y' ? digits : undefined)
    const detail = coordinate(axis, text)
    accessibleDetails.push(detail)
    const redundant = inspection?.coordinates.some(
      (shown) =>
        shown.axis === axis &&
        shown.scale === mark[axis] &&
        shown.value === hit[axis] &&
        displayValue(shown.value, context, shown.scale, shown.digits) === text,
    )
    if (!redundant) details.push(detail)
  }
  return { details, accessibleDetails }
}

/** The symbol of a mark, or of one of its layers, as in the legend. */
function rowSymbol(
  mark: TooltipMark,
  legend: MarkLegend | undefined,
  tokens: ThemeTokens,
  layerId: string | undefined,
): SymbolSpec {
  const layer = legend?.layers?.find((candidate) => candidate.id === layerId)
  if (layer) return layer.symbol
  if (isLineMark(mark)) return lineLegendSymbol(mark, tokens)
  if (legend) return legend.symbol
  if (isEnsembleMark(mark)) return ensembleSymbol(mark.options.get().resolved, tokens)
  throw new Error('Tooltip marks must provide a legend symbol.')
}

function seriesDraft(setup: DraftSetup, inspection: CrosshairInspection | undefined): DraftEntry {
  const { item, context, options, legend } = setup
  const { mark, hit } = item
  const tokens = context.theme.get()
  const pointMark = isLineMark(mark) || isSeriesMark(mark)
  const composite = 'layerId' in hit ? hit : undefined
  const digits = options.digits ?? (pointMark ? mark.digits : undefined)
  const valueAxis = composite ? compositeValueAxis(mark) : undefined
  const { details, accessibleDetails } = coordinateDetails(setup, inspection, valueAxis, digits)
  if (composite) {
    const extra = compositeDetails(composite, valueAxis!, setup, digits)
    details.push(...extra)
    accessibleDetails.push(...extra)
  }
  const kind = composite ? 'layer' : 'series'
  return draft(
    entryContext(kind, item, legend, { layer: hitLayer(hit) }),
    layerEntryName(setup.name, legend, composite?.layerLabel),
    details,
    rowSymbol(mark, legend, tokens, composite?.layerId),
    accessibleDetails,
  )
}

function draftEntry(
  item: TooltipHitEntry,
  context: TooltipContext,
  options: Readonly<TooltipOptions>,
  inspection: CrosshairInspection | undefined,
): DraftEntry {
  const legend = markDefinition(item.mark).legend?.(item.mark, context.theme.get())
  const setup: DraftSetup = {
    item,
    context,
    options,
    format: tooltipFormatter(item.mark, item.hit, context, options),
    legend,
    name: markName(item.mark, item.index, legend),
    showX: options.showX ?? options.axis !== 'x',
    showY: options.showY ?? options.axis !== 'y',
    coordinate: (axis, text) =>
      options.coordinateLabels ? { key: axis, label: axis, text } : { key: axis, text },
  }
  return heatmapDraft(setup) ?? ensembleDraft(setup) ?? seriesDraft(setup, inspection)
}

function overrideDetail(detail: TooltipDetail | string): TooltipDetail {
  if (typeof detail === 'string') return { key: 'value', text: detail }
  if (
    !detail ||
    typeof detail.text !== 'string' ||
    (detail.label !== undefined && typeof detail.label !== 'string')
  ) {
    throw new TypeError('tooltip.formatEntry details must be strings or { label?, text } objects.')
  }
  return detail
}

function checkedOverride(result: unknown): TooltipEntryOverride | undefined {
  if (result === undefined) return undefined
  if (typeof result !== 'object' || result === null || Array.isArray(result)) {
    throw new TypeError('tooltip.formatEntry must return an object, null or undefined.')
  }
  const override = result as TooltipEntryOverride
  for (const key of ['name', 'accessibleLabel'] as const) {
    if (override[key] !== undefined && typeof override[key] !== 'string') {
      throw new TypeError(`tooltip.formatEntry ${key} must be a string.`)
    }
  }
  if (override.details !== undefined && !Array.isArray(override.details)) {
    throw new TypeError('tooltip.formatEntry details must be an array.')
  }
  return override
}

type FinishedEntry = TooltipEntry & {
  readonly text: TooltipHeaderEntry
  readonly sort: TooltipSortContext
}

/** Applies `formatEntry`; returns undefined for a hidden row. */
function finishEntry(
  entry: DraftEntry,
  formatEntry: TooltipOptions['formatEntry'],
  tokens: ThemeTokens,
): FinishedEntry | undefined {
  const defaults: TooltipEntryText = Object.freeze({
    name: entry.name,
    details: Object.freeze([...entry.details]),
  })
  const result = formatEntry?.(defaults, Object.freeze(entry.context))
  if (result === null) return undefined
  const override = checkedOverride(result)
  const name = override?.name ?? entry.name
  const details = override?.details?.map(overrideDetail) ?? entry.details
  const accessibleDetails = override?.details ? details : entry.accessibleDetails
  const texts = details.map(detailText)
  return {
    label: name,
    state: 'value',
    color: tokens.tooltipColor,
    details: texts.length ? ` · ${texts.join(' · ')}` : '',
    values: texts.join(' · '),
    accessibleLabel:
      override?.accessibleLabel ?? [name, ...accessibleDetails.map(detailText)].join(' · '),
    symbol: entry.symbol,
    text: Object.freeze({ name, details: Object.freeze(details), state: 'value' }),
    sort: Object.freeze({
      state: 'value',
      name,
      kind: entry.context.kind,
      mark: entry.context.mark,
      markLabel: entry.context.markLabel,
      layer: entry.context.layer,
      hit: entry.context.hit,
    }),
  }
}

/** A muted row for a series without a value; undefined when `formatMissing` hides it. */
function missingEntry(
  { mark, index, sample }: TooltipMissingEntry,
  x: number,
  options: Readonly<TooltipOptions>,
  tokens: ThemeTokens,
): FinishedEntry | undefined {
  const { state, layer, lastX, nextX } = sample
  if (state === 'value') return undefined
  const legend = markDefinition(mark).legend?.(mark, tokens)
  const name = layerEntryName(markName(mark, index, legend), legend, layer?.label)
  const context: TooltipMissingContext = Object.freeze({
    state,
    mark,
    markLabel: legend?.label || undefined,
    name,
    layer,
    scale: mark.x,
    x,
    lastX,
    nextX,
  })
  const text = options.formatMissing ? options.formatMissing(context) : '–'
  if (text === null) return undefined
  formatterText(text, 'formatMissing')
  const details = Object.freeze(text ? [{ key: 'value' as const, text }] : [])
  return {
    label: name,
    state,
    color: mutedTooltipColor(tokens),
    details: text ? ` · ${text}` : '',
    values: text,
    accessibleLabel: text ? `${name} · ${text}` : name,
    symbol: rowSymbol(mark, legend, tokens, layer?.id),
    text: Object.freeze({ name, details, state }),
    sort: Object.freeze({
      state,
      name,
      kind: undefined,
      mark,
      markLabel: context.markLabel,
      layer,
      hit: undefined,
    }),
  }
}

/** Orders the rows; rows that compare equal keep the order of the marks. */
function sorted(entries: readonly FinishedEntry[], order: TooltipOptions['sortEntries']) {
  if (!order) return entries
  const missing = (entry: FinishedEntry) => Number(entry.state !== 'value')
  if (order === 'values-first') return [...entries].sort((a, b) => missing(a) - missing(b))
  return [...entries].sort((a, b) => {
    const result = order(a.sort, b.sort)
    if (typeof result !== 'number') {
      throw new TypeError('tooltip.sortEntries must return a number.')
    }
    return result
  })
}

interface InspectedX {
  readonly x: ScaleValue | undefined
  readonly scale: string | undefined
  /** `x` as it is shown by default. */
  readonly text: string
}

function inspectedX(
  { inspection, point, axis }: HoverTarget,
  context: TooltipContext,
  options: Readonly<TooltipOptions>,
  first: TooltipHitEntry | TooltipMissingEntry | undefined,
): InspectedX {
  const shown = inspection?.coordinates.find((coordinate) => coordinate.axis === 'x')
  const scale = shown ? shown.scale : first?.mark.x
  const time =
    axis === 'x' &&
    options.missing !== 'nearest' &&
    scale !== undefined &&
    context.scales[scale]?.scale.kind === 'time'
  let x: ScaleValue | undefined
  if (shown) x = shown.value
  else if (time) x = context.scales[scale].invert(point.x)
  else if (first && 'hit' in first) x = first.hit.x
  const text =
    x === undefined || scale === undefined ? '' : displayValue(x, context, scale, shown?.digits)
  return { x, scale, text }
}

/** The time of a hit, when it reads differently from the inspected time. */
function ownX({ mark, hit }: TooltipHitEntry, inspected: InspectedX, context: TooltipContext) {
  if (context.scales[mark.x]?.scale.kind !== 'time' || typeof hit.x !== 'number') return undefined
  return displayValue(hit.x, context, mark.x) === inspected.text ? undefined : hit.x
}

function headerText(
  options: Readonly<TooltipOptions>,
  { x, scale, text: defaultText }: InspectedX,
  entries: readonly TooltipHeaderEntry[],
): string | undefined {
  if (!options.formatHeader || !entries.length) return undefined
  const text = options.formatHeader(Object.freeze({ x, scale, defaultText, entries }))
  if (text !== undefined && typeof text !== 'string') {
    throw new TypeError('tooltip.formatHeader must return a string or undefined.')
  }
  return text || undefined
}

/** One item per series: a hit, or why there is none at the inspected time. */
function selectItems(
  options: Readonly<TooltipOptions>,
  context: TooltipContext,
  state: TooltipState,
  pathContext: () => CanvasRenderingContext2D | undefined,
): { target: HoverTarget; items: readonly (TooltipHitEntry | TooltipMissingEntry)[] } {
  const target = hoverTarget(options, context, state)
  if (!target.active || target.axis !== 'x' || options.missing === 'nearest') {
    const selection = selectHoverHits(options, context, state, pathContext)
    return { target: selection, items: selection.hits }
  }
  const { point, inspection } = target
  const { scales } = context
  const items = target.marks.flatMap<TooltipHitEntry | TooltipMissingEntry>((mark, index) => {
    const entry = (hit: MarkHit) => ({ mark, hit, index })
    // A snapping crosshair already moved to a sample of this mark.
    if (inspection?.options.snap?.mark === mark) return inspection.hits.map(entry)
    const samples = timeSamples(mark, { scales, point })
    if (!samples) {
      const { region } = state
      return markHitsAt(mark, { scales, point, axis: 'x', region, pathContext }).map(entry)
    }
    return samples.flatMap<TooltipHitEntry | TooltipMissingEntry>((sample) => {
      if (sample.hit) return [entry(sample.hit)]
      return options.missing === 'show' ? [{ mark, index, sample }] : []
    })
  })
  return { target, items }
}

interface TooltipState {
  readonly marks: readonly object[]
  readonly pointer: Omit<PlotPointer, 'pinned'>
  readonly region: Readonly<Region>
}

export function computeTooltipModel(
  options: Readonly<TooltipOptions>,
  context: TooltipContext,
  state: TooltipState,
  pathContext: () => CanvasRenderingContext2D | undefined,
): TooltipModel {
  const { target, items } = selectItems(options, context, state, pathContext)
  const { inspection, point } = target
  const { maxDistance } = options
  const tokens = context.theme.get()
  const selected = items.filter(
    (item) => maxDistance === undefined || !('hit' in item) || item.hit.distance <= maxDistance,
  )
  const inspected = inspectedX(target, context, options, selected[0])
  const unsorted = selected
    .flatMap((item) => {
      if (!('hit' in item)) return [missingEntry(item, Number(inspected.x), options, tokens)]
      const own = ownX(item, inspected, context)
      return [
        draftEntry(item, context, options, inspection),
        ...ensemblePartDrafts(item, context, options),
      ].map((entry) =>
        finishEntry(
          { ...entry, context: { ...entry.context, ownX: own } },
          options.formatEntry,
          tokens,
        ),
      )
    })
    .filter((entry) => entry !== undefined)
  const finished = sorted(unsorted, options.sortEntries)
  const entries = finished.map(({ text: _text, sort: _sort, ...entry }) => entry)
  const header = headerText(
    options,
    inspected,
    finished.map((entry) => entry.text),
  )
  return {
    point,
    pointer: {
      x: state.pointer.px + state.region.x,
      y: state.pointer.py + state.region.y,
    },
    position: options.position,
    layout: options.layout,
    header,
    entries,
    maxRows: options.maxRows,
    moreText: (hidden) =>
      options.formatMore
        ? formatterText(options.formatMore(Object.freeze({ hidden })), 'formatMore')
        : `+${hidden}`,
    accessibleLabel: [header, ...entries.map((entry) => entry.accessibleLabel)]
      .filter(Boolean)
      .join('; '),
  }
}
