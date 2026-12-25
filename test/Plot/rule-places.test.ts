import { afterEach, describe, expect, test } from 'vite-plus/test'
import {
  axis,
  createPlot,
  legendSymbolPrimitives,
  linearScale,
  rule,
  timeMarkers,
  timeScale,
  type Plot,
  type PlotConfig,
} from '../../src/index.js'
import { placeText, type TextRequest } from '../../src/plot/marks/rule/rule-places.js'

const obstacle = (x: number, width = 40, y = 30) => ({ x, y, width, height: 14 })

/** A text of 80 by 18 on a horizontal line at 40, in a plot of 500 by 95. */
const request = (options: Partial<TextRequest> = {}): TextRequest => ({
  size: { width: 80, height: 18 },
  horizontal: true,
  position: 40,
  anchor: 'end',
  flip: true,
  plot: { x: 0, y: 20, width: 500, height: 95 },
  bounds: { width: 500, height: 135 },
  obstacles: [],
  lines: [],
  outside: () => [],
  previous: undefined,
  ...options,
})
const both = [obstacle(10), obstacle(450)]

describe('placeText', () => {
  test('takes its own edge, then the other one, then the nearest place to its own', () => {
    expect(placeText(request())).toMatchObject({ kind: 'own', start: 416 })
    expect(placeText(request({ obstacles: [obstacle(450)] }))).toMatchObject({
      kind: 'other',
      start: 4,
    })
    expect(placeText(request({ obstacles: both }))).toMatchObject({ kind: 'inward', start: 366 })
    expect(placeText(request({ obstacles: both, anchor: 'start' }))).toMatchObject({
      kind: 'inward',
      start: 54,
    })
    // Past a second one that is in the way there.
    const place = placeText(request({ obstacles: [...both, obstacle(380)] }))
    expect(place).toMatchObject({ kind: 'inward', start: 296 })
    expect(place!.box.y).toBe(31)
  })

  test('stays in its own half without `flip`', () => {
    const one = request({ flip: false, obstacles: [obstacle(450)] })
    expect(placeText(one)).toMatchObject({ kind: 'inward', start: 366 })
    expect(placeText({ ...one, obstacles: [obstacle(250, 240)] })).toBeUndefined()
    expect(placeText({ ...one, anchor: 'start', obstacles: [obstacle(0, 240)] })).toBeUndefined()
  })

  test('is left out when the line has no room', () => {
    expect(placeText(request({ obstacles: [obstacle(0, 500)] }))).toBeUndefined()
    expect(placeText(request({ size: { width: 495, height: 18 } }))).toBeUndefined()
  })

  test('works the same on a vertical line', () => {
    const vertical = request({
      horizontal: false,
      position: 250,
      plot: { x: 0, y: 0, width: 500, height: 300 },
      bounds: { width: 500, height: 300 },
      obstacles: [
        { x: 240, y: 0, width: 20, height: 14 },
        { x: 240, y: 280, width: 20, height: 14 },
      ],
    })
    expect(placeText(vertical)?.box).toEqual({ x: 210, y: 258, width: 80, height: 18 })
    expect(placeText({ ...vertical, anchor: 'start' })?.box.y).toBe(18)
  })

  test('does not go to and fro while an obstacle moves a little', () => {
    const at = (x: number, previous?: TextRequest['previous']) =>
      placeText(request({ obstacles: [obstacle(10), obstacle(x)], previous }))
    let place = at(450)
    // Inward, it stays while the obstacle moves away, and moves on when that comes closer.
    place = at(452, place)
    expect(place).toMatchObject({ kind: 'inward', start: 366 })
    place = at(440, place)
    expect(place).toMatchObject({ kind: 'inward', start: 356 })

    // The own edge starts at 416: it is taken again when there is ample room.
    const between = 416 - 1 - 40
    const kinds: string[] = []
    let last = at(between + 1)
    for (let step = 0; step < 20; step += 1) {
      last = at(between - (step % 2 ? 3 : -1), last)
      kinds.push(last!.kind)
    }
    expect(new Set(kinds)).toEqual(new Set(['inward']))
    expect(at(between - 9, last)).toMatchObject({ kind: 'own' })
    // Less room is enough when there is no other place.
    const full = [obstacle(0, between - 2 + 40)]
    expect(placeText(request({ obstacles: full, previous: last }))).toMatchObject({ kind: 'own' })
  })

  test('changes its kind of place once while an obstacle passes', () => {
    for (const direction of [1, -1]) {
      let previous: TextRequest['previous']
      const kinds: string[] = []
      for (let step = 0; step <= 500; step += 1) {
        const x = direction > 0 ? step : 500 - step
        previous = placeText(request({ obstacles: [obstacle(x)], previous }))
        if (kinds.at(-1) !== previous!.kind) kinds.push(previous!.kind)
      }
      expect(kinds).toEqual(['own', 'other', 'own'].slice(0, direction > 0 ? 2 : 3))
    }
  })

  test('comes back nearer to its own edge when there is ample room', () => {
    const at = (blocks: number[], previous?: TextRequest['previous']) =>
      placeText(request({ obstacles: [obstacle(10), ...blocks.map((x) => obstacle(x))], previous }))
    const far = at([450, 380])
    expect(far).toMatchObject({ kind: 'inward', start: 296 })
    expect(at([450], far)).toEqual(at([450]))
    // Less than 8 pixels nearer is not worth a move.
    const near = at([443])
    expect(near).toMatchObject({ start: 359 })
    expect(at([450], near)).toMatchObject({ start: 359 })
    expect(at([451], near)).toMatchObject({ start: 367 })
  })

  describe('at the edge of the plot', () => {
    const top = request({ position: 21 })
    const line = (position: number) => ({ position, width: 2 })

    test('moves inside when no other line is there', () => {
      expect(placeText(top)?.box.y).toBe(20)
      expect(placeText({ ...top, lines: [line(60)] })?.box.y).toBe(20)
    })

    test('stays on its own line instead of covering another one', () => {
      const lines = [line(34)]
      expect(placeText({ ...top, lines })?.box.y).toBe(12)
      const caption = { x: 380, y: 8, width: 110, height: 10 }
      const place = placeText({ ...top, lines, outside: () => [caption] })
      expect(place).toMatchObject({ kind: 'other', box: { y: 12 } })
    })

    test('stays in the drawing and beside the tick labels of an axis', () => {
      const plot = { x: 0, y: 8, width: 500, height: 95 }
      const lines = [line(19)]
      expect(placeText({ ...top, plot, position: 8, lines })?.box.y).toBe(0)
      const outside = () => undefined
      expect(placeText({ ...top, position: 20, lines: [line(31)], outside })?.box.y).toBe(15)
      const bottom = request({ position: 115, lines: [line(104)], outside })
      expect(placeText(bottom)?.box.y).toBe(102)
    })

    test('is left out when another line is about as near', () => {
      const outside = () => undefined
      expect(placeText({ ...top, position: 20, lines: [line(29)], outside })).toBeUndefined()
      const plot = { x: 0, y: 2, width: 500, height: 95 }
      expect(placeText({ ...top, plot, position: 2, lines: [line(12)] })).toBeUndefined()
    })

    test('covers another line only when its own is clearly nearer', () => {
      const caption = { x: 0, y: 8, width: 500, height: 10 }
      const low = { ...top, outside: () => [caption] }
      expect(placeText({ ...low, position: 26, lines: [line(37)] })?.box.y).toBe(19)
      expect(placeText({ ...low, position: 24, lines: [line(33)] })).toBeUndefined()
    })

    test('stops halfway where a label outside the plot leaves room', () => {
      const caption = { x: 0, y: 0, width: 500, height: 13 }
      const half = { ...top, lines: [line(38)], outside: () => [caption] }
      expect(placeText(half)?.box.y).toBeGreaterThanOrEqual(14)
      expect(placeText(half)?.box.y).toBeLessThanOrEqual(15)
    })

    test('does not take a line at the same value for another one', () => {
      expect(placeText({ ...top, lines: [line(21)] })?.box.y).toBe(20)
    })
  })
})

