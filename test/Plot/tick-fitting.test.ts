import { afterEach, describe, expect, test } from 'vite-plus/test'
import { axis, createPlot, linearScale, timeScale, type Plot } from '../../src/index.js'
import { fitTickLabels, type TickFitting } from '../../src/plot/axes/fit-ticks.js'

const hour = 3_600_000
const day = 24 * hour
const start = Date.UTC(2026, 11, 22, 6)

const plots: Plot[] = []
const hosts: HTMLElement[] = []

afterEach(() => {
  for (const plot of plots.splice(0)) plot.destroy()
  for (const element of hosts.splice(0)) element.remove()
})

async function frame() {
  for (let i = 0; i < 3; i += 1) await new Promise(requestAnimationFrame)
}

describe('fitTickLabels', () => {
  // Ten ticks of 30 units wide on a range of `width`, thinned by the tick count.
  const fitting = (width: number, options: Partial<TickFitting> = {}): TickFitting => ({
    count: 10,
    ticks: (count) =>
      Array.from({ length: count }, (_, i) => ({
        value: (i * 10) / count,
        primary: 'label',
        secondary: '',
      })),
    position: (value) => (Number(value) / 10) * width,
    measure: (text) => (text ? 30 : 0),
    lineHeight: 12,
    ...options,
  })

  test('keeps the requested ticks while they have a gap of 8', () => {
    expect(fitTickLabels(fitting(380))).toHaveLength(10)
    expect(fitTickLabels(fitting(379))).toHaveLength(9)
  })

  test('lets rotated labels stand a line height apart', () => {
    expect(fitTickLabels(fitting(140, { labelAngle: 90 }))).toHaveLength(10)
    expect(fitTickLabels(fitting(139, { labelAngle: 90 }))).toHaveLength(9)
  })

  test('leaves out labels when no coarser step fits', () => {
    const fixed = fitting(100).ticks(10)
    const ticks = fitTickLabels(fitting(100, { ticks: () => fixed }))
    expect(ticks.map(({ value }) => value)).toEqual([0, 4, 8])
  })

  test('takes every third day between two days and a week', () => {
    const days = (step: number) =>
      Array.from({ length: Math.ceil(9 / step) }, (_, i) => ({
        value: i * step * day,
        primary: 'label',
        secondary: '',
      }))
    const ticks = fitTickLabels(
      fitting(0, {
        count: 3,
        ticks: (count) => days([7, 2, 1][count - 1]),
        position: (value) => (Number(value) / day) * 15,
        dayNumber: (value) => Number(value) / day,
      }),
    )
    expect(ticks.map(({ value }) => Number(value) / day)).toEqual([0, 3, 6])
  })
})

interface Options {
  width: number
  domain?: [number, number]
  timeZone?: string
  style?: 'classic' | 'default'
}

async function timePlot({
  width,
  domain = [start, start + 7.75 * day],
  timeZone = 'UTC',
  style = 'classic',
}: Options) {
  const element = document.createElement('div')
  element.style.setProperty('--fews-chart-font-size', '14.4px')
  document.body.append(element)
  hosts.push(element)
  const plot = createPlot(element, {
    width,
    height: 300,
    scales: { t: timeScale({ domain, timeZone }), q: linearScale({ domain: [0, 10] }) },
    axes: [
      axis('t', { position: 'bottom', style, grid: true }),
      axis('q', { position: 'left', style }),
    ],
  })
  plots.push(plot)
  await frame()
  return plot
}

const texts = (plot: Plot, selector: string) =>
  [...plot.element.querySelectorAll(`[data-scale="t"] ${selector}`)]
    .filter((node) => node.textContent)
    .map((node) => ({ text: node.textContent, box: node.getBoundingClientRect() }))

const rows = (plot: Plot, style: string) =>
  style === 'classic'
    ? [texts(plot, '.tick text')]
    : [texts(plot, 'text:not([data-tick-context])'), texts(plot, '[data-tick-context]')]

function smallestGap(row: ReturnType<typeof texts>) {
  const boxes = row.map(({ box }) => box).sort((a, b) => a.left - b.left)
  return Math.min(Infinity, ...boxes.slice(1).map((box, i) => box.left - boxes[i].right))
}

const domains: Record<string, [number, number]> = {
  week: [start, start + 7.75 * day],
  hours: [start, start + 9 * hour],
  'spring forward': [Date.UTC(2026, 2, 28, 18), Date.UTC(2026, 2, 29, 8)],
  'fall back': [Date.UTC(2026, 9, 24, 12), Date.UTC(2026, 9, 26, 12)],
  months: [start, start + 75 * day],
  years: [start, start + 800 * day],
}

describe('time axis labels', () => {
  for (const style of ['classic', 'default'] as const) {
    test(`keep a gap on a narrow ${style} axis, over zooms, time zones and DST`, async () => {
      const failures: string[] = []
      for (const timeZone of ['UTC', 'Europe/Amsterdam', 'Asia/Kathmandu']) {
        for (const [name, domain] of Object.entries(domains)) {
          for (const width of [700, 400, 320, 220, 120]) {
            const plot = await timePlot({ width, domain, timeZone, style })
            for (const row of rows(plot, style)) {
              const gap = smallestGap(row)
              // Text is measured before it is drawn, which differs by a fraction of a pixel.
              if (gap < 7) failures.push(`${timeZone} ${name} ${width}px: ${gap.toFixed(1)}`)
            }
            expect(rows(plot, style)[0].length).toBeGreaterThan(0)
            plot.destroy()
          }
        }
      }
      expect(failures).toEqual([])
    })
  }

  test('take a coarser regular step when the plot narrows, and return when it widens', async () => {
    const plot = await timePlot({ width: 700 })
    const labels = () => texts(plot, '.tick text').map(({ text }) => text)
    const wide = labels()
    expect(wide).toHaveLength(8)

    plot.update({ width: 320 })
    await frame()
    expect(labels()).toEqual(wide.filter((_, i) => i % 2 === 0))
    // Gridlines follow the labels.
    expect(plot.element.querySelectorAll('[data-layer="grid"] > g:first-child .tick')).toHaveLength(
      labels().length,
    )

    plot.update({ width: 700 })
    await frame()
    expect(labels()).toEqual(wide)
  })

  test('keep numeric labels apart on a narrow horizontal axis', async () => {
    const element = document.createElement('div')
    document.body.append(element)
    hosts.push(element)
    const plot = createPlot(element, {
      width: 200,
      height: 200,
      directions: { q: 'x', level: 'y' },
      scales: { q: linearScale({ domain: [0, 1_000_000] }), level: linearScale() },
      axes: [axis('q', { position: 'bottom', style: 'classic' })],
    })
    plots.push(plot)
    await frame()
    const row = [...plot.element.querySelectorAll('[data-scale="q"] .tick text')].map((node) => ({
      text: node.textContent,
      box: node.getBoundingClientRect(),
    }))
    expect(row.length).toBeGreaterThan(1)
    expect(smallestGap(row)).toBeGreaterThanOrEqual(7)
  })
})
