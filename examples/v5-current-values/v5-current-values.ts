import '../shared/v5.css'
import { axis, createPlot, crossSectionSelect, line, linearScale, timeScale, tooltip } from '@lib'

function required<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector)
  if (!element) throw new Error(`The current values example is missing "${selector}".`)
  return element
}

const missing = required<HTMLSelectElement>('#missing')
const list = required<HTMLUListElement>('#samples')
const labels = required<HTMLInputElement>('#labels')

const hour = 3_600_000
const start = Date.UTC(2030, 0, 1)
const shortTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
})

function level(label: string, stroke: string, base: number, hours: number, gap?: number) {
  const xValues = Array.from({ length: hours + 1 }, (_, index) => start + index * hour)
  return line({
    id: label,
    label,
    x: 'time',
    y: 'level',
    xValues,
    yValues: xValues.map((_, index) =>
      gap !== undefined && index > gap && index < gap + 8
        ? null
        : base + 0.6 * Math.sin(index / 5 + base),
    ),
    stroke,
    strokeWidth: 2,
    digits: 2,
  })
}

const interaction = tooltip({
  missing: 'show',
  sortEntries: 'values-first',
  layout: 'columns',
  formatHeader: ({ x }) => shortTime.format(Number(x)),
  formatMissing: ({ state, lastX }) =>
    state === 'ended' ? `ended ${shortTime.format(lastX)}` : 'no value',
})
const selection = crossSectionSelect(start + 60 * hour, undefined, {
  x: 'time',
  draggable: true,
  missing: 'ended',
  labelColor: 'neutral',
  format: (time) => shortTime.format(time),
  formatEndedAt: (time) => shortTime.format(time),
})

const plot = createPlot(required<HTMLElement>('#chart'), {
  scales: {
    time: timeScale({ domain: [start, start + 72 * hour], timeZone: 'UTC' }),
    level: linearScale({ domain: [0, 5] }),
  },
  axes: [
    axis('time', { position: 'bottom' }),
    axis('level', { position: 'left', label: 'Water level', unit: 'm', grid: true }),
  ],
  marks: [
    level('Measured at Alder Weir', '#1677a6', 3.6, 40),
    level('Measured at Birch Lock', '#d55e00', 2.7, 40),
    level('Measured at Cedar Bridge', '#009e73', 1.9, 40),
    level('Forecast at Alder Weir', '#7a5195', 1, 72, 20),
  ],
  plugins: [selection, interaction],
  margins: { top: 8, right: 16, bottom: 8, left: 8 },
})

plot.subscribe(
  selection.samples,
  (samples) =>
    list.replaceChildren(
      ...samples.map(({ name, state, value, x }) => {
        const item = document.createElement('li')
        const time = x === undefined ? '' : shortTime.format(x)
        const texts = {
          value: `${value} m`,
          ended: `ended ${time}`,
          notStarted: `starts ${time}`,
          gap: 'no value',
        }
        item.textContent = `${name}: ${texts[state]}`
        return item
      }),
    ),
  { immediate: true },
)
missing.addEventListener('change', () =>
  interaction.update({ missing: missing.value as 'show' | 'hide' | 'nearest' }),
)
labels.addEventListener('change', () => selection.update({ showLabels: labels.checked }))

const empty = createPlot(required<HTMLElement>('#empty'), {
  scales: { time: plot.scales.time.scale, level: linearScale() },
  axes: [
    axis('time', { position: 'bottom' }),
    axis('level', { position: 'left', label: 'Discharge', grid: true, whenEmpty: 'blank' }),
  ],
  marks: [line({ x: 'time', y: 'level', xValues: [], yValues: [] })],
  plugins: [crossSectionSelect(undefined, undefined, { x: 'time' })],
  margins: { top: 8, right: 16, bottom: 8, left: 8 },
})
window.addEventListener(
  'pagehide',
  () => {
    plot.destroy()
    empty.destroy()
  },
  { once: true },
)
