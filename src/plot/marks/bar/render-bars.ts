import type { ScaleBinding } from '../../../scales/scale.js'
import { barLayers, type BarMark } from './bar.js'
import { barRectangles } from './bar-geometry.js'
import { svgElement } from '../../axes/render-axes.js'
import { resolveCompositeStyle } from '../mark-styles.js'
import type { ThemeTokens } from '../../../theme/theme.js'
import {
  clearCompositeCanvas,
  renderCompositeCanvas,
  styleCompositeCanvas,
} from '../../rendering/render-composite-canvas.js'

export function renderBars(
  group: SVGGElement,
  mark: BarMark,
  scales: Readonly<Record<string, ScaleBinding>>,
  renderer: 'svg' | 'canvas',
) {
  const rectangles = barRectangles(mark, scales)
  group.querySelectorAll('[data-mark="bar-label"]').forEach((node) => node.remove())
  if (renderer === 'canvas') {
    renderCompositeCanvas(
      group,
      // SVG draws no rectangle without width or height, but canvas would still stroke it.
      rectangles
        .filter((rectangle) => rectangle.width > 0 && rectangle.height > 0)
        .map((rectangle) => {
          const path = new Path2D()
          path.rect(rectangle.x, rectangle.y, rectangle.width, rectangle.height)
          return { layerId: rectangle.layerId, path }
        }),
    )
    renderBarLabels(group, mark, rectangles)
    return
  }
  clearCompositeCanvas(group)
  const existing = new Map(
    Array.from(group.querySelectorAll<SVGElement>(':scope > *'), (node) => [
      node.dataset.key!,
      node,
    ]),
  )
  for (const rectangle of rectangles) {
    const key = JSON.stringify([rectangle.layerId, rectangle.sampleId])
    let node = existing.get(key)
    node ??= svgElement('rect', { 'data-mark': 'bar-segment', 'data-key': key })
    existing.delete(key)
    node.dataset.layerId = rectangle.layerId
    node.dataset.sampleId = String(rectangle.sampleId)
    for (const property of ['x', 'y', 'width', 'height'] as const) {
      node.setAttribute(property, String(rectangle[property]))
    }
    group.append(node)
  }
  for (const node of existing.values()) node.remove()
  renderBarLabels(group, mark, rectangles)
}

function renderBarLabels(
  group: SVGGElement,
  mark: BarMark,
  rectangles: ReturnType<typeof barRectangles>,
) {
  const options = mark.options.get().resolved
  if (!options.text) return
  const layers = new Map(barLayers(options).map((layer) => [layer.id, layer]))
  for (const rectangle of rectangles) {
    const layer = layers.get(rectangle.layerId)!
    const value = Number(mark.data.valueAt(layer.y, rectangle.row))
    const text = options.text.format(value, layer.id, rectangle.row)
    if (typeof text !== 'string') throw new Error('bar.text.format must return a string.')
    const horizontal = options.orientation === 'horizontal'
    const label = svgElement('text', {
      'data-mark': 'bar-label',
      x: horizontal ? rectangle.x + rectangle.width : rectangle.x + rectangle.width / 2,
      y: horizontal ? rectangle.y + rectangle.height / 2 : rectangle.y,
      dx: options.text.dx ?? 0,
      dy: options.text.dy ?? 0,
      'text-anchor': horizontal ? 'start' : 'middle',
      fill: options.text.fill ?? 'currentColor',
    })
    label.textContent = text
    group.append(label)
  }
}

export function styleBars(group: SVGGElement, mark: BarMark, tokens: ThemeTokens) {
  const options = mark.options.get().resolved
  const layers = new Map(barLayers(options).map((layer) => [layer.id, layer]))
  if (styleCompositeCanvas(group, layers, options, tokens)) return
  for (const node of group.querySelectorAll<SVGElement>(':scope > *')) {
    if (node.dataset.mark === 'bar-label') continue
    const layer = layers.get(node.dataset.layerId!)
    if (!layer) throw new Error('Missing bar layer for rendered segment.')
    const style = resolveCompositeStyle(layer, options, tokens)
    node.setAttribute('fill', style.fill)
    node.setAttribute('fill-opacity', String(style.opacity))
    node.setAttribute('stroke', style.stroke)
    node.setAttribute('stroke-width', String(style.strokeWidth))
  }
}
