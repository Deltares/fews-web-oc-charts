import type { Region } from '../../layout/layout.js'
import type { ScaleBinding } from '../../scales/scale.js'
import type { GridView } from '../../data-store/grid.js'
import type { HeatmapMark } from '../marks/heatmap/heatmap.js'

export interface HeatmapHit {
  readonly index: number
  readonly x: number
  /** The centre of the visible part of the row, or the row category on a band y scale. */
  readonly y: number | string
  readonly xStart: number
  readonly xEnd: number
  /** Row edges; both equal the category on a band y scale. */
  readonly yStart: number | string
  readonly yEnd: number | string
  readonly px: number
  readonly py: number
  readonly distance: number
  readonly value: number
}

export function heatmapHit(
  mark: HeatmapMark,
  scales: Readonly<Record<string, ScaleBinding>>,
  point: { readonly x: number; readonly y: number },
  _axis: 'x' | 'y' | 'xy',
  plot: Readonly<Region>,
): HeatmapHit | undefined {
  const options = mark.options.get().resolved
  if (!options.visible) return undefined
  const xScale = scales[mark.x]
  const yScale = scales[mark.y]
  if (!xScale || !yScale) return undefined
  const grid = mark.data.snapshot()
  if (!grid.columns || !grid.rows) return undefined

  const x = xScale.invert(point.x)
  if (typeof x !== 'number') return undefined
  const column = containingCell(grid.xEdges, x)
  const row = containingRow(grid, yScale, point.y)
  if (column < 0 || row < 0) return undefined

  const index = row * grid.columns + column
  const value = grid.valueAt(index)
  if (!Number.isFinite(value)) return undefined
  const xStart = grid.xEdges[column]
  const xEnd = grid.xEdges[column + 1]
  const category = grid.yCategories?.[row]
  const yStart = category ?? grid.yEdges[row]
  const yEnd = category ?? grid.yEdges[row + 1]
  // Snap to the centre of the visible part: a long cell can extend well beyond a zoomed plot.
  const spanX = visibleSpan(
    xScale.project(xStart),
    xScale.project(xEnd),
    plot.x,
    plot.x + plot.width,
  )
  const top = yScale.project(yStart)
  const spanY = visibleSpan(
    top,
    category === undefined ? yScale.project(yEnd) : top + yScale.bandwidth,
    plot.y,
    plot.y + plot.height,
  )
  if (!spanX || !spanY) return undefined
  const px = spanX.centre
  const py = spanY.centre
  const hitX = spanX.clipped ? xScale.invert(px) : xStart + (xEnd - xStart) / 2
  const hitY =
    category ??
    (spanY.clipped
      ? yScale.invert(py)
      : grid.yEdges[row] + (grid.yEdges[row + 1] - grid.yEdges[row]) / 2)
  return Object.freeze({
    index,
    x: hitX,
    y: hitY,
    xStart,
    xEnd,
    yStart,
    yEnd,
    px,
    py,
    distance: Math.hypot(px - point.x, py - point.y),
    value,
  })
}

function visibleSpan(from: number, to: number, start: number, end: number) {
  const low = Math.min(from, to)
  const high = Math.max(from, to)
  const visibleLow = Math.max(low, start)
  const visibleHigh = Math.min(high, end)
  if (!(visibleLow <= visibleHigh)) return undefined
  return {
    centre: (visibleLow + visibleHigh) / 2,
    clipped: visibleLow > low || visibleHigh < high,
  }
}

function containingRow(grid: GridView, scale: ScaleBinding, pixel: number) {
  if (grid.yCategories) {
    const domain = scale.scale.domain.get()
    return grid.yCategories.findIndex((category) => {
      if (!domain.includes(category)) return false
      const top = scale.project(category)
      return pixel >= top && pixel <= top + scale.bandwidth
    })
  }
  const value = scale.invert(pixel)
  return typeof value === 'number' ? containingCell(grid.yEdges, value) : -1
}

function containingCell(edges: readonly number[], value: number) {
  if (value < edges[0] || value > edges.at(-1)!) return -1
  let low = 0
  let high = edges.length - 1
  while (low < high) {
    const middle = (low + high) >>> 1
    if (value < edges[middle + 1]) high = middle
    else low = middle + 1
  }
  return Math.min(low, edges.length - 2)
}
