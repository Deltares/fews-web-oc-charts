import { scaleLog } from 'd3-scale'
import { afterEach, describe, expect, test } from 'vite-plus/test'
import {
  axis,
  createPlot,
  degreesScale,
  linearScale,
  logScale,
  plotToSvg,
  timeScale,
  type Plot,
  type ScaleHandle,
} from '../../src/index.js'

const plots: Plot[] = []
const hosts: HTMLElement[] = []

afterEach(() => {
  for (const plot of plots.splice(0)) plot.destroy()
  for (const element of hosts.splice(0)) element.remove()
})

async function frame() {
  for (let i = 0; i < 3; i += 1) await new Promise(requestAnimationFrame)
}

type AxisInput = NonNullable<Parameters<typeof axis>[1]>
type Style = 'classic' | 'default'

interface Options {
  height: number
  style?: Style
  axisOptions?: AxisInput
  right?: ScaleHandle
}

/** A plot with a value axis; `height` is that of the plot itself, without the margins. */
async function plotOf(
  value: ScaleHandle,
  { height, style = 'classic', axisOptions, right }: Options,
) {
  const element = document.createElement('div')
  document.body.append(element)
  hosts.push(element)
  const plot = createPlot(element, {
    width: 400,
    height: height + 40,
    autoMargins: false,
    margins: { top: 20, right: 50, bottom: 20, left: 50 },
    axisLayout: 'inset',
    directions: { t: 'x', q: 'y', ...(right ? { r: 'y' as const } : {}) },
    scales: {
      t: timeScale({ domain: [0, 86_400_000], timeZone: 'UTC' }),
      q: value,
      ...(right ? { r: right } : {}),
    },
    axes: [
      axis('q', { position: 'left', style, grid: true, ...axisOptions }),
      ...(right ? [axis('r', { position: 'right', style })] : []),
    ],
  })
  plots.push(plot)
  await frame()
  return plot
}

const labelNodes = (plot: Plot, scale = 'q') =>
  [...plot.element.querySelectorAll(`[data-scale="${scale}"] text`)].filter(
    (node) => node.textContent,
  )

const labels = (plot: Plot, scale?: string) =>
  labelNodes(plot, scale).map((node) => node.textContent)

/**
 * The smallest space between two labels; negative when they overlap. A line of text is as high as
 * its font size here: the box of the browser has empty space above and below it.
 */
function smallestGap(plot: Plot, scale?: string) {
  const boxes = labelNodes(plot, scale)
    .map((node) => {
      const { top, bottom, height } = node.getBoundingClientRect()
      const rotated = !!node.getAttribute('transform')
      const space = rotated ? 0 : (height - Number.parseFloat(getComputedStyle(node).fontSize)) / 2
      return { top: top + space, bottom: bottom - space }
    })
    .sort((a, b) => a.top - b.top)
  return Math.min(Infinity, ...boxes.slice(1).map((box, i) => box.top - boxes[i].bottom))
}

const gridLines = (plot: Plot, style: Style) =>
  plot.element.querySelectorAll(
    style === 'classic' ? '[data-layer="grid"] .tick line' : '[data-layer="grid"] line',
  ).length

const tickLines = (plot: Plot, style: Style) =>
  plot.element.querySelectorAll(
    style === 'classic' ? '[data-scale="q"] .tick line' : '[data-scale="q"] line',
  ).length - (style === 'classic' ? 0 : 1)

const domains: [number, number][] = [
  [0, 100],
  [0, 8],
  [-0.35, 0.72],
  [3, 97],
  [1012.4, 1013.1],
  [-250, -20],
  [0, 1_250_000],
]

