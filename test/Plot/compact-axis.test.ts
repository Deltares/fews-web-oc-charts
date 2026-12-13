import { afterEach, describe, expect, test } from 'vite-plus/test'
import {
  axis,
  createPlot,
  createTable,
  histogram,
  linearScale,
  timeScale,
  type Plot,
} from '../../src/index.js'
import { placeCompactLabels } from '../../src/plot/axes/compact-axis.js'
import type { DisplayConversionOptions } from '../../src/scales/units.js'

const plots: Plot[] = []
const hosts: HTMLElement[] = []
const styles: HTMLStyleElement[] = []

const foot: DisplayConversionOptions = { unit: 'ft', scale: 1 / 0.3048, digits: 2 }
const metre: DisplayConversionOptions = { unit: 'm', scale: 1, digits: 2 }
const zero = { top: 0, right: 0, bottom: 0, left: 0 }

function host() {
  const element = document.createElement('div')
  document.body.append(element)
  hosts.push(element)
  return element
}

function plot(config: Parameters<typeof createPlot>[1]) {
  const result = createPlot(host(), config)
  plots.push(result)
  return result
}

async function frame() {
  await new Promise(requestAnimationFrame)
  await new Promise(requestAnimationFrame)
}

afterEach(() => {
  for (const current of plots.splice(0)) current.destroy()
  for (const element of hosts.splice(0)) element.remove()
  for (const element of styles.splice(0)) element.remove()
})

/** 14 bins over 0–3.5 m: 15 edges. */
const edges = Array.from({ length: 15 }, (_, index) => index * 0.25)
const members = [0.3, 0.6, 0.7, 1.1, 1.2, 1.25, 1.6, 2.1, 2.2, 2.9, 3.3]

function lens(options: { height?: number; axis?: Parameters<typeof axis>[1]; unit?: object } = {}) {
  const value = linearScale({
    domain: [edges[0], edges.at(-1)!],
    unit: options.unit ?? { source: 'm', display: metre },
  })
  const count = linearScale({ nice: true })
  const valueAxis = axis('value', {
    position: 'bottom',
    style: 'compact',
    tickValues: edges,
    labelValues: [edges[0], edges.at(-1)!],
    ...options.axis,
  })
  const current = plot({
    width: 220,
    height: options.height ?? 69,
    margins: zero,
    directions: { value: 'x', count: 'y' },
    scales: { value, count },
    axes: [valueAxis],
    marks: [
      histogram(createTable({ row: members.map((_, index) => index), member: members }), {
        x: 'member',
        scales: { x: 'value', y: 'count' },
        bins: edges,
      }),
    ],
  })
  return { current, value, valueAxis }
}

const group = (current: Plot) =>
  current.element.querySelector<SVGGElement>('[data-axis-style="compact"]')!
const ticks = (current: Plot) => [
  ...current.element.querySelectorAll<SVGLineElement>('.fews-chart-compact-axis__tick'),
]
const labels = (current: Plot) => [
  ...current.element.querySelectorAll<SVGTextElement>('.fews-chart-compact-axis__label'),
]
const attribute = (element: Element, name: string) => Number(element.getAttribute(name))

