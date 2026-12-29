import {
  symbolLayerStyle,
  type CompositeLayer,
  type CompositeStyle,
  type SymbolStyle,
} from './composite.js'
import type { MarkLegend } from './mark-definition.js'
import { resolveCompositeStyle } from './mark-styles.js'
import type { ThemeTokens } from '../../theme/theme.js'

interface LegendOptions extends CompositeStyle {
  readonly label: string
  readonly legendGroup?: string
  readonly visible: boolean
  readonly symbol?: SymbolStyle
}

export function compositeLegend<L extends CompositeLayer & { readonly symbol?: SymbolStyle }>(
  type: 'bar' | 'area',
  options: () => LegendOptions,
  layers: () => readonly L[],
  update: (visible: boolean, layers: readonly L[]) => void,
  tokens: ThemeTokens,
): MarkLegend {
  const symbol = (layer: L) => ({
    type,
    ...resolveCompositeStyle(symbolLayerStyle(layer, options().symbol), options(), tokens),
  })
  const current = layers()
  return {
    label: options().label,
    group: options().legendGroup,
    symbol: current.length ? symbol(current[0]) : { type: 'group' },
    visible: () => options().visible,
    setVisible: (visible) =>
      update(
        visible,
        layers().map((layer) => ({ ...layer, visible })),
      ),
    layers: current.map((layer) => ({
      id: layer.id,
      label: layer.label,
      stack: layer.stack,
      symbol: symbol(layer),
      visible: () => layers().find(({ id }) => id === layer.id)?.visible !== false,
      setVisible: (visible) => {
        // Showing one layer of a hidden mark must not bring back its other layers.
        const markVisible = options().visible
        update(
          true,
          layers().map((candidate) => {
            if (candidate.id === layer.id) return { ...candidate, visible }
            return markVisible ? candidate : { ...candidate, visible: false }
          }),
        )
      },
    })),
  }
}
