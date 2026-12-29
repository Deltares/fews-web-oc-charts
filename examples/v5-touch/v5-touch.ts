import '../shared/v5.css'
import {
  alignGroup,
  axis,
  createPlot,
  crosshair,
  highlight,
  line,
  linearScale,
  sharedPointer,
  subscribe,
  timeScale,
  tooltip,
  touchGestures,
  zoom,
} from '@lib'

function required<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector)
  if (!element) throw new Error(`The touch example is missing "${selector}".`)
  return element
}

const readout = required<HTMLOutputElement>('#readout')
const profileReadout = required<HTMLOutputElement>('#profile-readout')
const clear = required<HTMLButtonElement>('#clear')
const reset = required<HTMLButtonElement>('#reset')
const touchTooltip = required<HTMLInputElement>('#touch-tooltip')
const events = new AbortController()

const hour = 3_600_000
const start = Date.UTC(2026, 0, 1)
const times = Float64Array.from({ length: 97 }, (_, index) => start + index * hour)
const wave = (index: number, peak: number) => Math.exp(-(((index - peak) / 14) ** 2))
const discharge = times.map((_, index) => 40 + 110 * wave(index, 40) + 60 * wave(index, 74))
const level = times.map((_, index) => 1.2 + 2.1 * wave(index, 44) + 1.1 * wave(index, 78))

const t = timeScale({ domain: [start, start + 96 * hour], timeZone: 'UTC' })
const pointer = sharedPointer({ by: 'x' })
const navigation = zoom({ mode: 'auto' })
const align = alignGroup()

function timeChart(host: string, label: string, stroke: string, yValues: Float64Array) {
  const guide = crosshair({ mode: 'x', pointer, labels: { x: 't' } })
  const tip = tooltip({ axis: 'x', crosshair: guide, pinned: false })
  const gestures = touchGestures()
  const plot = createPlot(required<HTMLElement>(host), {
    align,
    scales: { t, y: linearScale({ nice: true, includeZero: true }) },
    axes: [
      axis('t', { position: 'bottom', tickCount: 4 }),
      axis('y', { position: 'left', label, grid: true, tickCount: 4 }),
    ],
    marks: [line({ id: label, x: 't', y: 'y', xValues: times, yValues, stroke, strokeWidth: 2 })],
    plugins: [navigation, guide, tip, highlight(), gestures],
  })
  return { plot, tip, gestures }
}

const charts = [
  timeChart('#discharge', 'Discharge (m³/s)', '#1677a6', discharge),
  timeChart('#level', 'Water level (m)', '#d17b0f', level),
]

const formatTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC',
  dateStyle: 'medium',
  timeStyle: 'short',
})

// The line of both charts, whichever of them it was placed in.
const stopReadout = subscribe(
  pointer.state,
  ({ values, pinned }) => {
    const time = values.find(({ scale }) => scale === t)?.value
    clear.hidden = !pinned
    if (time === undefined) {
      readout.textContent = 'Tap or point at a chart to read it.'
      return
    }
    const index = Math.round((Number(time) - start) / hour)
    const row = Math.min(times.length - 1, Math.max(0, index))
    const text = `${discharge[row].toFixed(0)} m³/s, ${level[row].toFixed(2)} m`
    readout.textContent = `${formatTime.format(times[row])}: ${text}`
  },
  { immediate: true },
)
clear.addEventListener('click', () => charts[0].gestures.setValue(undefined), events)

const stopZoomState = subscribe(navigation.state, ({ zoomed }) => {
  reset.hidden = !zoomed
})
reset.addEventListener('click', () => navigation.reset(), events)

touchTooltip.addEventListener(
  'change',
  () => {
    for (const { tip } of charts) tip.update({ pinned: touchTooltip.checked })
  },
  events,
)

const depths = Float64Array.from({ length: 41 }, (_, index) => index - 40)
const temperatures = depths.map((depth) => 9 + 9 / (1 + Math.exp(-(depth + 14) / 2.5)))
const profile = createPlot(required<HTMLElement>('#profile'), {
  scales: { temperature: linearScale({ domain: [5, 20] }), z: linearScale({ domain: [-40, 0] }) },
  axes: [
    axis('temperature', { position: 'bottom', label: 'Temperature (°C)' }),
    axis('z', { position: 'left', label: 'Depth (m)', grid: true }),
  ],
  marks: [
    line({
      x: 'temperature',
      y: 'z',
      xValues: temperatures,
      yValues: depths,
      stroke: '#b3385f',
      strokeWidth: 2,
    }),
  ],
  plugins: [zoom({ mode: 'y' }), crosshair({ mode: 'y' }), touchGestures({ axis: 'y' })],
})
profile.subscribe(
  profile.pointer,
  ({ x, inside }) => {
    const depth = Number(x.get('z'))
    const row = Math.min(40, Math.max(0, Math.round(depth + 40)))
    profileReadout.textContent = inside
      ? `${depth.toFixed(1)} m: ${temperatures[row].toFixed(1)} °C`
      : 'Tap or point at the profile to read it.'
  },
  { immediate: true },
)

window.addEventListener(
  'pagehide',
  (event) => {
    if (event.persisted) return
    events.abort()
    stopReadout()
    stopZoomState()
    for (const { plot } of charts) plot.destroy()
    profile.destroy()
  },
  events,
)