describe('compact axis (#318)', () => {
  test('a 220 × 69 lens keeps 56 px for the bars, a 220 × 56 one 43 px', async () => {
    const { current } = lens()
    await frame()
    expect(current.regions.get().plot).toEqual({ x: 0, y: 0, width: 220, height: 56 })
    expect(current.regions.get().axes[0]).toEqual({ x: 0, y: 56, width: 220, height: 13 })
    const small = lens({ height: 56 }).current
    await frame()
    expect(small.regions.get().plot.height).toBeGreaterThanOrEqual(43)
    expect(small.regions.get().plot.height).toBe(43)
  })

  test('draws a baseline, 2.5 px ticks and 8 px labels 1 px above the band edge', async () => {
    const { current } = lens()
    await frame()
    const baseline = current.element.querySelector('.fews-chart-compact-axis__baseline')!
    expect([attribute(baseline, 'x1'), attribute(baseline, 'x2')]).toEqual([0, 220])
    expect(attribute(baseline, 'y1')).toBe(56.5)
    expect(baseline.getAttribute('stroke-width')).toBe('0.75')
    for (const tick of ticks(current)) {
      expect(attribute(tick, 'y1')).toBe(56)
      expect(attribute(tick, 'y2')).toBe(58.5)
      expect(tick.getAttribute('stroke-width')).toBe('0.75')
    }
    expect(group(current).getAttribute('font-size')).toBe('8')
    for (const label of labels(current)) expect(attribute(label, 'y')).toBe(68)
    expect(getComputedStyle(labels(current)[0]).fontSize).toBe('8px')
    // No caption in compact style.
    expect(current.element.querySelector('[data-axis-caption]')).toBeNull()
  })

  test('draws a tick line at every tick value and text only at the label values', async () => {
    const { current } = lens()
    await frame()
    const binding = current.scales.value
    expect(ticks(current).map((tick) => attribute(tick, 'x1'))).toEqual(
      edges.map((edge) => binding.project(edge)),
    )
    expect(labels(current).map((label) => label.textContent)).toEqual(['0.00', '3.50'])
  })

  test('aligns the ends to the plot edges and drops overlapping inner labels', async () => {
    const { current } = lens({ axis: { labelValues: edges } })
    await frame()
    const shown = labels(current)
    expect(shown.length).toBeGreaterThan(2)
    expect(shown.length).toBeLessThan(edges.length)
    expect(shown[0].textContent).toBe('0.00')
    expect(shown[0].getAttribute('text-anchor')).toBe('start')
    expect(attribute(shown[0], 'x')).toBe(0)
    expect(shown.at(-1)!.textContent).toBe('3.50')
    expect(shown.at(-1)!.getAttribute('text-anchor')).toBe('end')
    expect(attribute(shown.at(-1)!, 'x')).toBe(220)
    const binding = current.scales.value
    const boxes = shown.map((label) => label.getBBox())
    for (const [index, label] of shown.entries()) {
      // Labels never move off their tick.
      expect(attribute(label, 'x')).toBe(binding.project(Number(label.textContent)))
      if (index > 0)
        expect(boxes[index].x).toBeGreaterThan(boxes[index - 1].x + boxes[index - 1].width)
    }
    expect(boxes[0].x).toBeGreaterThanOrEqual(-0.5)
    expect(boxes.at(-1)!.x + boxes.at(-1)!.width).toBeLessThanOrEqual(220.5)
  })

  test('labels follow a display-unit change while ticks stay at the source values', async () => {
    const { current, value } = lens()
    await frame()
    const before = ticks(current).map((tick) => attribute(tick, 'x1'))
    value.update({ unit: { display: foot } })
    await frame()
    expect(labels(current).map((label) => label.textContent)).toEqual(['0.00', '11.48'])
    expect(ticks(current).map((tick) => attribute(tick, 'x1'))).toEqual(before)
  })

  test('shows the unit after the last label only when asked', async () => {
    const { current, valueAxis } = lens({ unit: { source: 'm', datum: 'NAP', display: metre } })
    await frame()
    expect(labels(current).at(-1)!.textContent).toBe('3.50')
    valueAxis.update({ unitPosition: 'after-last' })
    await frame()
    expect(labels(current).map((label) => label.textContent)).toEqual(['0.00', '3.50 m NAP'])
    valueAxis.update({ unit: 'm' })
    await frame()
    expect(labels(current).at(-1)!.textContent).toBe('3.50 m')
  })

  test('colours follow currentColor and the class hook; the font is inherited', async () => {
    const style = document.createElement('style')
    style.textContent = '.fews-chart-compact-axis { color: rgb(1, 2, 3); }'
    document.head.append(style)
    styles.push(style)
    const { current } = lens()
    current.element.parentElement!.style.fontFamily = 'serif'
    await frame()
    const node = group(current)
    for (const element of [node, ...node.querySelectorAll('*')]) {
      expect(element.hasAttribute('font-family')).toBe(false)
      for (const name of ['fill', 'stroke']) {
        const paint = element.getAttribute(name)
        if (paint) expect(paint).toBe('currentColor')
      }
    }
    expect(getComputedStyle(labels(current)[0]).fill).toBe('rgb(1, 2, 3)')
    expect(getComputedStyle(ticks(current)[0]).stroke).toBe('rgb(1, 2, 3)')
    expect(getComputedStyle(labels(current)[0]).fontFamily).toBe(
      getComputedStyle(current.element).fontFamily,
    )
  })

  test('a compact top axis mirrors the band above the plot', async () => {
    const { current } = lens({ axis: { position: 'top' } })
    await frame()
    expect(current.regions.get().plot).toEqual({ x: 0, y: 13, width: 220, height: 56 })
    expect(attribute(ticks(current)[0], 'y2')).toBe(10.5)
    const first = labels(current)[0]
    expect(attribute(first, 'y')).toBe(1)
    expect(first.getAttribute('dominant-baseline')).toBe('hanging')
  })

  test('works on a time scale', async () => {
    const hour = 3_600_000
    const start = Date.UTC(2026, 11, 13, 0)
    const hours = Array.from({ length: 7 }, (_, index) => start + index * 4 * hour)
    const t = timeScale({ domain: [hours[0], hours.at(-1)!], timeZone: 'UTC' })
    const current = plot({
      width: 220,
      height: 40,
      margins: zero,
      directions: { t: 'x', y: 'y' },
      scales: { t, y: linearScale({ domain: [0, 1] }) },
      axes: [
        axis('t', { position: 'bottom', style: 'compact', tickValues: hours, locale: 'en-GB' }),
      ],
    })
    await frame()
    expect(current.regions.get().plot.height).toBe(27)
    expect(ticks(current)).toHaveLength(7)
    const shown = labels(current)
    expect(shown[0].getAttribute('text-anchor')).toBe('start')
    expect(shown.at(-1)!.getAttribute('text-anchor')).toBe('end')
    expect(shown.map((label) => label.textContent)).toContain('12:00')
    // Computed ticks without explicit values also work.
    const plain = plot({
      width: 220,
      height: 40,
      margins: zero,
      directions: { t: 'x', y: 'y' },
      scales: { t: timeScale({ domain: [hours[0], hours.at(-1)!] }), y: linearScale() },
      axes: [axis('t', { position: 'bottom', style: 'compact' })],
    })
    await frame()
    expect(ticks(plain).length).toBeGreaterThan(1)
    expect(labels(plain).length).toBeGreaterThan(0)
  })
})

