import { createOptionState, type OptionPatch, type OptionStateSnapshot } from '../core/options.js'
import { DirtyLayer } from '../core/frame-scheduler.js'
import {
  reactive,
  invalidate,
  cancelRender,
  optionSignal,
  scheduler,
  sourceOf,
  subscribe as subscribeSignal,
  type DomainChangeSource,
  type SubscribeOptions,
  type Unsubscribe,
} from '../core/runtime.js'
import type { ReadonlySignal } from '../core/reactive.js'
import { connectAlignGroup, isAlignGroup, type AlignGroup } from '../layout/align-group.js'
import {
  frozenScale,
  isScaleHandle,
  type ScaleBinding,
  type ScaleHandle,
  type ScaleValue,
} from '../scales/scale.js'
import {
  layout,
  createTextMeasurer,
  type Size,
  type Margins,
  type PlotLayout,
} from '../layout/layout.js'
import {
  applyFont,
  canvasFont,
  resolveTheme,
  watchTheme,
  type ThemeMode,
  type ThemeTokens,
} from '../theme/theme.js'
import type { ColorContrast } from '../theme/color-contrast.js'
import {
  isAxisHandle,
  validateAxisUpdates,
  type AxisHandle,
  type AxisOptions,
  type AxisSide,
} from './axes/axis.js'
import { validatePlotUpdates } from '../core/plot-checks.js'
import { observeSize } from './resize.js'
import { observeVisibility } from './visibility.js'
import { svgElement, renderAxes, renderPolarAxes, axisTickLabels } from './axes/render-axes.js'
import type { TickMemory } from './axes/fit-ticks.js'
import { arc } from 'd3-shape'
import { projectPolarPoint } from './coordinates/polar-geometry.js'
import { watchCanvasPixelRatio } from './rendering/render-composite-canvas.js'
import type { CoordinateSystem } from './marks/mark-definition.js'
import { isPlotMark, type PlotMark } from './marks/marks.js'
import {
  createPluginHost,
  imagePlugins,
  isPlotPlugin,
  tintsPlot,
  type PlotPlugin,
} from './plugins/plugins.js'
import {
  collectHits,
  isHoverMark,
  markHitsAt,
  type HoverHit,
  type HoverMark,
} from './plugins/hover-hits.js'
import {
  projectSkewTPoint,
  invertSkewTPoint,
  type SkewTOptions,
  type SkewTPoint,
  type SoundingPoint,
} from './coordinates/skew-t-geometry.js'
import { renderSkewTAxes } from './axes/render-skew-t-axes.js'
import { createCoveredTicks } from './axes/covered-ticks.js'
import { createRuleLabels } from './marks/rule/rule-labels.js'
import { plotLabelBoxes } from './plugins/label-boxes.js'
import { createScaleBindings } from './scales/scale-bindings.js'
import { createMarkLayer } from './marks/mark-layer.js'
import { createPointerHub, type PlotPointer } from './interaction/pointer-hub.js'
import {
  createLegendModel,
  type LegendEntry,
  type LegendModel,
  type LegendToggleEventDetail,
} from './plugins/legend/legend.js'
import type { BrushSelection } from './plugins/brush/brush.js'

export type { PlotPointer } from './interaction/pointer-hub.js'
import {
  direction,
  marginKeys,
  validateAxisAppearance,
  validateClassicPolarAxes,
  validatePatch,
  validatePlotOptions,
} from './plot-validation.js'

export interface PlotOptions {
  /**
   * The plot's address for the agent contract (#291), given by the app: the library never
   * generates one. Unique within a display, e.g. `${panel.id}` and `${panel.id}/strip`. Carried
   * only; never rendered. Required by `describePlot` (#293), optional otherwise. Not locked:
   * `update()` and `setConfig()` may change or drop it, like any other plot option.
   */
  id?: string
  skewT?: SkewTOptions
  clipMarks: boolean
  autoMargins: boolean
  axisLayout: 'outside' | 'inset'
  background: 'plot' | 'canvas'
  width?: number
  height?: number
  title: string
  margins: Margins
  theme: ThemeMode
  colorContrast: ColorContrast
  themeElement?: Element
  align?: AlignGroup
  scales: Record<string, ScaleHandle>
  directions: Record<string, 'x' | 'y'>
  axes: readonly AxisHandle[]
  marks: readonly PlotMark[]
  plugins: readonly PlotPlugin[]
}

export interface DomainChangeDetail {
  readonly scale: string
  readonly handle: ScaleHandle
  readonly domain: readonly ScaleValue[]
  readonly previous: readonly ScaleValue[] | undefined
  readonly explicit: boolean
  readonly source: DomainChangeSource
}

export interface LayoutChangeDetail {
  readonly size: Readonly<Size>
  readonly regions: PlotLayout
  readonly previous: PlotLayout | undefined
}

export interface LegendChangeDetail {
  readonly entries: readonly LegendEntry[]
}

export interface PlotEventMap {
  domainchange: DomainChangeDetail
  layoutchange: LayoutChangeDetail
  legendchange: LegendChangeDetail
  legendtoggle: LegendToggleEventDetail
  brush: BrushSelection
}

export interface HitTestOptions {
  /** Marks to test; defaults to every inspectable mark in the plot. */
  readonly marks?: readonly HoverMark[]
  /**
   * `xy` (the default) returns only the nearest hit; `x` or `y` returns each mark's hit at the
   * nearest position along that axis, with the distance measured along it.
   */
  readonly axis?: 'x' | 'y' | 'xy'
}

export type PlotConfig = Omit<
  OptionPatch<PlotOptions>,
  'scales' | 'axes' | 'marks' | 'plugins' | 'themeElement' | 'align'
> & {
  scales?: Record<string, ScaleHandle | undefined>
  axes?: readonly AxisHandle[]
  marks?: readonly PlotMark[]
  plugins?: readonly PlotPlugin[]
  themeElement?: Element
  align?: AlignGroup
}

export type PolarPlotConfig = Omit<PlotConfig, 'directions'>
export type SkewTPlotConfig = Omit<PlotConfig, 'directions'>

export interface SkewTPlot extends Omit<Plot, 'update' | 'setConfig'> {
  update(patch: SkewTPlotConfig): void
  setConfig(config: SkewTPlotConfig): void
  project(temperature: number, pressure: number): SkewTPoint
  invert(x: number, y: number): SoundingPoint
}

