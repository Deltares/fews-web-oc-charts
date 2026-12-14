import { afterEach, describe, expect, test, vi } from 'vite-plus/test'
import {
  alignGroup,
  axis,
  bandScale,
  createPlot,
  createTable,
  histogram,
  linearScale,
  timeScale,
  type Plot,
} from '../../src/index.js'
import {
  compactFontWatchers,
  compactTextLayouts,
  placeCompactLabels,
} from '../../src/plot/axes/compact-axis.js'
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

function lens(
  options: {
    height?: number
    axis?: Parameters<typeof axis>[1]
    unit?: object
    scale?: object
    plot?: Partial<Parameters<typeof createPlot>[1]>
  } = {},
) {
  const value = linearScale({
    domain: [edges[0], edges.at(-1)!],
    unit: options.unit ?? { source: 'm', display: metre },
    ...options.scale,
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
    ...options.plot,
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

/** Bounding boxes of the kept compact labels, in SVG coordinates. */
const boxes = (current: Plot) => labels(current).map((label) => label.getBBox())

function expectNoOverlap(current: Plot) {
  const shown = boxes(current)
  for (let index = 1; index < shown.length; index += 1) {
    expect(shown[index].x).toBeGreaterThanOrEqual(shown[index - 1].x + shown[index - 1].width)
  }
}

describe('explicit ticks outside the domain (#318 review)', () => {
  function defaultPlot(extra: Parameters<typeof axis>[1] = {}) {
    const x = linearScale({ domain: [0, 10] })
    const current = plot({
      width: 400,
      height: 200,
      directions: { x: 'x', y: 'y' },
      scales: { x, y: linearScale({ domain: [0, 1] }) },
      axes: [axis('x', { position: 'bottom', grid: true, ...extra })],
    })
    return { current, x }
  }
  const axisLines = (current: Plot) => current.element.querySelectorAll('[data-scale="x"] line')
  const gridLines = (current: Plot) => current.element.querySelectorAll('[data-layer="grid"] line')
  const axisTexts = (current: Plot) =>
    [...current.element.querySelectorAll('[data-scale="x"] text:not([data-axis-caption])')].map(
      (node) => node.textContent,
    )

  test('default axes skip tick lines, labels and gridlines outside the domain', async () => {
    const { current } = defaultPlot({ tickValues: [-50, 5, 50], labelValues: [-50, 5, 50] })
    await frame()
    // The baseline plus the one tick inside the domain.
    expect(axisLines(current)).toHaveLength(2)
    expect(gridLines(current)).toHaveLength(1)
    expect(axisTexts(current)).toEqual(['5'])
    const { plot: region } = current.regions.get()
    for (const line of [...axisLines(current), ...gridLines(current)]) {
      expect(attribute(line, 'x1')).toBeGreaterThanOrEqual(region.x)
      expect(attribute(line, 'x1')).toBeLessThanOrEqual(region.x + region.width)
    }
  })

  test('out-of-domain labels are not measured', async () => {
    const make = (labelValues: number[]) =>
      plot({
        width: 400,
        height: 200,
        directions: { x: 'x', y: 'y' },
        scales: { x: linearScale({ domain: [0, 1] }), y: linearScale({ domain: [0, 10] }) },
        axes: [axis('y', { position: 'left', tickValues: [5], labelValues })],
      })
    const inside = make([5])
    const outside = make([5, 123_456_789])
    await frame()
    expect(outside.regions.get().plot.x).toBe(inside.regions.get().plot.x)
  })

  test('zoom and pan move explicit ticks in and out of view', async () => {
    const { current, x } = defaultPlot({ tickValues: [1, 5, 9], labelValues: [1, 5, 9] })
    await frame()
    expect(axisTexts(current)).toEqual(['1', '5', '9'])
    x.domain.set([4, 6])
    await frame()
    expect(axisTexts(current)).toEqual(['5'])
    expect(gridLines(current)).toHaveLength(1)
    x.domain.set([6, 8])
    await frame()
    expect(axisTexts(current)).toEqual([])
    expect(axisLines(current)).toHaveLength(1)
  })

  test('compact axes follow zoom and pan', async () => {
    const { current, value } = lens({ axis: { labelValues: [0.5, 1, 1.5] } })
    await frame()
    value.domain.set([0.75, 1.75])
    await frame()
    expect(ticks(current)).toHaveLength(5)
    expect(labels(current).map((label) => label.textContent)).toEqual(['1.00', '1.50'])
    value.domain.set([2, 3])
    await frame()
    expect(labels(current)).toHaveLength(0)
  })
})

describe('compact axes in inset layout (#318 review)', () => {
  function expectInBand(current: Plot) {
    const { plot: region } = current.regions.get()
    const height = Number(current.element.getAttribute('height'))
    expect(labels(current).length).toBeGreaterThan(0)
    for (const label of labels(current)) {
      // The text baseline sits 1 px above the SVG's bottom edge, the glyphs below the plot.
      expect(attribute(label, 'y')).toBe(height - 1)
      expect(label.getBBox().y).toBeGreaterThanOrEqual(region.y + region.height)
    }
  }

  test('autoMargins reserves the 13 px band', async () => {
    const { current } = lens({ plot: { axisLayout: 'inset', autoMargins: true } })
    await frame()
    await frame()
    expect(current.regions.get().plot.height).toBe(56)
    expectInBand(current)
  })

  test('without autoMargins the band sits in the given margin', async () => {
    const { current } = lens({
      plot: { axisLayout: 'inset', autoMargins: false, margins: { ...zero, bottom: 13 } },
    })
    await frame()
    expect(current.regions.get().plot.height).toBe(56)
    expectInBand(current)
  })

  test('a compact axis must be the only axis on its side', () => {
    const second = axis('value', { position: 'bottom' })
    expect(() =>
      lens({
        plot: {
          axisLayout: 'inset',
          axes: [axis('value', { position: 'bottom', style: 'compact' }), second],
        },
      }),
    ).toThrow(/only axis on its side/)
    const { valueAxis } = lens({
      plot: { axisLayout: 'inset' },
    })
    expect(valueAxis.options.get().resolved.style).toBe('compact')
  })

  test('an axis update that would stack a compact axis is refused', () => {
    const other = axis('second', { position: 'top' })
    const value = axis('value', { position: 'bottom', style: 'compact' })
    const current = plot({
      width: 220,
      height: 69,
      axisLayout: 'inset',
      directions: { value: 'x', second: 'x', y: 'y' },
      scales: { value: linearScale(), second: linearScale(), y: linearScale() },
      axes: [value, other],
    })
    expect(() => other.update({ position: 'bottom' })).toThrow(/only axis on its side/)
    expect(() => current.update({ axisLayout: 'outside' })).not.toThrow()
    expect(() => other.update({ position: 'bottom' })).not.toThrow()
    expect(() => current.update({ axisLayout: 'inset' })).toThrow(/only axis on its side/)
  })
})

describe('stacked compact axes (#318 review)', () => {
  test('a compact axis outside a default axis draws in its own band', async () => {
    const x = linearScale({ domain: [0, 10] })
    const x2 = linearScale({ domain: [0, 100] })
    const current = plot({
      width: 300,
      height: 160,
      directions: { x: 'x', x2: 'x', y: 'y' },
      scales: { x, x2, y: linearScale({ domain: [0, 1] }) },
      axes: [
        axis('x', { position: 'bottom' }),
        axis('x2', { position: 'bottom', style: 'compact', labelValues: [0, 50, 100] }),
      ],
    })
    await frame()
    const [inner, outer] = current.regions.get().axes
    expect(outer.height).toBe(13)
    expect(outer.y).toBe(inner.y + inner.height)
    const baseline = current.element.querySelector('.fews-chart-compact-axis__baseline')!
    expect(attribute(baseline, 'y1')).toBe(outer.y + 0.5)
    const innerLabels = [
      ...current.element.querySelectorAll<SVGTextElement>('[data-scale="x"] text'),
    ].map((text) => text.getBBox())
    const innerBottom = Math.max(...innerLabels.map((box) => box.y + box.height))
    for (const box of boxes(current)) {
      expect(box.y).toBeGreaterThanOrEqual(innerBottom)
      expect(box.y + box.height).toBeLessThanOrEqual(160)
    }
  })
})

describe('compact label font (#318 review)', () => {
  function style(css: string) {
    const element = document.createElement('style')
    element.textContent = css
    document.head.append(element)
    styles.push(element)
  }

  /** Ten-digit labels 45 px apart: they fit in a proportional 8 px font, not in monospace. */
  function wideLabels() {
    const values = Array.from({ length: 11 }, (_, index) => index * 10)
    return plot({
      width: 450,
      height: 40,
      margins: zero,
      directions: { x: 'x', y: 'y' },
      scales: { x: linearScale({ domain: [0, 100] }), y: linearScale({ domain: [0, 1] }) },
      axes: [
        axis('x', {
          position: 'bottom',
          style: 'compact',
          tickValues: values,
          format: (value) => String(value).padStart(10, '0'),
        }),
      ],
    })
  }

  test('measures labels in a monospace font set by CSS', async () => {
    style('.fews-chart-compact-axis { font-family: monospace; }')
    const current = wideLabels()
    await frame()
    expect(getComputedStyle(labels(current)[0]).fontFamily).toBe('monospace')
    expectNoOverlap(current)
  })

  test('measures labels with letter-spacing on the host', async () => {
    const element = host()
    element.style.letterSpacing = '1.5px'
    const current = wideLabels()
    element.append(current.element)
    current.update({ width: 451 })
    await frame()
    expect(getComputedStyle(labels(current)[0]).letterSpacing).toBe('1.5px')
    expectNoOverlap(current)
  })

  test('caches widths: a redraw with the same labels does no text layout', async () => {
    const { current } = lens({ axis: { labelValues: edges } })
    await frame()
    const before = compactTextLayouts()
    current.update({ width: 230 })
    await frame()
    expect(compactTextLayouts()).toBe(before)
  })
})

describe('compact label formatting (#318 review)', () => {
  test('formats with the locale and fixed digits, with or without a display unit', async () => {
    const withUnit = lens({ axis: { locale: 'nl-NL' } }).current
    await frame()
    expect(labels(withUnit).map((label) => label.textContent)).toEqual(['0,00', '3,50'])
    const plain = lens({ axis: { locale: 'nl-NL' }, scale: { unit: undefined } }).current
    await frame()
    expect(labels(plain).map((label) => label.textContent)).toEqual(['0', '3,5'])
  })

  test('on a reversed scale the unit goes after the rightmost, smallest label', async () => {
    const { current } = lens({ axis: { unitPosition: 'after-last' }, scale: { reverse: true } })
    await frame()
    const shown = labels(current)
    expect(shown.map((label) => label.textContent)).toEqual(['3.50', '0.00 m'])
    expect(attribute(shown[1], 'x')).toBe(220)
    expect(shown[1].getAttribute('text-anchor')).toBe('end')
  })
})

describe('compact axis coverage (#318 review)', () => {
  test('a top compact axis sits between the title and the plot', async () => {
    const { current } = lens({ axis: { position: 'top' }, plot: { title: 'Lens', height: 100 } })
    await frame()
    const { plot: region, axes, title } = current.regions.get()
    expect(axes[0]).toEqual({ x: 0, y: region.y - 13, width: 220, height: 13 })
    expect(title.y + title.height).toBeLessThanOrEqual(axes[0].y)
    for (const label of labels(current)) {
      expect(attribute(label, 'y')).toBe(axes[0].y + 1)
      const box = label.getBBox()
      expect(box.y).toBeGreaterThanOrEqual(title.y + title.height - 1)
      expect(box.y + box.height).toBeLessThanOrEqual(region.y)
    }
  })

  test('works on a band scale', async () => {
    const category = bandScale({ domain: ['a', 'b', 'c'] })
    const current = plot({
      width: 220,
      height: 60,
      margins: zero,
      directions: { category: 'x', y: 'y' },
      scales: { category, y: linearScale({ domain: [0, 1] }) },
      axes: [axis('category', { position: 'bottom', style: 'compact', labelValues: ['b'] })],
    })
    await frame()
    const binding = current.scales.category
    expect(ticks(current).map((tick) => attribute(tick, 'x1'))).toEqual(
      ['a', 'b', 'c'].map((value) => binding.project(value) + binding.bandwidth / 2),
    )
    expect(labels(current).map((label) => label.textContent)).toEqual(['b'])
  })

  test('refuses values of the wrong kind at update() time', async () => {
    const { valueAxis } = lens()
    await frame()
    expect(() => valueAxis.update({ tickValues: ['a'] })).toThrow(/must be numbers/)
    expect(valueAxis.options.get().resolved.tickValues).toEqual(edges)
  })

  test('aligns with default-axis plots in an alignGroup', async () => {
    const alignment = alignGroup()
    const { current } = lens({ plot: { align: alignment, width: 300 } })
    const other = plot({
      align: alignment,
      width: 300,
      height: 200,
      directions: { x: 'x', y: 'y' },
      scales: { x: linearScale({ domain: [0, 1] }), y: linearScale({ domain: [0, 1000] }) },
      axes: [axis('x', { position: 'bottom' }), axis('y', { position: 'left' })],
    })
    for (let index = 0; index < 4; index += 1) await frame()
    const lensPlot = current.regions.get().plot
    const otherPlot = other.regions.get().plot
    expect(lensPlot.x).toBe(otherPlot.x)
    expect(lensPlot.width).toBe(otherPlot.width)
    expect(attribute(labels(current)[0], 'x')).toBe(lensPlot.x)
    expect(current.regions.get().axes[0].height).toBe(13)
  })

  test('labels the repeated hour at the DST change in Europe/Amsterdam', async () => {
    const hour = 3_600_000
    // 2026-10-25 01:00 UTC: 03:00 CEST becomes 02:00 CET, so 02:00 occurs twice.
    const start = Date.UTC(2026, 9, 24, 23)
    const hours = Array.from({ length: 4 }, (_, index) => start + index * hour)
    const current = plot({
      width: 600,
      height: 40,
      margins: zero,
      directions: { t: 'x', y: 'y' },
      scales: {
        t: timeScale({ domain: [hours[0], hours.at(-1)!], timeZone: 'Europe/Amsterdam' }),
        y: linearScale({ domain: [0, 1] }),
      },
      axes: [
        axis('t', {
          position: 'bottom',
          style: 'compact',
          tickValues: hours,
          labelValues: [hours[1], hours[2]],
          locale: 'en-GB',
        }),
      ],
    })
    await frame()
    expect(ticks(current)).toHaveLength(4)
    const texts = labels(current).map((label) => label.textContent ?? '')
    expect(texts).toHaveLength(2)
    expect(texts[0].startsWith('02:00')).toBe(true)
    expect(texts[1].startsWith('02:00')).toBe(true)
    expect(texts[0]).not.toBe(texts[1])
  })
})

describe('compact labels and web fonts (#318 second review)', () => {
  /** Shadows `document.fonts.status` until `restore()`. */
  function fontStatus(status: FontFaceSetLoadStatus) {
    Object.defineProperty(document.fonts, 'status', { configurable: true, get: () => status })
    return () => {
      delete (document.fonts as unknown as Record<string, unknown>).status
    }
  }

  test('widths measured while fonts load are not cached', async () => {
    const restore = fontStatus('loading')
    try {
      // Texts no earlier test measured, so nothing is cached for them yet.
      const { current } = lens({
        axis: { labelValues: edges, format: (value) => `loading ${String(value)}` },
      })
      await frame()
      const before = compactTextLayouts()
      current.update({ width: 230 })
      await frame()
      expect(compactTextLayouts()).toBeGreaterThan(before)
    } finally {
      restore()
    }
  })

  test('loadingdone clears the width cache and redraws compact axes', async () => {
    const { current } = lens({ axis: { labelValues: edges } })
    await frame()
    const before = compactTextLayouts()
    const label = labels(current)[0]
    document.fonts.dispatchEvent(new Event('loadingdone'))
    await frame()
    expect(compactTextLayouts()).toBeGreaterThan(before)
    // Redrawn: the label elements were replaced.
    expect(labels(current)[0]).not.toBe(label)
  })

  test('one shared listener, removed with the last compact plot', async () => {
    const add = vi.spyOn(document.fonts, 'addEventListener')
    const remove = vi.spyOn(document.fonts, 'removeEventListener')
    const first = lens().current
    const second = lens()
    await frame()
    expect(compactFontWatchers()).toBe(2)
    expect(add.mock.calls.filter(([type]) => type === 'loadingdone')).toHaveLength(1)
    // An axis that stops being compact stops watching.
    second.valueAxis.update({ style: 'default', tickValues: undefined, labelValues: undefined })
    await frame()
    expect(compactFontWatchers()).toBe(1)
    first.destroy()
    expect(compactFontWatchers()).toBe(0)
    expect(remove.mock.calls.filter(([type]) => type === 'loadingdone')).toHaveLength(1)
    add.mockRestore()
    remove.mockRestore()
  })
})

describe('compact label anchors (#318 second review)', () => {
  test('ends away from the plot edges are centred on their ticks', async () => {
    const current = plot({
      width: 400,
      height: 40,
      margins: zero,
      directions: { x: 'x', y: 'y' },
      scales: { x: linearScale({ domain: [0, 4] }), y: linearScale({ domain: [0, 1] }) },
      axes: [axis('x', { position: 'bottom', style: 'compact', labelValues: [1, 2, 3] })],
    })
    await frame()
    const shown = labels(current)
    expect(shown.map((label) => label.getAttribute('text-anchor'))).toEqual([
      'middle',
      'middle',
      'middle',
    ])
    expect(shown.map((label) => attribute(label, 'x'))).toEqual([100, 200, 300])
  })

  test('ends at the domain ends are still edge-aligned', async () => {
    const { current } = lens()
    await frame()
    expect(labels(current).map((label) => label.getAttribute('text-anchor'))).toEqual([
      'start',
      'end',
    ])
  })

  test('collisions use the anchored boxes', () => {
    const measure = (text: string) => text.length * 5
    const region = { x: 0, y: 0, width: 100, height: 10 }
    const at = (xs: number[]) => xs.map((x) => ({ value: x, text: `${x}`.padStart(2, '0'), x }))
    // "20" centred at 20 spans 15–25; "10" centred at 10 spans 5–15: 2 px gap needed, dropped.
    const placed = placeCompactLabels(at([10, 20, 30, 50, 90]), '', measure, region)
    expect(placed.map((label) => [label.x, label.anchor])).toEqual([
      [10, 'middle'],
      [30, 'middle'],
      [50, 'middle'],
      [90, 'middle'],
    ])
    // A label crossing the left edge is start-anchored, so its neighbour at 12 overlaps it.
    const edge = placeCompactLabels(at([2, 12, 50]), '', measure, region)
    expect(edge.map((label) => [label.x, label.anchor])).toEqual([
      [2, 'start'],
      [50, 'middle'],
    ])
  })
})

describe('compact labels near zero (#318 second review)', () => {
  test('-0 and float drift read 0 without a display unit', async () => {
    const negativeZero = lens({
      scale: { unit: undefined },
      axis: { tickValues: [-0, 3.5], labelValues: [-0, 3.5] },
    }).current
    const drift = lens({
      scale: { unit: undefined },
      axis: { tickValues: [-1e-12, 3.5], labelValues: [-1e-12, 3.5] },
    }).current
    await frame()
    expect(labels(negativeZero).map((label) => label.textContent)).toEqual(['0', '3.5'])
    expect(labels(drift).map((label) => label.textContent)).toEqual(['0', '3.5'])
  })
})