describe('explicit ticks on default axes (#318)', () => {
  test('tick lines at tickValues, text at labelValues', async () => {
    const current = plot({
      width: 400,
      height: 200,
      directions: { x: 'x', y: 'y' },
      scales: { x: linearScale({ domain: [0, 10] }), y: linearScale({ domain: [0, 1] }) },
      axes: [
        axis('x', { position: 'bottom', tickValues: [0, 2.5, 5, 7.5, 10], labelValues: [0, 10] }),
      ],
    })
    await frame()
    const node = current.element.querySelector('[data-scale="x"]')!
    // The baseline plus one line per tick value.
    expect(node.querySelectorAll('line')).toHaveLength(6)
    const texts = [...node.querySelectorAll('text:not([data-axis-caption])')]
    expect(texts.map((text) => text.textContent)).toEqual(['0', '10'])
  })
})

describe('compact label placement (#318)', () => {
  const plotRegion = { x: 0, y: 0, width: 100, height: 10 }
  const measure = (text: string) => text.length * 5
  const candidates = (xs: number[]) => xs.map((x) => ({ value: x, text: String(x), x }))

  test('keeps the ends and drops inner labels that overlap', () => {
    const placed = placeCompactLabels(
      candidates([0, 5, 30, 33, 60, 95, 100]),
      '',
      measure,
      plotRegion,
    )
    expect(placed.map((label) => [label.x, label.anchor])).toEqual([
      [0, 'start'],
      [30, 'middle'],
      [60, 'middle'],
      [100, 'end'],
    ])
  })

  test('drops the last end when the two ends overlap; the unit moves to the new last', () => {
    const placed = placeCompactLabels(candidates([0, 4]), 'm', measure, { ...plotRegion, width: 4 })
    expect(placed.map((label) => [label.text, label.anchor])).toEqual([['0 m', 'start']])
  })

  test('a single label is centred unless it would cross an edge', () => {
    expect(placeCompactLabels(candidates([50]), '', measure, plotRegion)[0].anchor).toBe('middle')
    expect(placeCompactLabels(candidates([2]), '', measure, plotRegion)[0].anchor).toBe('start')
    expect(placeCompactLabels(candidates([99]), '', measure, plotRegion)[0].anchor).toBe('end')
  })
})

describe('compact axis validation (#318)', () => {
  test.each([
    [{ style: 'compact', position: 'left' }, /compact y axis is not available/],
    [{ style: 'compact', position: 'right' }, /compact y axis is not available/],
    [{ style: 'compact', position: 'bottom', crossAt: { scale: 'y', value: 0 } }, /crossAt/],
    [{ style: 'compact', position: 'bottom', labelAngle: 45 }, /labelAngle 0/],
    [{ style: 'compact', position: 'bottom', unitPosition: 'before' }, /hidden or after-last/],
    [{ position: 'bottom', unitPosition: 'after-last' }, /requires style compact/],
    [{ style: 'classic', position: 'bottom', tickValues: [1] }, /default or compact/],
    [{ position: 'bottom', tickValues: 1 }, /must be an array/],
    [{ position: 'bottom', labelValues: [Number.NaN] }, /finite numbers or strings/],
    [{ style: 'wide', position: 'bottom' }, /default, classic or compact/],
  ])('rejects %o', (options, message) => {
    expect(() => axis('x', options as Parameters<typeof axis>[1])).toThrow(message)
  })

  test('rejects a move to the left and values of the wrong kind', () => {
    const handle = axis('x', { position: 'bottom', style: 'compact' })
    expect(() => handle.update({ position: 'left' })).toThrow(/compact y axis/)
    expect(handle.options.get().resolved.position).toBe('bottom')
    expect(() =>
      plot({
        width: 100,
        height: 50,
        directions: { x: 'x', y: 'y' },
        scales: { x: linearScale({ domain: [0, 1] }), y: linearScale() },
        axes: [axis('x', { position: 'bottom', style: 'compact', tickValues: ['a'] })],
      }),
    ).toThrow(/must be numbers on scale "x"/)
  })
})