export interface Plot {
  readonly element: SVGSVGElement
  readonly options: ReadonlySignal<OptionStateSnapshot<PlotOptions>>
  readonly size: ReadonlySignal<Readonly<Size>>
  readonly regions: ReadonlySignal<PlotLayout>
  readonly theme: ReadonlySignal<ThemeTokens>
  readonly pointer: ReadonlySignal<PlotPointer>
  readonly legend: LegendModel
  readonly scales: Readonly<Record<string, ScaleBinding>>
  readonly destroyed: boolean
  /** Effective suspension: manual pause, off-screen, or awaiting the first visibility result. */
  readonly paused: boolean
  on<K extends keyof PlotEventMap>(
    type: K,
    listener: (detail: PlotEventMap[K]) => void,
    options?: { signal?: AbortSignal },
  ): Unsubscribe
  /** Like `subscribe`, but also unsubscribes automatically when the plot is destroyed. */
  subscribe<T>(
    source: ReadonlySignal<T>,
    listener: (value: T, previous: T | undefined) => void,
    options?: SubscribeOptions<T>,
  ): Unsubscribe
  /**
   * Hit-tests the plot's marks at a client position, as tooltip() and highlight() do, without
   * following any crosshair. Returns no hits outside the plot region. Cartesian plots only.
   */
  hitTest(
    position: { readonly clientX: number; readonly clientY: number },
    options?: HitTestOptions,
  ): readonly HoverHit[]
  update(patch: PlotConfig): void
  setConfig(config: PlotConfig): void
  pause(): void
  resume(): void
  destroy(): void
}

export interface PolarPoint {
  readonly x: number
  readonly y: number
}

export interface PolarPlot extends Omit<Plot, 'update' | 'setConfig'> {
  update(patch: PolarPlotConfig): void
  setConfig(config: PolarPlotConfig): void
  project(angularValue: ScaleValue, radialValue: ScaleValue): PolarPoint
}

type CartesianSide = Exclude<AxisSide, 'angular' | 'radial'>

function isCartesianSide(position: AxisSide): position is CartesianSide {
  return position !== 'angular' && position !== 'radial'
}

let nextClipId = 0

type DependencyGroups = Readonly<Record<string, readonly unknown[]>>

interface PlotDependencySnapshot {
  readonly layout: DependencyGroups
  readonly marks: DependencyGroups
  readonly alignment: readonly unknown[]
}

function dependenciesChanged(previous: DependencyGroups | undefined, current: DependencyGroups) {
  if (!previous) return true
  const previousKeys = Object.keys(previous)
  const currentKeys = Object.keys(current)
  if (previousKeys.length !== currentKeys.length) return true
  return currentKeys.some((key) => {
    const before = previous[key]
    const after = current[key]
    return before?.length !== after.length || after.some((value, index) => value !== before[index])
  })
}

function equalRegion(left: PlotLayout['plot'], right: PlotLayout['plot']) {
  return (
    left.x === right.x &&
    left.y === right.y &&
    left.width === right.width &&
    left.height === right.height
  )
}

function equalMargins(left: PlotLayout['margins'], right: PlotLayout['margins']) {
  return (
    left.top === right.top &&
    left.right === right.right &&
    left.bottom === right.bottom &&
    left.left === right.left
  )
}

function equalLayout(left: PlotLayout, right: PlotLayout) {
  return equalRegion(left.plot, right.plot) && equalMargins(left.margins, right.margins)
}

function identicalLayout(left: PlotLayout, right: PlotLayout) {
  return (
    equalLayout(left, right) &&
    equalRegion(left.title, right.title) &&
    left.axes.length === right.axes.length &&
    left.axes.every((region, index) => equalRegion(region, right.axes[index]))
  )
}

/** Whether an inset axis draws upward from the plot's top edge. */
function topInsetAxis(axes: readonly AxisHandle[]) {
  return axes.some((axis) => {
    const { position, crossAt } = axis.options.get().resolved
    return position === 'top' && !crossAt
  })
}

/**
 * `layout()` puts the title directly above the plot, below the top margin. An inset top
 * axis draws in that margin from the plot edge up, so the title moves above the margin.
 */
function titleAboveAxis(regions: PlotLayout, topAxis: boolean): PlotLayout {
  if (!topAxis || !regions.title.height) return regions
  const axisRoom = regions.margins.top - regions.title.height
  const title = Object.freeze({
    ...regions.title,
    y: regions.plot.y - axisRoom - regions.title.height,
  })
  return Object.freeze({ ...regions, title })
}

function equalSize(left: Readonly<Size>, right: Readonly<Size>) {
  return left.width === right.width && left.height === right.height
}

function equalDomain(left: readonly ScaleValue[], right: readonly ScaleValue[]) {
  return left.length === right.length && left.every((value, index) => value === right[index])
}

const coordinateSystems = new WeakMap<Plot, CoordinateSystem>()

