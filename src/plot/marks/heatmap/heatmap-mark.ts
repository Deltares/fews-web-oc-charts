import type { MarkSemanticsInput } from '../../semantics.js'
import { registerMark } from '../marks.js'
import type { OptionPatch } from '../../../core/options.js'
import { validateGridUpdates, type GridStore, type GridView } from '../../../data-store/grid.js'
import type { ScaleHandle } from '../../../scales/scale.js'
import {
  isHeatmapMark,
  type HeatmapMark,
  heatmap as createHeatmapMark,
  type HeatmapOptions,
} from './heatmap.js'
import { heatmapHit } from '../../interaction/heatmap-hit-testing.js'
import { heatmapHighlight } from '../highlight-shapes.js'
import {
  createKeyCache,
  extentWindow,
  scaleCoordinate,
  scaleKey,
  setMarkId,
  type MarkDefinition,
  type MarkRenderer,
} from '../mark-definition.js'
import { svgElement } from '../../axes/render-axes.js'
import {
  clearCompositeCanvas,
  renderCompositeCanvas,
  styleCompositeCanvas,
  type CanvasShape,
} from '../../rendering/render-composite-canvas.js'

function validateRows(
  view: GridView,
  mark: HeatmapMark,
  scales: Readonly<Record<string, ScaleHandle>>,
) {
  if ((scales[mark.y].kind === 'band') !== (view.yCategories !== undefined))
    throw new Error('heatmap requires yCategories for a band y scale and yEdges otherwise.')
  for (const coordinate of ['x', 'y'] as const) {
    if (
      scales[mark[coordinate]].kind === 'time' &&
      view[coordinate === 'x' ? 'xEdges' : 'yEdges'].some((edge) => Math.abs(edge) > 8.64e15)
    )
      throw new Error('Heatmap time edges must be within the JavaScript Date range.')
  }
}

function createHeatmapRenderer(): MarkRenderer<HeatmapMark> {
  const group = svgElement('g', { 'data-mark': 'heatmap' })
  const geometryKey = createKeyCache()
  const styleKey = createKeyCache()
  let indices: number[] = []
  return {
    mount(layer, mark) {
      setMarkId(group, mark.id)
      layer.append(group)
    },
    geometry(mark, context) {
      const options = mark.options.get().resolved
      const grid = mark.data.snapshot()
      const x = context.scales[mark.x]
      const y = context.scales[mark.y]
      if (
        !geometryKey.changed([
          mark,
          grid,
          options.visible,
          options.renderer,
          ...(options.renderer === 'canvas'
            ? [window.devicePixelRatio, context.plot.width, context.plot.height]
            : []),
          ...scaleKey(x),
          ...scaleKey(y),
        ])
      )
        return
      styleKey.clear()
      clearCompositeCanvas(group)
      indices = []
      const shapes: CanvasShape[] = []
      const nodes: SVGRectElement[] = []
      const categories = grid.yCategories
      if (options.visible) {
        for (let row = 0; row < grid.rows; row++) {
          for (let column = 0; column < grid.columns; column++) {
            const index = row * grid.columns + column
            const x0 = x.project(grid.xEdges[column])
            const x1 = x.project(grid.xEdges[column + 1])
            if (categories && !y.scale.domain.get().includes(categories[row])) continue
            const y0 = categories ? y.project(categories[row]) : y.project(grid.yEdges[row])
            const y1 = categories ? y0 + y.bandwidth : y.project(grid.yEdges[row + 1])
            const left = Math.min(x0, x1)
            const top = Math.min(y0, y1)
            const width = Math.abs(x1 - x0)
            const height = Math.abs(y1 - y0)
            if (![left, top, width, height].every(Number.isFinite))
              throw new Error('Heatmap cell geometry must be finite.')
            if (
              left + width < context.plot.x ||
              left > context.plot.x + context.plot.width ||
              top + height < context.plot.y ||
              top > context.plot.y + context.plot.height
            )
              continue
            indices.push(index)
            if (options.renderer === 'canvas') {
              const path = new Path2D()
              path.rect(left, top, width, height)
              shapes.push({ layerId: String(index), path })
            } else {
              nodes.push(
                svgElement('rect', {
                  'data-mark': 'heatmap-cell',
                  'data-index': String(index),
                  x: left,
                  y: top,
                  width,
                  height,
                  stroke: 'none',
                }),
              )
            }
          }
        }
      }
      if (options.renderer === 'canvas') renderCompositeCanvas(group, shapes)
      else group.replaceChildren(...nodes)
    },
    style(mark, tokens) {
      const options = mark.options.get().resolved
      const color = options.color
      if (!styleKey.changed([mark, mark.options.version, color, color.options.version, tokens]))
        return
      const grid = mark.data.snapshot()
      if (options.renderer === 'canvas') {
        const styles = new Map(
          indices.map((index) => [
            String(index),
            { fill: color.map(grid.valueAt(index)), opacity: options.opacity },
          ]),
        )
        styleCompositeCanvas(group, styles, {}, { ...tokens, colorContrast: 'none' })
      } else {
        indices.forEach((index, node) => {
          group.children[node].setAttribute('fill', color.map(grid.valueAt(index)))
          group.children[node].setAttribute('fill-opacity', String(options.opacity))
        })
      }
    },
    destroy() {
      clearCompositeCanvas(group)
      group.remove()
    },
  }
}

