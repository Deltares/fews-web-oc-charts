import '../shared/v5.css'
import {
  axis,
  bandScale,
  colorScale,
  createGrid,
  createPlot,
  heatmap,
  timeScale,
  tooltip,
} from '@lib'

const host = document.querySelector<HTMLElement>('#chart')
if (!host) throw new Error('The horizontal color code example is missing #chart.')

const start = Date.UTC(2026, 0, 1)
const hour = 3600000
const color = colorScale({
  breaks: [0, 1, 2],
  colors: ['#1a9850', '#fee08b', '#d73027'],
})
const stations = [
  { name: 'Lobith', hours: [0, 6, 9, 15, 24], values: [0, 1, 2, 1] },
  { name: 'Tiel', hours: [0, 10, 14, 18, 24], values: [0, NaN, 1, 0] },
  { name: 'Zaltbommel', hours: [0, 12, 17, 24], values: [1, 2, 0] },
]
const marks = stations.map(({ name, hours, values }) =>
  heatmap(
    createGrid({
      xEdges: hours.map((offset) => start + offset * hour),
      yCategories: [name],
      values,
    }),
    { scales: { x: 'time', y: 'station' }, color, label: name },
  ),
)
const plot = createPlot(host, {
  height: 240,
  scales: { time: timeScale(), station: bandScale({ paddingInner: 0.2, reverse: true }) },
  axes: [axis('time', { position: 'bottom' }), axis('station', { position: 'left' })],
  marks,
  plugins: [tooltip({ showY: false })],
})
window.addEventListener('pagehide', () => plot.destroy(), { once: true })
