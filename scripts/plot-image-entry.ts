import {
  axis,
  bar,
  createPlot,
  createTable,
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
  type PlotPngOptions,
} from '../src/v5.js'
import fontUrl from './fixtures/solid-blocks.ttf?url&no-inline'

const hour = 3_600_000
const start = Date.UTC(2026, 0, 1)
const times = Float64Array.from({ length: 73 }, (_, index) => start + index * hour)
const colors = ['#ffff00', '#1f77b4', '#ff7f0e', '#7fffd4', '#d62728', '#9467bd', '#8c564b']
const lines = Array.from({ length: 14 }, (_, member) =>
  series(
    createSeries({
      x: times,
      y: times.map((_, index) => 2 + member * 0.4 + Math.sin(index / 8 + member / 5)),
    }),
    {
      id: `series-${member}`,
      label: `Station ${member + 1}, water level at the upstream side`,
      x: 'time',
      y: 'level',
      line: { stroke: colors[member % colors.length], width: 2 },
      visible: member !== 1,
    },
  ),
)
const rain = createTable({ time: times, amount: times.map((_, index) => index % 7) })
const amounts = bar(rain, {
  id: 'rain',
  label: 'Rain',
  scales: { x: 'time', y: 'level' },
  x: 'time',
  y: 'amount',
  fill: '#4477aa',
  width: hour * 0.8,
  renderer: 'canvas',
})

const host = document.querySelector<HTMLElement>('#chart')!
const time = timeScale({ domain: [start, start + 72 * hour] })
const plot = createPlot(host, {
  theme: 'dark',
  colorContrast: 'auto',
  title: 'Plot title',
  scales: { time, level: linearScale({ domain: [0, 10] }) },
  axes: [
    axis('time', { position: 'bottom' }),
    axis('level', { position: 'left', label: 'Level', grid: true }),
  ],
  marks: [amounts, ...lines],
  plugins: [
    zoom(),
    currentTime({
      clock: sharedClock({ initial: start + 40 * hour }),
      label: 'none',
      text: 'Now',
      futureTint: true,
    }),
    timeMarkers({ markers: [{ id: 't0', time: start + 30 * hour, label: 'T0' }] }),
    crossSectionSelect(start + 50 * hour, undefined, { x: 'time', marks: lines.slice(2, 5) }),
  ],
})

async function pixels(blob: Blob) {
  const bitmap = await createImageBitmap(blob)
  const canvas = document.createElement('canvas')
  canvas.width = bitmap.width
  canvas.height = bitmap.height
  const context = canvas.getContext('2d')!
  context.drawImage(bitmap, 0, 0)
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height)
  const colors = new Map<string, number>()
  for (let index = 0; index < data.length; index += 4) {
    const color = `${data[index]},${data[index + 1]},${data[index + 2]},${data[index + 3]}`
    colors.set(color, (colors.get(color) ?? 0) + 1)
  }
  return { width: bitmap.width, height: bitmap.height, colors: Object.fromEntries(colors) }
}

const url = (blob: Blob) =>
  new Promise<string>((resolve) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.readAsDataURL(blob)
  })

const violations: string[] = []
document.addEventListener('securitypolicyviolation', (event) => {
  violations.push(`${event.effectiveDirective} ${event.blockedURI}`)
})

const api = {
  plot,
  violations,
  fontUrl,
  svg: (options?: PlotPngOptions) => plotToSvg(plot, options),
  async png(options?: PlotPngOptions) {
    const blob = await plotToPng(plot, options)
    return { type: blob.type, url: await url(blob), ...(await pixels(blob)) }
  },
}
export type PlotImageTest = typeof api
Object.assign(globalThis, { plotImage: api })

document.querySelector('#copy')!.addEventListener('click', () => {
  // The promise goes into the item, because Safari only allows writing within the click.
  const item = new ClipboardItem({ 'image/png': plotToPng(plot) })
  navigator.clipboard.write([item]).then(
    () => (document.body.dataset.copied = 'yes'),
    (error) => (document.body.dataset.copied = String(error)),
  )
})