const plots: Plot[] = []

async function frames(count = 3) {
  for (let index = 0; index < count; index += 1) await new Promise(requestAnimationFrame)
}

afterEach(() => {
  for (const plot of plots.splice(0)) {
    const host = plot.element.parentElement
    plot.destroy()
    host?.remove()
  }
})

const level = (value: number, options: Partial<Parameters<typeof rule>[0]> = {}) =>
  rule({
    id: String(value),
    scale: 'y',
    value,
    stroke: '#ff0000',
    text: `Level ${value}`,
    textFlip: true,
    ...options,
  })

const markersAt = (...times: number[]) =>
  timeMarkers({ markers: times.map((time) => ({ id: `m${time}`, time, label: 'T0' })) })

/** A plot of 500 by 95 pixels, in which the labels of markers are at the height of the top level. */
async function lowPlot(marks: PlotConfig['marks'], config: PlotConfig = {}) {
  const host = document.createElement('div')
  document.body.append(host)
  const plot = createPlot(host, {
    width: 580,
    height: 125,
    autoMargins: false,
    axisLayout: 'inset',
    margins: { top: 10, right: 40, bottom: 20, left: 40 },
    scales: { x: timeScale({ domain: [0, 1000] }), y: linearScale({ domain: [-1, 3.5] }) },
    directions: { x: 'x', y: 'y' },
    axes: [axis('x', { position: 'bottom' }), axis('y', { position: 'left' })],
    marks,
    ...config,
  })
  plots.push(plot)
  await frames()
  return plot
}

