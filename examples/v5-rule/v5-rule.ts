import '../shared/v5.css'
import {
  axis,
  createPlot,
  crossSectionSelect,
  line,
  linearScale,
  rule,
  timeMarkers,
  timeScale,
  zoom,
} from '@lib'

const host = document.querySelector<HTMLElement>('#chart')
if (!host) throw new Error('The rule example is missing its chart host.')

const hour = 3_600_000
const start = Date.UTC(2026, 0, 1)
const times = Float64Array.from({ length: 49 }, (_, index) => start + index * hour)
const values = Float64Array.from({ length: 49 }, (_, index) => 2.4 + 1.3 * Math.sin(index / 7))

const levels = [
  { id: 'normal', value: 3, stroke: '#00ff00' },
  { id: 'attention', value: 4, stroke: '#ffff00' },
  { id: 'alert', value: 4.1, stroke: '#ffa500' },
  { id: 'alarm', value: 5, stroke: '#ff0000' },
]

const plot = createPlot(host, {
  title: 'Water level at Example Lock',
  scales: {
    t: timeScale({ domain: [start, start + 48 * hour], timeZone: 'UTC' }),
    level: linearScale({ domain: [0, 6] }),
  },
  directions: { t: 'x', level: 'y' },
  axes: [
    axis('t', { position: 'bottom', label: 'Time (UTC)', tickCount: 6 }),
    axis('level', { position: 'left', label: 'Water level', unit: 'm', grid: true }),
  ],
  marks: [
    line({
      id: 'level',
      x: 't',
      y: 'level',
      xValues: times,
      yValues: values,
      stroke: '#1677a6',
      strokeWidth: 2,
    }),
    ...levels.map(({ id, value, stroke }) =>
      rule({
        id,
        scale: 'level',
        value,
        stroke,
        strokeWidth: 2,
        outline: true,
        label: id,
        text: `Level ${id} ${value.toFixed(1)} m`,
        textFlip: true,
      }),
    ),
    rule({ id: 'event', scale: 't', value: start + 14 * hour, stroke: '#7556a8', strokeWidth: 2 }),
  ],
  plugins: [
    timeMarkers({ markers: [{ id: 'run', time: start + 24 * hour, label: 'T0' }] }),
    crossSectionSelect(start + 30 * hour, undefined, { x: 't', draggable: true }),
    zoom({ mode: 'x' }),
  ],
})

function dispose() {
  plot.destroy()
}

window.addEventListener(
  'pagehide',
  (event) => {
    if (!event.persisted) dispose()
  },
  { once: true },
)
import.meta.hot?.dispose(dispose)
