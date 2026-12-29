import type { OptionStateSnapshot } from '../../core/options.js'
import type { ReactiveScope, ReadonlySignal } from '../../core/reactive.js'
import type { PlotLayout, Size } from '../../layout/layout.js'
import type { ScaleBinding, ScaleHandle, ScaleValue } from '../../scales/scale.js'
import type { PlotOptions } from '../create-plot.js'
import type { CoordinateSystem, Orientation } from '../marks/mark-definition.js'
import type {
  GestureHandler,
  GestureType,
  PlotPointer,
  PlotPosition,
  PointerPin,
  TouchOwner,
} from '../interaction/pointer-hub.js'
import type { LegendModel } from './legend/legend.js'
import type { CrosshairHandle } from './crosshair/crosshair.js'
import type { CrosshairInspection } from '../interaction/inspection.js'
import type { ThemeTokens } from '../../theme/theme.js'

/** The read-only view of a plot that an installed plugin receives. */
export interface PlotContext {
  readonly owner: symbol
  readonly element: SVGSVGElement
  readonly coordinateSystem: CoordinateSystem
  readonly options: ReadonlySignal<OptionStateSnapshot<PlotOptions>>
  readonly size: ReadonlySignal<Readonly<Size>>
  readonly regions: ReadonlySignal<PlotLayout>
  readonly pointer: ReadonlySignal<PlotPointer>
  /** Observes local input publications only, never a projected shared pointer. */
  onPointer(listener: (pointer: PlotPointer) => void): () => void
  readonly legend: LegendModel
  readonly theme: ReadonlySignal<ThemeTokens>
  readonly suspended: ReadonlySignal<boolean>
  /** Measures an application-layout viewport instead of the original plot host. */
  useViewport(element: HTMLElement): () => void
  /** Plot-local scale bindings with ranges in SVG coordinates. */
  readonly scales: Readonly<Record<string, ScaleBinding>>
  /** Owned by the installed plugin and disposed when it is removed. */
  readonly scope: ReactiveScope
  inspectCrosshair(handle: CrosshairHandle): CrosshairInspection
  direction(this: void, name: string): Orientation
  locate(event: { readonly clientX: number; readonly clientY: number }): PlotPosition | undefined
  /** Registers a gesture handler that is released automatically with the plugin. */
  on<K extends GestureType>(type: K, handler: GestureHandler<K>): () => void
  /** The values of all scales at an SVG position. */
  valuesAt(svgX: number, svgY: number): ReadonlyMap<string, ScaleValue>
  /** Handles touch in place of the other plugins; released automatically with the plugin. */
  claimTouch(owner: TouchOwner): () => void
  /** Keeps a place inspected, as if the pointer were there. */
  pin(pin: PointerPin | undefined): void
  /** Reports that something else took the place of the pin. */
  unpin(): void
}

export interface PluginValidationContext {
  readonly owner?: symbol
  readonly coordinateSystem: CoordinateSystem
  readonly plugins: readonly object[]
  readonly marks: readonly object[]
  readonly scales: Readonly<Record<string, ScaleHandle>>
  direction(this: void, name: string): Orientation
}

export interface InstalledPlugin {
  destroy?(): void
}

export interface PluginDefinition<H extends object> {
  readonly name: string
  is(value: object): value is H
  validate?(plugin: H, context: PluginValidationContext): void
  /** Whether the plugin tints the plot background, which mark colors have to stand out against. */
  tintsPlot?(handle: H): boolean
  /**
   * A separate copy that draws the current state in an image of the plot, without interaction and
   * without reporting to the application. Plugins without a part in the image have none.
   */
  imageCopy?(handle: H): H
  install(plugin: H, context: PlotContext): InstalledPlugin
}