describe.each(['classic', 'default'] as const)('value axis in the %s style', (style) => {
  test('keeps its labels apart at every height, with tick and grid lines that agree', async () => {
    const failures: string[] = []
    for (const domain of domains) {
      for (const reverse of [false, true]) {
        for (const height of [300, 150, 90, 75, 50, 40]) {
          const plot = await plotOf(linearScale({ domain, reverse }), { height, style })
          const name = `${domain.join()} ${reverse ? 'reversed ' : ''}${height}px`
          const count = labels(plot).length
          if (smallestGap(plot) < 1.5) failures.push(`${name}: overlap`)
          if (count < 2) failures.push(`${name}: ${count} labels`)
          if (domain[0] === 0 && !labels(plot).some((text) => Number(text) === 0)) {
            failures.push(`${name}: no zero`)
          }
          if (gridLines(plot, style) !== count) failures.push(`${name}: gridlines`)
          if (tickLines(plot, style) !== count) failures.push(`${name}: tick lines`)
          plot.destroy()
        }
      }
    }
    expect(failures).toEqual([])
  })

  test('takes tickCount as a maximum', async () => {
    const count = async (height: number, tickCount: number) => {
      const scale = linearScale({ domain: [0, 100] })
      const plot = await plotOf(scale, { height, style, axisOptions: { tickCount } })
      const { length } = labels(plot)
      plot.destroy()
      return length
    }
    expect(await count(300, 10)).toBe(11)
    expect(await count(300, 2)).toBe(3)
    expect(await count(75, 2)).toBe(3)
    expect(await count(75, 10)).toBeLessThan(7)
    expect(await count(75, 10)).toBeGreaterThan(1)
  })

  test('gets the requested ticks back when the plot grows', async () => {
    const plot = await plotOf(linearScale({ domain: [0, 100] }), { height: 300, style })
    const all = labels(plot)
    plot.update({ height: 90 })
    await frame()
    expect(labels(plot).length).toBeLessThan(all.length)
    plot.update({ height: 340 })
    await frame()
    expect(labels(plot)).toEqual(all)
  })

  test('fits the labels of two axes', async () => {
    const plot = await plotOf(linearScale({ domain: [0, 100] }), {
      height: 75,
      style,
      right: linearScale({ domain: [-3, 4], reverse: true }),
    })
    for (const scale of ['q', 'r']) {
      expect(smallestGap(plot, scale)).toBeGreaterThanOrEqual(0)
      expect(labels(plot, scale).length).toBeGreaterThan(1)
    }
  })

  test('fits directions and rotated labels', async () => {
    const degrees = await plotOf(degreesScale({ domain: [0, 360] }), { height: 60, style })
    expect(smallestGap(degrees)).toBeGreaterThanOrEqual(0)
    expect(labels(degrees).length).toBeGreaterThan(1)
    const rotated = await plotOf(linearScale({ domain: [0, 100_000] }), {
      height: 120,
      style,
      axisOptions: { labelAngle: -90 },
    })
    expect(smallestGap(rotated)).toBeGreaterThanOrEqual(0)
    expect(labels(rotated).length).toBeGreaterThan(1)
  })
})

test('keeps labels that are exactly their font size and 2 pixels apart', async () => {
  const plot = await plotOf(linearScale({ domain: [1012.4, 1013.1] }), { height: 98 })
  expect(labels(plot)).toHaveLength(8)
})

test('prefers steps of 40 over steps of 30', async () => {
  const plot = await plotOf(linearScale({ domain: [5, 95] }), {
    height: 40,
    axisOptions: { tickCount: 10 },
  })
  expect(labels(plot)).toEqual(['40', '80'])
})

describe.each(['classic', 'default'] as const)('vertical log axis in the %s style', (style) => {
  test.each([
    [[0.5, 30], 300, [0.5, 1, 2, 5, 10, 20]],
    [[0.5, 30], 60, [1, 10]],
    [[1, 1000], 85, [1, 10, 100, 1000]],
    [[1, 1000], 45, [1, 10, 100, 1000]],
    [[3, 30], 60, [5, 10, 20]],
  ])('shows %j at a height of %i with the labels %j', async (domain, height, expected) => {
    const plot = await plotOf(logScale({ domain: domain as [number, number] }), { height, style })
    expect(labels(plot).map((text) => Number(text.replace(/[^\d.]/g, '')))).toEqual(expected)
    expect(smallestGap(plot)).toBeGreaterThanOrEqual(1.5)
  })

  test('keeps two labels where there is room, also without a power of ten', async () => {
    for (const domain of [
      [2, 8],
      [0.5, 30],
      [7, 13],
      [30, 95],
    ] as [number, number][]) {
      const plot = await plotOf(logScale({ domain }), { height: 40, style })
      expect(labels(plot).length).toBeGreaterThan(1)
      expect(smallestGap(plot)).toBeGreaterThanOrEqual(1.5)
      plot.destroy()
    }
  })
})

test('a log axis in the default style keeps its gridlines', async () => {
  const plot = await plotOf(logScale({ domain: [1, 1000] }), { height: 90, style: 'default' })
  expect(labels(plot)).toEqual(['1', '10', '100', '1,000'])
  expect(gridLines(plot, 'default')).toBe(28)
})