export const heatmapDefinition: MarkDefinition<HeatmapMark> = {
  name: 'heatmap',
  is: isHeatmapMark,
  hits(mark, { scales, point, axis, plot }) {
    const hit = heatmapHit(mark, scales, point, axis, plot)
    return hit ? [hit] : []
  },
  highlight: (mark, hit, { scales }) => heatmapHighlight(mark, hit, scales),
  legend(mark) {
    const options = () => mark.options.get().resolved
    const { label, legendGroup, color, opacity } = options()
    if (label === undefined) return undefined
    const { domain, breaks } = color.options.get().resolved
    const sample = breaks ? breaks[Math.floor(breaks.length / 2)] : (domain[0] + domain[1]) / 2
    return {
      label,
      group: legendGroup,
      symbol: { type: 'steps', fill: color.map(sample), opacity },
      visible: () => options().visible,
      setVisible: (visible) => mark.update({ visible }),
    }
  },
  validate(mark, { coordinateSystem, scales, direction }) {
    if (coordinateSystem !== 'cartesian')
      throw new Error('heatmap() supports cartesian plots only.')
    for (const coordinate of ['x', 'y'] as const) {
      const scale = scales[mark[coordinate]]
      const kinds = coordinate === 'x' ? ['linear', 'time'] : ['linear', 'time', 'band']
      if (!scale || !kinds.includes(scale.kind))
        throw new Error(
          `heatmap requires a linear${coordinate === 'x' ? ' or time' : ', time or band'} ${coordinate} scale.`,
        )
      if (direction(mark[coordinate]) !== coordinate)
        throw new Error(`heatmap requires a ${coordinate}-direction scale.`)
    }
    validateRows(mark.data.snapshot(), mark, scales)
  },
  extents(mark, context) {
    if (!mark.options.get().resolved.visible) return
    const coordinate = scaleCoordinate(mark, context.scale)
    if (!coordinate) return
    const grid = mark.data.snapshot()
    // Categorical rows keep their band when the x window leaves the data.
    if (coordinate === 'y' && grid.yCategories) {
      for (const category of grid.yCategories) context.add(category)
      return
    }
    if (!grid.columns || !grid.rows) return
    const opposite = coordinate === 'x' ? 'y' : 'x'
    const window = extentWindow(context, mark[opposite])
    if (window) {
      if (opposite === 'y' && grid.yCategories) {
        if (!grid.yCategories.some((category) => window.includes(category))) return
      } else {
        const edges = grid[opposite === 'x' ? 'xEdges' : 'yEdges']
        if (edges.at(-1)! < Number(window[0]) || edges[0] > Number(window[1])) return
      }
    }
    const edges = grid[coordinate === 'x' ? 'xEdges' : 'yEdges']
    context.add(edges[0])
    context.add(edges.at(-1)!)
  },
  track(mark) {
    mark.data.snapshot()
    mark.options.get().resolved.color.options.get()
  },
  validateUpdates: (mark, context) =>
    validateGridUpdates(mark.data, (view) => validateRows(view, mark, context().scales)),
  createRenderer: createHeatmapRenderer,
}

export function heatmap(
  data: GridStore,
  initial: Pick<HeatmapOptions, 'scales' | 'color'> &
    OptionPatch<HeatmapOptions> &
    MarkSemanticsInput,
): HeatmapMark {
  return registerMark(createHeatmapMark(data, initial), heatmapDefinition)
}