/** @param forImage Draws at once, also when it cannot be seen, and sends no events. */
function createPlotInternal(
  host: HTMLElement,
  config: PlotConfig,
  coordinateSystem: CoordinateSystem,
  forImage = false,
): Plot {
  if (!(host instanceof HTMLElement)) throw new Error('createPlot requires an HTMLElement.')
  const owner = Symbol('plot')
  validatePatch(config)
  const state = createOptionState<PlotOptions>(config, {
    defaults: () => ({
      skewT: coordinateSystem === 'skewT' ? { skew: 30 } : undefined,
      clipMarks: true,
      autoMargins: false,
      axisLayout: 'outside',
      background: 'canvas',
      title: '',
      margins: { top: 8, right: 8, bottom: 8, left: 8 },
      theme: 'auto',
      colorContrast: 'none',
      scales: {},
      directions: {},
      axes: [],
      marks: [],
      plugins: [],
    }),
    isAtomicReference: (value) =>
      isScaleHandle(value) ||
      isAxisHandle(value) ||
      isPlotMark(value) ||
      isPlotPlugin(value) ||
      isAlignGroup(value),
    validate: (options) => validatePlotOptions(options, coordinateSystem, owner),
  })
  const optionState = optionSignal(state)
  const options = optionState.snapshot
  const measured = reactive.signal<Size>(
    {
      width: host.clientWidth,
      height: host.clientHeight,
    },
    (a, b) => a.width === b.width && a.height === b.height,
  )
  const size = reactive.signal<Readonly<Size>>(Object.freeze({ width: 0, height: 0 }))
  const viewportSize = reactive.signal<Size | undefined>(undefined)
  const regions = reactive.signal(layout({ width: 0, height: 0 }))
  const initialThemeMode = options.get().resolved.theme
  const initialColorContrast = options.get().resolved.colorContrast
  // Only adjusted colors depend on the tint.
  const isTinted = (current: Readonly<PlotOptions>) =>
    current.colorContrast === 'auto' && tintsPlot(current.plugins)
  const initialTinted = isTinted(options.get().resolved)
  const theme = reactive.signal(
    resolveTheme(
      host,
      initialThemeMode,
      matchMedia('(prefers-color-scheme: dark)').matches,
      initialColorContrast,
      initialTinted,
    ),
  )
  const themeVersion = reactive.signal(0)
  const scope = reactive.createScope()
  let alignment: { group: AlignGroup; member: ReturnType<typeof connectAlignGroup> } | undefined
  const measurer = createTextMeasurer()
  const axisWidths = new Map<AxisHandle, { version: number; thickness: number }>()
  const tickMemories = new WeakMap<AxisHandle, TickMemory>()
  const insetWidths = new Map<AxisHandle, number>()
  const axisValidators = new Map<AxisHandle, () => void>()
  const scaleBindings = createScaleBindings({
    scope,
    coordinateSystem,
    regions,
    options: () => options.get().resolved,
  })
  let destroyed = false
  let manuallyPaused = false
  let visible = false
  const suspended = reactive.signal(true)
  let deferredDirty: number = 0

  function requestRender(dirty: number) {
    if (destroyed) return
    deferredDirty |= dirty
    if (!reactive.untracked(() => suspended.get())) invalidate(render, deferredDirty)
  }

  function updateSuspension() {
    const paused = manuallyPaused || !visible
    if (paused === reactive.untracked(() => suspended.get())) return
    suspended.set(paused)
    if (paused) cancelRender(render)
    else if (deferredDirty !== 0) invalidate(render, deferredDirty)
  }
  let lastThemeMode: ThemeMode | undefined
  let lastColorContrast: ColorContrast | undefined
  let lastTinted: boolean | undefined
  let lastThemeVersion = -1
  let dependencySnapshot: PlotDependencySnapshot | undefined
  let stopTheme = watchTheme(options.get().resolved.themeElement, () =>
    themeVersion.update((value) => value + 1),
  )
  const element = svgElement('svg', { class: 'fews-chart', role: 'img' })
  if (coordinateSystem === 'skewT') element.dataset.coordinateSystem = 'skewT'
  element.style.display = 'block'
  const background = svgElement('rect')
  const polarBackground = svgElement('path', { display: 'none' })
  const gridLayer = svgElement('g', { 'data-layer': 'grid' })
  const marksLayer = svgElement('g', { 'data-layer': 'marks' })
  const axesLayer = svgElement('g', { 'data-layer': 'axes' })
  const title = svgElement('text', { 'text-anchor': 'middle' })
  const clipId = `fews-plot-clip-${nextClipId++}`
  const definitions = svgElement('defs')
  const clipPath = svgElement('clipPath', { id: clipId })
  const clipRect = svgElement('rect')
  clipPath.append(clipRect)
  definitions.append(clipPath)
  marksLayer.setAttribute('clip-path', `url(#${clipId})`)
  if (coordinateSystem === 'skewT') gridLayer.setAttribute('clip-path', `url(#${clipId})`)
  element.append(background, polarBackground, definitions, gridLayer, marksLayer, axesLayer, title)
  const pointerHub = createPointerHub({
    element,
    coordinateSystem,
    size,
    regions,
    scales: () => scaleBindings.scales,
    options: () => options.get().resolved,
  })
  const markLayer = createMarkLayer({
    scope,
    layer: marksLayer,
    coordinateSystem,
    regions,
    scales: () => scaleBindings.markScales,
    options: () => options.get().resolved,
    requestRender: () => requestRender(DirtyLayer.marks),
    vectorOnly: forImage,
  })
  const legend = createLegendModel(
    scope,
    () => options.get().resolved.marks,
    element,
    () => theme.get(),
  )
  const pluginHost = createPluginHost(scope, {
    owner,
    element,
    coordinateSystem,
    options,
    size,
    regions,
    pointer: pointerHub.pointer,
    onPointer: (listener) => pointerHub.onPointer(listener),
    legend,
    theme,
    suspended,
    useViewport(viewport) {
      const update = (value: Size) => {
        axisWidths.clear()
        viewportSize.set(value)
      }
      update({ width: viewport.clientWidth, height: viewport.clientHeight })
      const stop = observeSize(viewport, update)
      return () => {
        stop()
        viewportSize.set(undefined)
      }
    },
    get scales() {
      return scaleBindings.scales
    },
    direction: (name) =>
      direction(options.get().resolved, name, undefined, undefined, coordinateSystem),
    locate: (event) => pointerHub.locate(event),
    on: (type, handler) => pointerHub.on(type, handler),
    valuesAt: (svgX, svgY) => pointerHub.valuesAt(svgX, svgY),
    claimTouch: (owner) => pointerHub.claimTouch(owner),
    pin: (pin) => pointerHub.pin(pin),
    unpin: () => pointerHub.unpin(),
  })
  const plotListeners = new Map<keyof PlotEventMap, Set<(detail: unknown) => void>>()
  let previousLegendEntries = reactive.untracked(() => legend.entries.get())

  function notifyPlotListeners<K extends keyof PlotEventMap>(type: K, detail: PlotEventMap[K]) {
    const listeners = [...(plotListeners.get(type) ?? [])]
    for (const listener of listeners) {
      try {
        listener(detail)
      } catch (error) {
        scheduler.enqueueEffect(() => {
          throw error
        })
      }
    }
  }

  function dispatchPlotEvent<K extends keyof PlotEventMap>(type: K, detail: PlotEventMap[K]) {
    if (forImage) return
    reactive.untracked(() => {
      element.dispatchEvent(
        new CustomEvent<PlotEventMap[K]>(type, { detail, bubbles: true, composed: true }),
      )
      notifyPlotListeners(type, detail)
    })
  }

  const forwardLegendToggle = (event: Event) =>
    notifyPlotListeners('legendtoggle', (event as CustomEvent<LegendToggleEventDetail>).detail)
  const forwardBrush = (event: Event) =>
    notifyPlotListeners('brush', (event as CustomEvent<BrushSelection>).detail)
  element.addEventListener('legendtoggle', forwardLegendToggle)
  element.addEventListener('brush', forwardBrush)

  const domainEffects = new Map<string, { scale: ScaleHandle; dispose: () => void }>()
  let layoutPrevious: { size: Readonly<Size>; regions: PlotLayout } | undefined
  let initialLayoutRendered = false

  function currentLayoutSnapshot() {
    return {
      size: size.get(),
      regions: regions.get(),
    }
  }

  function reconcileDomainEffects() {
    const currentScales = scaleBindings.scales
    for (const [name, observer] of domainEffects) {
      if (currentScales[name]?.scale !== observer.scale) {
        observer.dispose()
        domainEffects.delete(name)
      }
    }
    for (const [name, binding] of Object.entries(currentScales)) {
      if (domainEffects.has(name)) continue
      let previous = reactive.untracked(() => binding.scale.domain.get())
      const observer = scope.run(() =>
        reactive.effect(() => {
          const domain = binding.scale.domain.get()
          const explicit = binding.scale.options.get().explicit.domain !== undefined
          if (equalDomain(domain, previous)) return
          const detail: DomainChangeDetail = Object.freeze({
            scale: name,
            handle: binding.scale,
            domain,
            previous,
            explicit,
            source:
              sourceOf(binding.scale) ??
              (!binding.scale.following.get() && explicit ? 'api' : 'autoscale'),
          })
          previous = domain
          dispatchPlotEvent('domainchange', detail)
        }),
      )
      domainEffects.set(name, { scale: binding.scale, dispose: () => observer.dispose() })
    }
  }

  function on<K extends keyof PlotEventMap>(
    type: K,
    listener: (detail: PlotEventMap[K]) => void,
    options: { signal?: AbortSignal } = {},
  ): Unsubscribe {
    if (destroyed || options.signal?.aborted) return () => {}
    const listeners = plotListeners.get(type) ?? new Set<(detail: unknown) => void>()
    listeners.add(listener as (detail: unknown) => void)
    plotListeners.set(type, listeners)
    let active = true
    const unsubscribe = () => {
      if (!active) return
      active = false
      options.signal?.removeEventListener('abort', unsubscribe)
      listeners.delete(listener as (detail: unknown) => void)
      if (listeners.size === 0) plotListeners.delete(type)
    }
    options.signal?.addEventListener('abort', unsubscribe, { once: true })
    return unsubscribe
  }

  const ownedSubscriptions = new Set<Unsubscribe>()
  function subscribe<T>(
    source: ReadonlySignal<T>,
    listener: (value: T, previous: T | undefined) => void,
    options?: SubscribeOptions<T>,
  ): Unsubscribe {
    if (destroyed) throw new Error('Cannot subscribe with a destroyed plot.')
    let active = true
    let stop: Unsubscribe = () => {}
    const unsubscribe = () => {
      if (!active) return
      active = false
      ownedSubscriptions.delete(unsubscribe)
      stop()
    }
    ownedSubscriptions.add(unsubscribe)
    try {
      stop = subscribeSignal(source, listener, options)
    } catch (error) {
      ownedSubscriptions.delete(unsubscribe)
      throw error
    }
    if (!active) stop()
    return unsubscribe
  }

  function reconcile() {
    const current = options.get().resolved
    if (alignment?.group !== current.align) {
      alignment?.member.dispose()
      alignment = current.align
        ? { group: current.align, member: connectAlignGroup(current.align) }
        : undefined
    }
    markLayer.reconcile(current)
    for (const [axis, dispose] of axisValidators) {
      if (!current.axes.includes(axis)) {
        dispose()
        axisValidators.delete(axis)
        axisWidths.delete(axis)
        insetWidths.delete(axis)
      }
    }
    for (const axis of current.axes) {
      if (!axisValidators.has(axis)) {
        const check = (candidate: Readonly<AxisOptions>) => {
          const config = options.get().resolved
          validateAxisAppearance(candidate, axis.scale, config, coordinateSystem)
          if (coordinateSystem === 'polar') {
            validateClassicPolarAxes(
              config.axes.map((item) => (item === axis ? candidate : item.options.get().resolved)),
            )
          }
          direction(options.get().resolved, axis.scale, axis, candidate.position, coordinateSystem)
        }
        axisValidators.set(
          axis,
          validatePlotUpdates(validateAxisUpdates, axis, check, () =>
            check(axis.options.get().resolved),
          ),
        )
      }
    }
    scaleBindings.reconcile(current)
    reconcileDomainEffects()
    if (!suspended.get()) pluginHost.reconcile(current.plugins)
  }

  function measureAxis(axis: AxisHandle, tokens: ThemeTokens) {
    const axisOptions = axis.options.get().resolved
    const binding = scaleBindings.scales[axis.scale]
    const labels = axisTickLabels(binding, axis)
    const tick = tokens.fonts.tick
    const font = canvasFont(tick)
    const maxWidth = Math.max(
      0,
      ...labels.flatMap(({ primary, secondary }) =>
        [primary, secondary]
          .filter(Boolean)
          .map((label) => measurer.measure(label, font, tick.variantNumeric)),
      ),
    )
    const labelRows = labels.some(({ secondary }) => secondary) ? 2 : 1
    const angle = Math.abs((axisOptions.labelAngle * Math.PI) / 180)
    const horizontal = axisOptions.position === 'top' || axisOptions.position === 'bottom'
    const labelExtent = horizontal
      ? Math.abs(Math.sin(angle)) * maxWidth + Math.abs(Math.cos(angle)) * tick.size * labelRows
      : Math.abs(Math.cos(angle)) * maxWidth + Math.abs(Math.sin(angle)) * tick.size * labelRows
    const caption = axisOptions.label || axisOptions.unit ? tokens.fonts.axisLabel.size * 2 : 0
    const thickness = Math.ceil(12 + labelExtent + caption)
    const previous = axisWidths.get(axis)
    const version = axis.options.version
    const stable =
      previous?.version === version ? Math.max(thickness, previous.thickness) : thickness
    axisWidths.set(axis, { version, thickness: stable })
    return { position: axisOptions.position as CartesianSide, thickness: stable }
  }

  const insetThickness = (axis: AxisHandle) => axisWidths.get(axis)?.thickness ?? 0

  function axisMeasures({ fonts: { tick } }: ThemeTokens) {
    const font = canvasFont(tick)
    return {
      thickness: insetThickness,
      label: (text: string) => measurer.measure(text, font, tick.variantNumeric),
      memories: tickMemories,
    }
  }

  function layoutMargins(
    current: PlotOptions,
    tokens: ThemeTokens,
    cartesianAxes: AxisHandle[],
    measured: readonly { thickness: number }[],
  ) {
    // Polar plots reserve room for the captions above the outer ring.
    const polarRoom = tokens.fonts.axisLabel.size * 2
    const margins =
      coordinateSystem === 'polar' && current.axisLayout !== 'inset'
        ? {
            top: current.margins.top + polarRoom,
            right: current.margins.right + polarRoom,
            bottom: current.margins.bottom + polarRoom,
            left: current.margins.left + polarRoom,
          }
        : current.margins
    const insetMargins = { ...margins }
    if (current.axisLayout === 'inset' && current.autoMargins) {
      cartesianAxes.forEach((axis, index) => {
        const { position, style, crossAt } = axis.options.get().resolved
        // Axes crossing the plot interior need no margin, as in `updateInsetMargin`.
        if (crossAt) return
        // Classic axes are measured from their rendered ticks; default axes from their labels.
        const width = style === 'classic' ? (insetWidths.get(axis) ?? 0) : measured[index].thickness
        const side = position as CartesianSide
        insetMargins[side] = Math.max(insetMargins[side], width)
      })
    }
    return { margins, insetMargins }
  }

  function renderPolarBackground(current: PlotOptions, plotRegion: PlotLayout['plot']) {
    const polarFill = coordinateSystem === 'polar' && current.background === 'canvas'
    background.setAttribute('display', polarFill ? 'none' : '')
    polarBackground.setAttribute('display', polarFill ? '' : 'none')
    if (!polarFill) return
    const angular = Object.values(scaleBindings.scales).find(
      (binding) => binding.scale.kind === 'angular',
    )!
    const radial = Object.values(scaleBindings.scales).find(
      (binding) => binding.scale.kind === 'radial',
    )!
    const angularOptions = angular.scale.options.get().resolved
    const classic = current.axes.some((axis) => axis.options.get().resolved.style === 'classic')
    const sign = angularOptions.direction === 'anticlockwise' ? -1 : 1
    const intercept = angularOptions.intercept ?? 0
    const classicOffset = sign === -1 ? Math.PI : 0
    const [start, end] = angular.range.get()
    polarBackground.setAttribute(
      'transform',
      `translate(${plotRegion.x + plotRegion.width / 2},${plotRegion.y + plotRegion.height / 2})`,
    )
    polarBackground.setAttribute(
      'd',
      arc<null>()
        .innerRadius(radial.range.get()[0])
        .outerRadius(radial.range.get()[1])
        .startAngle(classic ? intercept + start + classicOffset : intercept + sign * start)
        .endAngle(classic ? intercept + end + classicOffset : intercept + sign * end)(null) ?? '',
    )
  }

  function updateBackgroundAndClip(
    current: PlotOptions,
    actualSize: Readonly<Size>,
    plotRegion: PlotLayout['plot'],
    localMarks: boolean,
  ) {
    const backgroundRegion =
      current.background === 'canvas'
        ? plotRegion
        : { x: 0, y: 0, width: actualSize.width, height: actualSize.height }
    for (const name of ['x', 'y', 'width', 'height'] as const) {
      background.setAttribute(name, String(backgroundRegion[name]))
    }
    clipRect.setAttribute('x', String(localMarks ? 0 : plotRegion.x))
    clipRect.setAttribute('y', String(localMarks ? 0 : plotRegion.y))
    clipRect.setAttribute('width', String(plotRegion.width))
    clipRect.setAttribute('height', String(plotRegion.height))
  }

  /** The plot size from the viewport, explicit options or the measured host. */
  function updateSize(current: PlotOptions) {
    const actualSize = Object.freeze({
      width: viewportSize.get()?.width ?? current.width ?? measured.get().width,
      height: viewportSize.get()?.height ?? current.height ?? measured.get().height,
    })
    // Equal geometry keeps the previous objects so overlays and plugins do not rerun.
    if (
      !equalSize(
        reactive.untracked(() => size.get()),
        actualSize,
      )
    )
      size.set(actualSize)
    return actualSize
  }

  /** Regions from the measured axes and margins, widened to the alignment group's bounds. */
  function layoutRegions(current: PlotOptions, tokens: ThemeTokens, actualSize: Size) {
    const cartesianAxes = current.axes.filter((axis) =>
      isCartesianSide(axis.options.get().resolved.position),
    )
    const inset = current.axisLayout === 'inset'
    // Measuring also updates each axis's stable width, so it runs for inset axes too.
    const measured = cartesianAxes.map((axis) => measureAxis(axis, tokens))
    const measures = inset ? [] : measured
    const { margins, insetMargins } = layoutMargins(current, tokens, cartesianAxes, measured)
    const baseMargins = inset ? insetMargins : margins
    const titleHeight = current.title ? tokens.fonts.title.size * 2 : 0
    const topAxis = inset && topInsetAxis(cartesianAxes)
    const naturalRegions = titleAboveAxis(
      layout(actualSize, measures, baseMargins, titleHeight),
      topAxis,
    )
    alignment?.member.report(
      actualSize.width,
      naturalRegions.margins.left,
      naturalRegions.margins.right,
    )
    const aligned = alignment?.group.bounds.get()
    if (!aligned || actualSize.width === 0) return naturalRegions
    return titleAboveAxis(
      layout(
        actualSize,
        measures,
        {
          ...baseMargins,
          left: baseMargins.left + Math.max(0, aligned.left - naturalRegions.margins.left),
          right:
            baseMargins.right +
            Math.max(0, actualSize.width - naturalRegions.margins.right - aligned.right),
        },
        titleHeight,
      ),
      topAxis,
    )
  }

  function renderTitle(current: PlotOptions, tokens: ThemeTokens) {
    const titleRegion = regions.get().title
    title.setAttribute('x', String(titleRegion.x + titleRegion.width / 2))
    title.setAttribute('y', String(titleRegion.y + tokens.fonts.title.size))
    applyFont(title, tokens.fonts.title)
    title.textContent = current.title
    if (current.title) element.setAttribute('aria-label', current.title)
    else element.removeAttribute('aria-label')
  }

  function renderLayout(current: PlotOptions, tokens: ThemeTokens) {
    if (current.axisLayout === 'inset') marksLayer.before(axesLayer)
    else axesLayer.before(marksLayer)
    const actualSize = updateSize(current)
    const nextRegions = layoutRegions(current, tokens, actualSize)
    if (
      !identicalLayout(
        reactive.untracked(() => regions.get()),
        nextRegions,
      )
    ) {
      regions.set(nextRegions)
    }
    element.setAttribute('width', String(actualSize.width))
    element.setAttribute('height', String(actualSize.height))
    element.setAttribute('viewBox', `0 0 ${actualSize.width} ${actualSize.height}`)
    background.setAttribute('width', String(actualSize.width))
    background.setAttribute('height', String(actualSize.height))
    renderTitle(current, tokens)
    const plotRegion = regions.get().plot
    if (current.clipMarks) marksLayer.setAttribute('clip-path', `url(#${clipId})`)
    else marksLayer.removeAttribute('clip-path')
    renderPolarBackground(current, plotRegion)
    const localMarks = current.axisLayout === 'inset' && coordinateSystem === 'cartesian'
    if (localMarks)
      marksLayer.setAttribute('transform', `translate(${plotRegion.x},${plotRegion.y})`)
    else marksLayer.removeAttribute('transform')
    updateBackgroundAndClip(current, actualSize, plotRegion, localMarks)
  }

  function updateInsetMargin(
    current: PlotOptions,
    axis: AxisHandle,
    index: number,
    groups: Element[],
  ) {
    if (axis.options.get().resolved.crossAt) return false
    const tickGroup = groups[index]?.querySelector('[data-axis-ticks]')
    if (!tickGroup) return false
    const bounds = tickGroup.getBoundingClientRect()
    const side = axis.options.get().resolved.position
    if (!isCartesianSide(side)) return false
    const extent = side === 'top' || side === 'bottom' ? bounds.height : bounds.width
    const needed = Math.ceil(extent / 10) * 10
    const previous = Math.max(current.margins[side], insetWidths.get(axis) ?? 0)
    if (needed <= previous) return false
    insetWidths.set(axis, needed)
    return true
  }

  function adjustInsetMargins(current: PlotOptions, tokens: ThemeTokens) {
    if (current.axisLayout !== 'inset' || !current.autoMargins) return
    let changed = false
    const groups = [...axesLayer.children]
    current.axes.forEach((axis, index) => {
      if (updateInsetMargin(current, axis, index, groups)) changed = true
    })
    if (!changed) return
    renderLayout(current, tokens)
    renderAxes(
      axesLayer,
      gridLayer,
      current.axes,
      scaleBindings.scales,
      regions.get(),
      tokens,
      axisMeasures(tokens),
    )
  }

  const coveredTicks = createCoveredTicks(element, axesLayer)
  const timeLabels = plotLabelBoxes(element)

  function hideCoveredTicks() {
    const labels = [timeLabels.selectedTime.get(), timeLabels.pointerTime.get()]
    const timeScales = Object.entries(scaleBindings.scales)
      .filter(([, binding]) => binding.scale.kind === 'time')
      .map(([name]) => name)
    coveredTicks.hide(
      labels.filter((box) => box !== undefined),
      new Set(timeScales),
      reactive.untracked(() => size.get()),
    )
  }

  const ruleLabels =
    coordinateSystem === 'cartesian'
      ? createRuleLabels({
          element,
          above: title,
          marks: () => options.get().resolved.marks,
          size,
          regions,
          theme,
          suspended,
          scales: () => scaleBindings.scales,
          direction: (name) => direction(options.get().resolved, name),
          hasAxis: (side) =>
            options
              .get()
              .resolved.axes.some((item) => item.options.get().resolved.position === side),
        })
      : undefined

  function renderAxesForCurrent(current: PlotOptions, tokens: ThemeTokens) {
    if (coordinateSystem === 'skewT') {
      renderSkewTAxes(
        axesLayer,
        gridLayer,
        current.axes,
        scaleBindings.scales,
        regions.get(),
        tokens,
        current.skewT!.skew,
      )
      return
    }
    if (coordinateSystem === 'polar') {
      renderPolarAxes(
        axesLayer,
        gridLayer,
        current.axes,
        scaleBindings.scales,
        regions.get(),
        tokens,
      )
      return
    }

    renderAxes(
      axesLayer,
      gridLayer,
      current.axes,
      scaleBindings.scales,
      regions.get(),
      tokens,
      axisMeasures(tokens),
    )
    adjustInsetMargins(current, tokens)
  }

  function render(dirty: number) {
    if (destroyed) return
    deferredDirty |= dirty
    if (suspended.get()) return
    dirty = deferredDirty
    deferredDirty = 0
    const current = options.get().resolved
    const tokens = theme.get()
    if (dirty & DirtyLayer.layout) renderLayout(current, tokens)
    if (dirty & DirtyLayer.style) {
      background.setAttribute('fill', `var(--fews-chart-background, ${tokens.background})`)
      polarBackground.setAttribute('fill', `var(--fews-chart-background, ${tokens.background})`)
      element.style.color = `var(--fews-chart-foreground, ${tokens.foreground})`
      element.style.fontFamily = `var(--fews-chart-font-family, ${tokens.fontFamily})`
      element.style.fontSize = `${tokens.fontSize}px`
      title.setAttribute('fill', 'currentColor')
      gridLayer.setAttribute('stroke', `var(--fews-chart-grid, ${tokens.grid})`)
    }
    if (dirty & (DirtyLayer.layout | DirtyLayer.axes)) {
      renderAxesForCurrent(current, tokens)
      coveredTicks.reset()
      hideCoveredTicks()
    }
    markLayer.render(dirty, current, tokens)
    if (!initialLayoutRendered && dirty & DirtyLayer.layout) {
      layoutPrevious = reactive.untracked(currentLayoutSnapshot)
      initialLayoutRendered = true
    }
  }

  host.append(element)
  const setVisible = (next: boolean) => {
    if (destroyed) return
    visible = next
    updateSuspension()
  }
  const stopVisibility = forImage ? () => {} : observeVisibility(host, setVisible)
  if (forImage) setVisible(true)
  reconcile()
  const stopPixelRatio = watchCanvasPixelRatio(() => markLayer.invalidateAll())
  const stopSize = observeSize(host, (value) => {
    axisWidths.clear()
    measured.set(value)
    // Before any plot of the group is laid out, so that none is drawn twice for one resize.
    alignment?.member.resize(
      viewportSize.get()?.width ?? options.get().resolved.width ?? value.width,
    )
  })
  scope.run(() => {
    reactive.effect(() => {
      const current = options.get().resolved
      const measuredSize = viewportSize.get() ?? measured.get()
      reconcile()
      const width = viewportSize.get()?.width ?? current.width ?? measuredSize.width
      // Also while suspended: the plots in view must not be held to the old width of this one.
      alignment?.member.resize(width)
      const scaleDependencies = scaleBindings.trackDependencies()
      const nextDependencies: PlotDependencySnapshot = {
        layout: {
          size: [width, viewportSize.get()?.height ?? current.height ?? measuredSize.height],
          options: [
            current.title,
            current.axisLayout,
            current.background,
            current.autoMargins,
            current.clipMarks,
            current.skewT?.skew,
            ...marginKeys.map((side) => current.margins[side]),
          ],
          axes: current.axes.flatMap((axis) => [axis, axis.options.version]),
          scales: scaleDependencies,
        },
        marks: {
          membership: current.marks,
          projection: [current.axisLayout, current.skewT?.skew, ...scaleDependencies],
        },
        alignment: [current.align, current.align?.bounds.get()],
      }
      const layoutChanged = dependenciesChanged(dependencySnapshot?.layout, nextDependencies.layout)
      const marksChanged = dependenciesChanged(dependencySnapshot?.marks, nextDependencies.marks)
      const alignmentChanged = nextDependencies.alignment.some(
        (value, index) => value !== dependencySnapshot?.alignment[index],
      )
      dependencySnapshot = nextDependencies
      if (layoutChanged || alignmentChanged) {
        if (layoutChanged) insetWidths.clear()
        requestRender(DirtyLayer.layout | DirtyLayer.axes)
      } else if (marksChanged) {
        markLayer.invalidateAll()
      }
    })
    reactive.effect(() => {
      const version = themeVersion.get()
      const current = options.get().resolved
      const tinted = isTinted(current)
      if (
        lastThemeMode === current.theme &&
        lastColorContrast === current.colorContrast &&
        lastTinted === tinted &&
        lastThemeVersion === version
      )
        return
      const previous = reactive.untracked(() => theme.get())
      const tokens =
        lastThemeMode === undefined &&
        current.theme === initialThemeMode &&
        current.colorContrast === initialColorContrast &&
        tinted === initialTinted &&
        version === 0
          ? previous
          : resolveTheme(
              host,
              current.theme,
              matchMedia('(prefers-color-scheme: dark)').matches,
              current.colorContrast,
              tinted,
            )
      lastTinted = tinted
      lastThemeMode = current.theme
      lastColorContrast = current.colorContrast
      lastThemeVersion = version
      theme.set(tokens)
      const fontChanged = JSON.stringify(tokens.fonts) !== JSON.stringify(previous.fonts)
      if (fontChanged) {
        axisWidths.clear()
        insetWidths.clear()
        measurer.clear()
      }
      requestRender(DirtyLayer.style | (fontChanged ? DirtyLayer.layout : 0))
    })
    reactive.effect(() => {
      const current = currentLayoutSnapshot()
      const previous = layoutPrevious
      if (!previous) {
        layoutPrevious = current
        return
      }
      if (!initialLayoutRendered) return
      if (
        equalSize(current.size, previous.size) &&
        equalLayout(current.regions, previous.regions)
      ) {
        return
      }
      layoutPrevious = current
      dispatchPlotEvent(
        'layoutchange',
        Object.freeze({
          size: current.size,
          regions: current.regions,
          previous: previous.regions,
        }),
      )
    })
    reactive.effect(hideCoveredTicks)
    if (ruleLabels) reactive.effect(() => ruleLabels.render())
    reactive.effect(() => {
      const entries = legend.entries.get()
      if (entries !== previousLegendEntries) {
        previousLegendEntries = entries
        dispatchPlotEvent('legendchange', Object.freeze({ entries }))
      }
    })
  })
  function apply(patch: PlotConfig, replace: boolean) {
    if (destroyed) throw new Error('Cannot update a destroyed plot.')
    validatePatch(patch)
    const previous = options.get().resolved
    const changed = replace ? state.setConfig(patch) : state.update(patch)
    if (!changed) return
    optionState.publish()
    if (previous.themeElement !== options.get().resolved.themeElement) {
      stopTheme()
      stopTheme = watchTheme(options.get().resolved.themeElement, () =>
        themeVersion.update((value) => value + 1),
      )
      themeVersion.update((value) => value + 1)
    }
    axisWidths.clear()
    insetWidths.clear()
    reconcile()
  }

  let hitPathContext: CanvasRenderingContext2D | undefined
  function hitTest(
    position: { readonly clientX: number; readonly clientY: number },
    hitOptions: HitTestOptions = {},
  ): readonly HoverHit[] {
    if (destroyed) throw new Error('Cannot hit-test a destroyed plot.')
    if (coordinateSystem !== 'cartesian') {
      throw new Error('plot.hitTest supports Cartesian plots only.')
    }
    const axis = hitOptions.axis ?? 'xy'
    if (axis !== 'x' && axis !== 'y' && axis !== 'xy') {
      throw new TypeError('hitTest axis must be x, y or xy.')
    }
    if (
      hitOptions.marks !== undefined &&
      (!Array.isArray(hitOptions.marks) || !hitOptions.marks.every(isHoverMark))
    ) {
      throw new TypeError('hitTest marks must be an array of inspectable marks.')
    }
    const located = pointerHub.locate(position)
    if (!located?.inside) return Object.freeze([])
    const region = regions.get().plot
    const marks = hitOptions.marks ?? options.get().resolved.marks.filter(isHoverMark)
    const point = { x: located.svgX, y: located.svgY }
    const pathContext = () =>
      (hitPathContext ??= document.createElement('canvas').getContext('2d') ?? undefined)
    const scales = scaleBindings.scales
    return Object.freeze(
      collectHits(marks, axis, (mark) =>
        markHitsAt(mark, { scales, point, axis, region, pathContext }),
      ),
    )
  }

  const plot: Plot = {
    element,
    options,
    size,
    regions,
    theme,
    pointer: pointerHub.pointer,
    legend,
    get scales() {
      return scaleBindings.scales
    },
    get destroyed() {
      return destroyed
    },
    get paused() {
      return suspended.get()
    },
    on,
    subscribe,
    hitTest,
    update(patch) {
      apply(patch, false)
    },
    setConfig(next) {
      apply(next, true)
    },
    pause() {
      if (destroyed) throw new Error('Cannot pause a destroyed plot.')
      manuallyPaused = true
      updateSuspension()
    },
    resume() {
      if (destroyed) throw new Error('Cannot resume a destroyed plot.')
      manuallyPaused = false
      updateSuspension()
    },
    destroy() {
      if (destroyed) return
      destroyed = true
      const subscriptions = [...ownedSubscriptions]
      for (const unsubscribe of subscriptions) unsubscribe()
      alignment?.member.dispose()
      alignment = undefined
      stopVisibility()
      pluginHost.dispose()
      legend.dispose()
      pointerHub.dispose()
      stopSize()
      stopPixelRatio()
      stopTheme()
      markLayer.dispose()
      scaleBindings.dispose()
      scope.dispose()
      domainEffects.clear()
      plotListeners.clear()
      element.removeEventListener('legendtoggle', forwardLegendToggle)
      element.removeEventListener('brush', forwardBrush)
      for (const dispose of axisValidators.values()) dispose()
      axisValidators.clear()
      cancelRender(render)
      deferredDirty = 0
      axisWidths.clear()
      insetWidths.clear()
      measurer.clear()
      element.remove()
    },
  }
  coordinateSystems.set(plot, coordinateSystem)
  return plot
}

