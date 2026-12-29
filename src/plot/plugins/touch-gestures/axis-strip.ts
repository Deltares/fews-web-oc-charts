import type { PlotLayout } from '../../../layout/layout.js'
import type { AxisHandle } from '../../axes/axis.js'
import type { TouchGesturesAxis } from './touch-gestures.js'

/** How far the strip reaches into the plot. */
const insidePlot = 16
/** The height of a strip that a finger hits easily, where the chart has the room for it. */
const comfortable = 44

const sides = { x: ['top', 'bottom'], y: ['left', 'right'] } as const

/** The room between the plot and the edge of the chart, and how much of it the axes use. */
function outsideDepth(
  side: 'top' | 'bottom' | 'left' | 'right',
  axes: readonly AxisHandle[],
  regions: PlotLayout,
) {
  const room = regions.margins[side] - (side === 'top' ? regions.title.height : 0)
  // Axes in the margins have no regions of their own.
  if (!regions.axes.length) return room
  const used = axes.reduce((total, axis, index) => {
    const region = regions.axes[index]
    if (axis.options.get().resolved.position !== side || !region) return total
    return total + (side === 'top' || side === 'bottom' ? region.height : region.width)
  }, 0)
  return Math.min(room, Math.max(used, comfortable - insidePlot))
}

/** Whether an SVG position is on an axis along `axis`, or just inside the plot next to it. */
export function isOnAxisStrip(
  axis: TouchGesturesAxis,
  { svgX, svgY }: { readonly svgX: number; readonly svgY: number },
  axes: readonly AxisHandle[],
  regions: PlotLayout,
): boolean {
  const { plot } = regions
  const [along, across] = axis === 'x' ? [svgX, svgY] : [svgY, svgX]
  const [start, length] = axis === 'x' ? [plot.x, plot.width] : [plot.y, plot.height]
  const [near, size] = axis === 'x' ? [plot.y, plot.height] : [plot.x, plot.width]
  // The first and the last tick label stick out.
  if (along < start - insidePlot || along > start + length + insidePlot) return false
  const inner = Math.min(insidePlot, size / 4)
  return sides[axis].some((side) => {
    const hasAxis = axes.some((candidate) => {
      const { position, crossAt } = candidate.options.get().resolved
      return position === side && !crossAt
    })
    if (!hasAxis) return false
    const outer = outsideDepth(side, axes, regions)
    return side === 'top' || side === 'left'
      ? across >= near - outer && across <= near + inner
      : across >= near + size - inner && across <= near + size + outer
  })
}