test('a log axis in the default style has two labels wherever two of its ticks have room', async () => {
  const scale = logScale({ domain: [1, 10] })
  const plot = await plotOf(scale, { height: 150, style: 'default' })
  const failures: string[] = []
  for (const domain of [
    [1.058, 2.646],
    [10.42, 26.06],
    [3.321, 4.982],
    [0.2303, 0.3455],
    [1e-4, 1e6],
    [0.5, 30],
    [1.4, 5.6],
    [70, 1300],
  ] as [number, number][]) {
    for (const height of [300, 150, 90, 60, 40]) {
      scale.domain.set(domain)
      plot.update({ height: height + 40 })
      await frame()
      const name = `${domain.join()} ${height}px`
      const pixels = scaleLog()
        .domain(domain)
        .ticks(6)
        .map((value) => plot.scales.q.project(value))
      const count = labels(plot).length
      const fontSize = Number.parseFloat(getComputedStyle(labelNodes(plot)[0]).fontSize)
      const room = Math.max(...pixels) - Math.min(...pixels) >= fontSize + 2
      if (room && count < 2) failures.push(`${name}: ${count} labels`)
      if (smallestGap(plot) < 1.5) failures.push(`${name}: overlap`)
      const grid = gridLines(plot, 'default')
      if (grid !== tickLines(plot, 'default') || grid < count) failures.push(`${name}: gridlines`)
    }
  }
  expect(failures).toEqual([])
})

test('a log axis draws the ticks of its labels when they are not among all its ticks', async () => {
  const scale = logScale({ domain: [1.058, 2.646] })
  const plot = await plotOf(scale, { height: 150, style: 'default' })
  expect(labels(plot).length).toBeGreaterThan(1)
  const lines = [...plot.element.querySelectorAll('[data-layer="grid"] line')].map((line) =>
    Number(line.getAttribute('y1')),
  )
  for (const text of labels(plot)) {
    const pixel = plot.scales.q.project(Number(text))
    expect(Math.min(...lines.map((y) => Math.abs(y - pixel)))).toBeLessThan(0.01)
  }
})

test.each(['classic', 'default'] as const)(
  'an axis in the %s style crosses a log scale at the value of crossAt',
  async (style) => {
    const element = document.createElement('div')
    document.body.append(element)
    hosts.push(element)
    const plot = createPlot(element, {
      width: 400,
      height: 300,
      directions: { x: 'x', q: 'y' },
      scales: { x: linearScale({ domain: [0, 10] }), q: logScale({ domain: [1, 1000] }) },
      axes: [axis('x', { position: 'bottom', style, crossAt: { scale: 'q', value: 10 } })],
    })
    plots.push(plot)
    await frame()
    const line = plot.element
      .querySelector(`[data-scale="x"] ${style === 'classic' ? '.domain' : 'line'}`)!
      .getBoundingClientRect()
    const top = plot.element.getBoundingClientRect().top
    // The classic axis line has end ticks of 6 pixels below it.
    expect(Math.abs(line.top - top - plot.scales.q.project(10))).toBeLessThanOrEqual(1)
  },
)

test('a classic log axis has its ticks where the marks have the value', async () => {
  const plot = await plotOf(logScale({ domain: [1, 1000] }), { height: 90 })
  const { y } = plot.regions.get().plot
  for (const tick of plot.element.querySelectorAll('[data-scale="q"] .tick')) {
    const pixel = Number(/,([\d.]+)\)/.exec(tick.getAttribute('transform')!)![1])
    const value = Number(tick.textContent.replace(/\D/g, ''))
    // d3 aligns ticks to half a pixel.
    expect(Math.abs(plot.scales.q.project(value) - y - pixel)).toBeLessThanOrEqual(0.51)
  }
})

test('an image that is lower than the plot on the page has fewer ticks', async () => {
  const plot = await plotOf(linearScale({ domain: [0, 100] }), { height: 300 })
  const svg = await plotToSvg(plot, { width: 400, height: 115 })
  const root = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement
  const texts = [...root.querySelectorAll('text')].map((node) => node.textContent)
  // The labels of the time axis have a colon or four digits.
  expect(texts.filter((text) => /^\d{1,3}$/.test(text))).toEqual(['0', '50', '100'])
  expect(labels(plot)).toHaveLength(6)
})
