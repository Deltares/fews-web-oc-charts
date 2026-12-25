import { afterEach, describe, expect, test } from 'vite-plus/test'
import { scaleLog } from 'd3-scale'
import { axis, createPlot, linearScale, logScale, timeScale, type Plot } from '../../src/index.js'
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
        days: { ticks: () => days(1), number: (value) => Number(value) / day },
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

/** A time axis of 14.4 px labels on a plot that is about 373 px wide at a width of 413. */
async function axisOf(width: number, style: 'classic' | 'default', locale = 'en-GB') {
  const element = document.createElement('div')
  element.style.setProperty('--fews-chart-font-size', '14.4px')
  document.body.append(element)
  hosts.push(element)
  const t = timeScale({ domain: [start, start + day], timeZone: 'UTC', locale })
  const plot = createPlot(element, {
    width,
    height: 300,
    scales: { t, q: linearScale({ domain: [0, 10] }) },
    axes: [axis('t', { position: 'bottom', style }), axis('q', { position: 'left', style })],
  })
  plots.push(plot)
  await frame()
  return async (from: number, span: number) => {
    t.domain.set([from, from + span])
    await frame()
    // The dates: the tick labels of a classic axis, the second line of a default one.
    return rows(plot, style)[style === 'classic' ? 0 : 1].map(({ text }) => text)
  }
}

describe('time axis labels over many periods', () => {
  test.each([413, 520])('never leave one date alone at a width of %i', async (width) => {
    const labels = await axisOf(width, 'default')
    const single: string[] = []
    for (const days of [8, 10, 13, 16]) {
      for (let offset = 0; offset < 31; offset += 1) {
        const from = Date.UTC(2026, 4, 15, 6) + offset * day
        const shown = await labels(from, days * day)
        if (shown.length < 2) single.push(`${new Date(from).toISOString()} +${days}d`)
      }
    }
    expect(single).toEqual([])
  })

  test.each(
    (['classic', 'default'] as const).flatMap((style) =>
      [405, 413, 421].map((width) => [style, width] as const),
    ),
  )(
    'keep their step while a %s axis of width %i is panned',
    async (style, width) => {
      const labels = await axisOf(width, style, 'nl')
      const span = 7.75 * day
      const steps: number[] = []
      // Over three screens, in steps of half a day or less.
      for (let i = 0; i <= 60; i += 1) {
        // Past 1 September, whose label is the long name of the month.
        const shown = await labels(Date.UTC(2026, 7, 20, 6) + (i * 3 * span) / 60, span)
        const dates = shown.map((text) => Number(/\d+/.exec(text)?.[0]))
        // The smallest difference of the day numbers, which skips the turn of the month.
        const differences = dates.slice(1).map((date, k) => date - dates[k])
        steps.push(Math.min(...differences.filter((difference) => difference > 0)))
      }
      const changes = steps.slice(1).filter((step, i) => step !== steps[i])
      expect(changes.length, steps.join()).toBeLessThanOrEqual(1)
    },
    30_000,
  )
})

/** Time axes for every locale, span and plot width, which move together so a sweep stays fast. */
function axesOfWeeks(style: 'classic' | 'default') {
  const axes = []
  for (const locale of ['nl', 'en-GB']) {
    for (const days of [35, 45, 50]) {
      for (const plotWidth of [250, 300, 333, 373]) {
        const element = document.createElement('div')
        element.style.setProperty('--fews-chart-font-size', '14.4px')
        // A plot out of view is not drawn, so they all stand on top of each other.
        element.style.position = 'fixed'
        element.style.top = '0'
        document.body.append(element)
        hosts.push(element)
        const t = timeScale({ domain: [start, start + day], timeZone: 'UTC', locale })
        const plot = createPlot(element, {
          width: plotWidth + 40,
          height: 100,
          scales: { t, q: linearScale({ domain: [0, 10] }) },
          axes: [axis('t', { position: 'bottom', style }), axis('q', { position: 'left', style })],
        })
        plots.push(plot)
        axes.push({ name: `${locale} ${days}d ${plotWidth}px`, plot, t, days })
      }
    }
  }
  return axes
}

