import '../shared/v5.css'
import {
  axis,
  createPlot,
  crossSectionSelect,
  currentTime,
  line,
  linearScale,
  sharedClock,
  timeMarkers,
  timeScale,
  zoom,
} from '@lib'

function required<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector)
  if (!element) throw new Error(`The time markers example is missing "${selector}".`)
  return element
}

const hours = required<HTMLInputElement>('#hours')
const second = required<HTMLInputElement>('#second')
const now = required<HTMLInputElement>('#now')
const margin = required<HTMLInputElement>('#margin')
const plain = required<HTMLInputElement>('#plain')

const hour = 3_600_000
const start = Date.UTC(2026, 0, 1)
const current = start + 48 * hour
const times = Float64Array.from({ length: 97 }, (_, index) => start + index * hour)

const markers = () => [
  { id: 'run-1', time: current - hours.valueAsNumber * hour, label: 'T0' },
  ...(second.checked ? [{ id: 'run-2', time: current - 14 * hour, label: 'T0 [2]' }] : []),
]
const runs = timeMarkers({ markers: markers() })
const guide = currentTime({
  clock: sharedClock({ initial: current }),
  text: 'Now',
  label: 'none',
  futureTint: true,
})
const selection = crossSectionSelect(current + 6 * hour, undefined, { x: 'time', draggable: true })
const plugins = () => [zoom({ wheel: 'x' }), selection, ...(now.checked ? [guide] : []), runs]
const room = () => (plain.checked ? 20 : 32)
const margins = () => ({ top: margin.checked ? room() : 4, right: 12, bottom: 8, left: 8 })

const plot = createPlot(required<HTMLElement>('#chart'), {
  scales: {
    time: timeScale({ domain: [times[0], times[96]], timeZone: 'UTC' }),
    level: linearScale({ domain: [-2, 2] }),
  },
  axes: [
    axis('time', { position: 'bottom', label: 'Time (UTC)' }),
    axis('level', { position: 'left', label: 'Water level', unit: 'm', grid: true }),
  ],
  marks: [
    line({
      id: 'level',
      x: 'time',
      y: 'level',
      xValues: times,
      yValues: times.map((_, index) => 1.5 * Math.sin(index / 4)),
      digits: 2,
    }),
  ],
  plugins: plugins(),
  margins: margins(),
})

for (const input of [hours, second]) {
  input.addEventListener('input', () => {
    if (Number.isFinite(hours.valueAsNumber)) runs.update({ markers: markers() })
  })
}
now.addEventListener('change', () => plot.update({ plugins: plugins() }))
plain.addEventListener('change', () => {
  const style = plain.checked ? 'plain' : 'default'
  guide.update({ style })
  runs.update({ style })
  plot.update({ margins: margins() })
})
margin.addEventListener('change', () => plot.update({ margins: margins() }))
window.addEventListener('pagehide', () => plot.destroy(), { once: true })
