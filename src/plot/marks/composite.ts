import { validateKeys } from '../../core/validation.js'
import type { StackLayer } from '../../layout/stack.js'

export interface CompositeStyle {
  readonly fill?: string
  readonly opacity?: number
  readonly stroke?: string
  readonly strokeWidth?: number
  /** Canvas stroke alpha; internal to stroke-only canvas layers such as ensemble members. */
  readonly strokeOpacity?: number
  /** Canvas dash pattern; internal to the same layers. */
  readonly strokeDasharray?: string
}

/** Overrides the style of a legend, tooltip and image symbol; unset keys keep the drawn style. */
export type SymbolStyle = Pick<CompositeStyle, 'fill' | 'opacity' | 'stroke' | 'strokeWidth'>

const symbolStyleKeys = ['fill', 'opacity', 'stroke', 'strokeWidth'] as const

export interface CompositeLayer extends StackLayer, CompositeStyle {
  readonly label?: string
}

export function validateSymbolStyle(symbol: SymbolStyle | undefined, name: string) {
  if (symbol === undefined) return
  if (!symbol || typeof symbol !== 'object') throw new TypeError(`${name} must be an object.`)
  validateKeys(symbol, symbolStyleKeys, name)
  validateCompositeStyle(symbol, name)
}

/** The style of a layer symbol: the layer's `symbol` over the mark's, over the drawn style. */
export function symbolLayerStyle(
  layer: CompositeStyle & { readonly symbol?: SymbolStyle },
  symbol: SymbolStyle | undefined,
): CompositeStyle {
  return Object.fromEntries(
    symbolStyleKeys.map((key) => [key, layer.symbol?.[key] ?? symbol?.[key] ?? layer[key]]),
  )
}

export function validateCompositeStyle(style: CompositeStyle, name: string) {
  for (const key of ['fill', 'stroke'] as const) {
    if (style[key] !== undefined && (typeof style[key] !== 'string' || !style[key]))
      throw new Error(`${name}.${key} must be a non-empty string.`)
  }
  if (
    style.opacity !== undefined &&
    (!Number.isFinite(style.opacity) || style.opacity < 0 || style.opacity > 1)
  )
    throw new RangeError(`${name}.opacity must be in [0, 1].`)
  if (
    style.strokeWidth !== undefined &&
    (!Number.isFinite(style.strokeWidth) || style.strokeWidth < 0)
  )
    throw new RangeError(`${name}.strokeWidth must be nonnegative.`)
}

export function validateCompositeLayers(
  layers: readonly CompositeLayer[],
  name: string,
  extraKeys: readonly string[] = [],
) {
  const keys = ['id', 'y', 'stack', 'visible', 'label', ...symbolStyleKeys, ...extraKeys]
  for (const layer of layers) {
    validateKeys(layer, keys, `${name}.layers`)
    if (layer.visible !== undefined && typeof layer.visible !== 'boolean')
      throw new Error('Layer visible must be boolean.')
    if (layer.label !== undefined && typeof layer.label !== 'string')
      throw new Error('Layer label must be a string.')
    validateCompositeStyle(layer, name)
  }
}

export function retainLayerVisibility<T extends CompositeLayer>(
  layers: readonly T[],
  previous: readonly CompositeLayer[] | undefined,
): readonly T[] {
  const visibility = new Map(previous?.map((layer) => [layer.id, layer.visible]))
  return layers.map((layer) => {
    const visible = visibility.get(layer.id)
    return !Object.hasOwn(layer, 'visible') && visible !== undefined ? { ...layer, visible } : layer
  })
}