describe('time axis labels over periods of some weeks', () => {
  test.each(
    (['classic', 'default'] as const).flatMap((style) =>
      (['fresh', 'moving on'] as const).map((mode) => [style, mode] as const),
    ),
  )(
    'keep two labels on a %s axis, %s',
    async (style, mode) => {
      const axes = axesOfWeeks(style)
      const single: string[] = []
      // Every other day of half a year.
      for (let i = 0; i < 90; i += 1) {
        const from = Date.UTC(2026, 9, 1, 6) + 2 * i * day
        // A span that differs by a minute from the last one forgets the step.
        const extra = mode === 'fresh' ? (i % 2) * 60_000 : 0
        for (const { t, days } of axes) t.domain.set([from, from + days * day + extra])
        await frame()
        for (const { name, plot } of axes) {
          const shown = Math.max(...rows(plot, style).map((row) => row.length))
          if (shown < 2) single.push(`${name} ${new Date(from).toISOString().slice(0, 10)}`)
        }
      }
      expect(single).toEqual([])
    },
    120_000,
  )
})

describe('time axis step while the configuration is rebuilt', () => {
  test('keeps its step when the same format is passed again', async () => {
    const element = document.createElement('div')
    element.style.setProperty('--fews-chart-font-size', '14.4px')
    document.body.append(element)
    hosts.push(element)
    // Only the first of September has a long label.
    const format = () => (value: unknown) => {
      const date = new Date(Number(value)).getUTCDate()
      return date === 1 ? 'September' : String(date)
    }
    const span = 7.75 * day
    const before = Date.UTC(2026, 7, 28, 6)
    const after = Date.UTC(2026, 8, 3, 6)
    const t = timeScale({ domain: [before, before + span] })
    const bottom = axis('t', { position: 'bottom', style: 'classic', format: format() })
    const plot = createPlot(element, {
      width: 300,
      height: 300,
      scales: { t, q: linearScale() },
      axes: [bottom],
    })
    plots.push(plot)
    await frame()
    const count = () => texts(plot, '.tick text').length
    expect(count()).toBeLessThan(6)
    const coarse = count()
    bottom.update({ format: format() })
    t.domain.set([after, after + span])
    await frame()
    expect(count()).toBeLessThanOrEqual(coarse)
  })
})

describe('log axis labels', () => {
  test.each([900, 220])('thin without their gridlines at a width of %i', async (width) => {
    const element = document.createElement('div')
    element.style.setProperty('--fews-chart-font-size', '14.4px')
    document.body.append(element)
    hosts.push(element)
    const plot = createPlot(element, {
      width,
      height: 200,
      directions: { q: 'x', level: 'y' },
      scales: { q: logScale({ domain: [1, 1000] }), level: linearScale() },
      axes: [axis('q', { position: 'bottom', grid: true })],
    })
    plots.push(plot)
    await frame()
    const ticks = scaleLog().domain([1, 1000]).ticks(6).length
    expect(plot.element.querySelectorAll('[data-layer="grid"] line')).toHaveLength(ticks)
    const row = [...plot.element.querySelectorAll('[data-scale="q"] text')]
      .filter((node) => node.textContent)
      .map((node) => ({ text: node.textContent, box: node.getBoundingClientRect() }))
    expect(row.length).toBeGreaterThan(1)
    expect(smallestGap(row)).toBeGreaterThanOrEqual(7)
  })

  test.each(['classic', 'default'] as const)(
    'show more than one label over less than two decades in the %s style',
    async (style) => {
      const element = document.createElement('div')
      document.body.append(element)
      hosts.push(element)
      const plot = createPlot(element, {
        width: 300,
        height: 200,
        directions: { q: 'x', level: 'y' },
        scales: { q: logScale({ domain: [0.5, 30] }), level: linearScale() },
        axes: [axis('q', { position: 'bottom', style })],
      })
      plots.push(plot)
      await frame()
      const labels = [...plot.element.querySelectorAll('[data-scale="q"] text')]
        .map((node) => node.textContent)
        .filter(Boolean)
      expect(labels).toEqual(['0.5', '1', '2', '5', '10', '20'])
    },
  )

  test('show more than one label within a decade with bounds that are not round', async () => {
    const element = document.createElement('div')
    document.body.append(element)
    hosts.push(element)
    const q = logScale({ domain: [1.058, 2.646] })
    const plot = createPlot(element, {
      width: 200,
      height: 200,
      directions: { q: 'x', level: 'y' },
      scales: { q, level: linearScale() },
      axes: [axis('q', { position: 'bottom' })],
    })
    plots.push(plot)
    for (const domain of [
      [1.058, 2.646],
      [10.42, 26.06],
      [3.321, 4.982],
      [0.2303, 0.3455],
    ] as [number, number][]) {
      q.domain.set(domain)
      await frame()
      const row = [...plot.element.querySelectorAll('[data-scale="q"] text')]
        .filter((node) => node.textContent)
        .map((node) => ({ text: node.textContent, box: node.getBoundingClientRect() }))
      expect(row.length).toBeGreaterThan(1)
      expect(smallestGap(row)).toBeGreaterThanOrEqual(7)
    }
  })
})