export interface ImagePlotOptions {
  readonly theme: 'light' | 'dark'
  /** Whether the image has the selected time and its value labels. */
  readonly crossSection: boolean
}

/**
 * A separate plot that shows the same as `plot` does now, for an image. It has its own scales and
 * plugins, so neither drawing nor destroying it reaches the original or the application.
 */
export function createImagePlot(host: HTMLElement, plot: Plot, image: ImagePlotOptions): Plot {
  const coordinateSystem = coordinateSystems.get(plot)
  if (!coordinateSystem) throw new TypeError('Expected a plot of this library.')
  const { skewT, clipMarks, autoMargins, axisLayout, background, margins, ...current } =
    plot.options.get().resolved
  return createPlotInternal(
    host,
    {
      ...(skewT && { skewT }),
      clipMarks,
      autoMargins,
      axisLayout,
      background,
      margins,
      theme: image.theme,
      colorContrast: current.colorContrast,
      scales: Object.fromEntries(
        Object.entries(current.scales).map(([name, scale]) => [name, frozenScale(scale)]),
      ),
      directions: current.directions,
      axes: current.axes,
      marks: current.marks,
      plugins: imagePlugins(current.plugins, image.crossSection),
    },
    coordinateSystem,
    true,
  )
}

export function createPlot(host: HTMLElement, config: PlotConfig = {}): Plot {
  return createPlotInternal(host, config, 'cartesian')
}

