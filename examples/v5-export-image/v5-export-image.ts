import '../shared/v5.css'
import {
  axis,
  createPlot,
  createSeries,
  crossSectionSelect,
  currentTime,
  linearScale,
  plotToPng,
  plotToSvg,
  series,
  sharedClock,
  timeMarkers,
  timeScale,
  zoom,
  type PlotImageOptions,
} from '@lib'

function required<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector)
  if (!element) throw new Error(`The export example is missing "${selector}".`)
  return element
}

const downstream = required<HTMLInputElement>('#downstream')
const selection = required<HTMLInputElement>('#selection')
const dark = required<HTMLInputElement>('#dark')
const status = required<HTMLElement>('#status')

const hour = 3_600_000
const start = Date.UTC(2026, 0, 1)
const times = Float64Array.from({ length: 73 }, (_, index) => start + index * hour)
const [upstreamLine, downstreamLine] = ['Upstream', 'Downstream'].map((label, index) =>
  series(
    createSeries({ x: times, y: times.map((_, step) => 3 - index + Math.sin(step / 9 + index)) }),
    {
      id: label.toLowerCase(),
      label,
      x: 'time',
      y: 'level',
      line: { stroke: index ? '#ff7f0e' : '#1f77b4', width: 2 },
    },
  ),
)

const plot = createPlot(required<HTMLElement>('#plot'), {
  scales: {
    time: timeScale({ domain: [start, start + 72 * hour], timeZone: 'UTC' }),
    level: linearScale({ domain: [0, 5] }),
  },
  axes: [axis('time', { position: 'bottom' }), axis('level', { position: 'left', grid: true })],
  marks: [upstreamLine, downstreamLine],
  plugins: [
    zoom(),
    currentTime({
      clock: sharedClock({ initial: start + 40 * hour }),
      text: 'Now',
      label: 'none',
      futureTint: true,
    }),
    timeMarkers({ markers: [{ id: 't0', time: start + 30 * hour, label: 'T0' }] }),
    crossSectionSelect(start + 54 * hour, undefined, {
      x: 'time',
      marks: [upstreamLine, downstreamLine],
    }),
  ],
})

const options = (): PlotImageOptions => ({
  title: 'Water level at Example Lock',
  lines: ['Run: 1 January 2026 06:00', 'Time zone: UTC'],
  unit: 'm',
  width: 1200,
  height: 675,
  theme: dark.checked ? 'dark' : 'light',
  crossSection: selection.checked,
})

function download(blob: Blob, name: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = name
  link.click()
  // The browser still has to read the file after the click.
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000)
}

function onClick(selector: string, done: string, action: () => Promise<void>) {
  required<HTMLButtonElement>(selector).addEventListener('click', () => {
    action().then(
      () => (status.textContent = done),
      (error: unknown) => (status.textContent = String(error)),
    )
  })
}

onClick('#copy', 'Copied.', () => {
  const item = new ClipboardItem({ 'image/png': plotToPng(plot, options()) })
  return navigator.clipboard.write([item])
})
onClick('#png', 'Downloaded the PNG.', async () =>
  download(await plotToPng(plot, options()), 'water-level.png'),
)
onClick('#svg', 'Downloaded the SVG.', async () => {
  const svg = await plotToSvg(plot, options())
  download(new Blob([svg], { type: 'image/svg+xml' }), 'water-level.svg')
})
downstream.addEventListener('change', () => downstreamLine.update({ visible: downstream.checked }))