function boxOf(plot: Plot, node: Element) {
  const origin = plot.element.getBoundingClientRect()
  const rect = node.getBoundingClientRect()
  return new DOMRect(rect.x - origin.x, rect.y - origin.y, rect.width, rect.height)
}

const labels = (plot: Plot) =>
  new Map(
    [...plot.element.querySelectorAll<SVGGElement>('[data-rule-label]:not([display="none"])')].map(
      (node) => [node.dataset.markId, boxOf(plot, node)],
    ),
  )

const middle = (box: DOMRect) => box.y + box.height / 2

function overlap(left: DOMRect, right: DOMRect) {
  return (
    left.left < right.right &&
    right.left < left.right &&
    left.top < right.bottom &&
    right.top < left.bottom
  )
}

describe('texts of rules in a low plot', () => {
  test('the highest level keeps its text between markers at both edges', async () => {
    const plot = await lowPlot([level(2), level(2.5), level(3)], {
      plugins: [markersAt(30, 960)],
    })
    const found = labels(plot)
    expect(new Set(found.keys())).toEqual(new Set(['2', '2.5', '3']))
    const boxes = [...found.values()]
    for (const [index, box] of boxes.entries()) {
      for (const other of boxes.slice(index + 1)) expect(overlap(box, other)).toBe(false)
    }
    const markers = [...plot.element.querySelectorAll('[data-time-marker-label]')]
    expect(markers).toHaveLength(2)
    for (const marker of markers) {
      for (const box of boxes) expect(overlap(box, boxOf(plot, marker))).toBe(false)
    }
    // Beside the marker at its own edge, on its own line.
    const top = found.get('3')!
    expect(middle(top)).toBeCloseTo(plot.scales.y.project(3), 0)
    expect(top.right).toBeLessThan(plot.scales.x.project(960))
    expect(top.right).toBeGreaterThan(plot.scales.x.project(960) - 60)
  })

  test('a less important level does not take the place of a more important one', async () => {
    const alone = await lowPlot([level(3)], { plugins: [markersAt(30, 960)] })
    const expected = labels(alone).get('3')!
    const plot = await lowPlot([level(2.6), level(2.8), level(3)], {
      plugins: [markersAt(30, 960)],
    })
    const place = () => labels(plot).get('3')!
    expect(place().x).toBeCloseTo(expected.x, 1)
    // Also not after a refresh, with the marks in another order.
    plot.update({ marks: [level(3), level(2.8), level(2.6)] })
    await frames()
    expect(place().x).toBeCloseTo(expected.x, 1)
  })

  test('a text stays in place on a refresh and moves smoothly while panning', async () => {
    const plot = await lowPlot([level(3)], { plugins: [markersAt(30, 960)] })
    const before = labels(plot).get('3')!.x
    plot.update({ marks: [level(3)] })
    await frames()
    expect(labels(plot).get('3')!.x).toBe(before)
    const marker = () =>
      boxOf(plot, [...plot.element.querySelectorAll('[data-time-marker-label]')].at(-1)!).x
    const steps: number[] = []
    let label = marker()
    let last = before
    for (let shift = 0; shift <= 20; shift += 1) {
      plot.scales.x.scale.domain.set([shift, 1000 + shift])
      await frames(2)
      const { x } = labels(plot).get('3')!
      // The label of the marker goes to the other side of its line once, which frees its place.
      const passes = Math.abs(marker() - label) > 10
      if (!passes) steps.push(Math.abs(x - last))
      label = marker()
      last = x
    }
    expect(steps.length).toBeGreaterThan(18)
    // It moves on when it touches the marker, and then keeps 4 pixels again.
    expect(Math.max(...steps)).toBeLessThan(4)
  })

  test('a level at the top does not seem to name the one below it', async () => {
    const marks = [level(3), level(3.45)]
    const plot = await lowPlot(marks)
    const found = labels(plot)
    expect(middle(found.get('3.45')!)).toBeCloseTo(plot.scales.y.project(3.45), 0)
    expect(middle(found.get('3')!)).toBeCloseTo(plot.scales.y.project(3), 0)
    // Alone it is inside the plot.
    plot.update({ marks: [level(3.45)] })
    await frames()
    expect(labels(plot).get('3.45')!.top).toBeCloseTo(plot.regions.get().plot.y, 0)
    // Without room above the plot it is left out, and the other one keeps its text.
    plot.update({ marks, margins: { top: 2 } })
    await frames()
    expect([...labels(plot).keys()]).toEqual(['3'])
  })

  test.each([
    ['top', false, [2, 2.5, 3], [0, 3], 125],
    ['top', false, [2, 2.5, 3], [0, 3], 150],
    ['bottom', false, [0, 0.4, 1], [0, 3], 150],
    ['bottom', true, [2, 2.6, 3], [0, 3], 150],
    ['top', true, [0, 0.4, 1], [0, 3], 150],
  ] as const)(
    'a level at the %s of an axis (reversed: %s) keeps its text with the usual margins',
    async (side, reverse, values, domain, height) => {
      const important = (value: number) => (value === 0 || value === 3 ? 9 : value)
      const plot = await lowPlot(
        values.map((value) => level(value, { textPriority: important(value) })),
        {
          width: 420,
          height,
          autoMargins: true,
          axisLayout: 'outside',
          margins: {},
          scales: {
            x: timeScale({ domain: [0, 1000] }),
            y: linearScale({ domain: [...domain], reverse }),
          },
        },
      )
      const y = (value: number) => plot.scales.y.project(value)
      const edge = values.find((value) => value === 0 || value === 3)!
      const { plot: region } = plot.regions.get()
      expect(y(edge)).toBeCloseTo(side === 'top' ? region.y : region.y + region.height, 0)
      const text = labels(plot).get(String(edge))!
      const distances = values.map((value) => Math.abs(y(value) - middle(text)))
      const own = Math.abs(y(edge) - middle(text))
      expect(Math.min(...distances)).toBe(own)
      expect(text.top).toBeGreaterThanOrEqual(-0.01)
      const ticks = [...plot.element.querySelectorAll('[data-scale="x"] text')]
      for (const tick of ticks) expect(overlap(text, boxOf(plot, tick))).toBe(false)
    },
  )
})

test.each(['light', 'dark'] as const)(
  'rules look equally heavy with and without an outline (%s)',
  async (theme) => {
    const colors = ['#ffff00', '#ffa500', '#00ff00', '#ff0000', '#000080']
    const plot = await lowPlot(
      colors.map((stroke, index) =>
        level(index / 2, { stroke, strokeWidth: 1.5, outline: true, label: stroke }),
      ),
      { theme },
    )
    let outlined = 0
    for (const [index] of colors.entries()) {
      const line = plot.element.querySelector(`[data-mark="rule"][data-mark-id="${index / 2}"]`)!
      const drawn = [line.previousElementSibling!, line].filter(
        (node) => node.getAttribute('stroke') !== 'none',
      )
      const widths = drawn.map((node) => Number(node.getAttribute('stroke-width')))
      expect(Math.max(...widths)).toBe(1.5)
      if (widths.length > 1) {
        outlined += 1
        expect(widths[1]).toBe(0.5)
      }
      const { symbol } = plot.legend.entries.get()[index]
      expect(
        legendSymbolPrimitives(symbol).map(({ attributes }) => attributes['stroke-width']),
      ).toEqual(widths)
    }
    expect(outlined).toBe(theme === 'light' ? 3 : 1)
  },
)