function skewTBindings(scales: Readonly<Record<string, ScaleBinding>>) {
  const entries = Object.entries(scales)
  const temperature = entries.find(([, binding]) => binding.scale.kind === 'linear')
  const pressure = entries.find(([, binding]) => binding.scale.kind === 'log')
  if (!temperature || !pressure) throw new Error('Skew-T temperature or pressure scale is missing.')
  return [temperature, pressure] as const
}

export function createSkewTPlot(host: HTMLElement, config: SkewTPlotConfig): SkewTPlot {
  const plot = createPlotInternal(host, config, 'skewT')
  function bindings() {
    if (plot.destroyed) throw new Error('Cannot project or invert with a destroyed plot.')
    return skewTBindings(plot.scales)
  }
  return Object.assign(plot, {
    project(temperature: number, pressure: number): SkewTPoint {
      const [x, y] = bindings()
      return projectSkewTPoint(
        x[1],
        y[1],
        temperature,
        pressure,
        plot.options.get().resolved.skewT!.skew,
      )
    },
    invert(x: number, y: number): SoundingPoint {
      const [temperature, pressure] = bindings()
      return invertSkewTPoint(
        temperature[1],
        pressure[1],
        x,
        y,
        plot.options.get().resolved.skewT!.skew,
      )
    },
  })
}

export function createPolarPlot(host: HTMLElement, config: PolarPlotConfig = {}): PolarPlot {
  const plot = createPlotInternal(host, config, 'polar')
  return Object.assign(plot, {
    project(angularValue: ScaleValue, radialValue: ScaleValue): PolarPoint {
      if (plot.destroyed) throw new Error('Cannot project with a destroyed plot.')
      const scales = Object.entries(plot.options.get().resolved.scales)
      const angularName = scales.find(([, scale]) => scale.kind === 'angular')?.[0]
      const radialName = scales.find(([, scale]) => scale.kind === 'radial')?.[0]
      if (!angularName || !radialName) {
        throw new Error('Polar plots require exactly one angular scale and one radial scale.')
      }
      const region = plot.regions.get().plot
      return projectPolarPoint(
        plot.scales[angularName],
        plot.scales[radialName],
        region,
        angularValue,
        radialValue,
      )
    },
  })
}
