import { afterEach, describe, expect, test, vi } from 'vite-plus/test'
import {
  angularScale,
  axis,
  createPlot,
  createPolarPlot,
  crosshair,
  crossSectionSelect,
  currentTime,
  line,
  linearScale,
  radialScale,
  sharedClock,
  timeMarkers,
  timeScale,
  type Plot,
  type TimeMarker,
} from '../../src/index.js'
import { moveAside } from '../../src/plot/plugins/label-boxes.js'

const start = Date.UTC(2026, 0, 1)
const hour = 3_600_000
const domain: [number, number] = [start, start + 96 * hour]
const margins = { top: 40, right: 10, bottom: 10, left: 10 }

const plots: Plot[] = []
const hosts: HTMLElement[] = []

async function frame() {
  for (let i = 0; i < 4; i += 1) await new Promise(requestAnimationFrame)
}

function host() {
  const element = document.createElement('div')
  document.body.append(element)
  hosts.push(element)
  return element
}

const at = (id: string, hours: number, label = 'T0'): TimeMarker => ({
  id,
  time: start + hours * hour,
  label,
})
const now = (hours: number, options = {}) =>
  currentTime({
    clock: sharedClock({ initial: start + hours * hour }),
    text: 'Now',
    label: 'none',
    ...options,
  })

async function setup(config: Parameters<typeof createPlot>[1], t = timeScale({ domain })) {
  const plot = createPlot(host(), {
    width: 780,
    height: 300,
    margins,
    scales: { t, q: linearScale({ domain: [0, 10] }) },
    axes: [axis('t', { position: 'bottom' }), axis('q', { position: 'left' })],
    ...config,
  })
  plots.push(plot)
  await vi.waitFor(() =>
    expect(plot.element.querySelector('[data-layer="time-markers"]')).not.toBeNull(),
  )
  await frame()
  return { plot, t }
}

const marker = (plot: Plot, id: string) => plot.element.querySelector(`[data-time-marker="${id}"]`)
const label = (plot: Plot, id: string) =>
  plot.element.querySelector(`[data-time-marker-label="${id}"]`)
const rect = (element: Element | null) => element!.getBoundingClientRect()
const nowBadge = (plot: Plot) => rect(plot.element.querySelector('[data-current-time-label]'))
const overlap = (a: DOMRect, b: DOMRect) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
const lineX = (plot: Plot, id: string) =>
  Number(marker(plot, id)!.querySelector('line')!.getAttribute('x1'))
const plotTop = (plot: Plot) => rect(plot.element).top + plot.regions.get().plot.y

afterEach(() => {
  for (const plot of plots.splice(0)) plot.destroy()
  for (const element of hosts.splice(0)) element.remove()
})

describe('timeMarkers', () => {
  test('draws a triangle and label above the plot and a dotted line over its height', async () => {
    const { plot } = await setup({ plugins: [timeMarkers({ markers: [at('a', 24)] })] })
    const region = plot.regions.get().plot
    const x = plot.scales.t.project(start + 24 * hour)
    const guide = marker(plot, 'a')!.querySelector('line')!
    expect(lineX(plot, 'a')).toBeCloseTo(x)
    expect(Number(guide.getAttribute('y1'))).toBeCloseTo(region.y)
    expect(Number(guide.getAttribute('y2'))).toBeCloseTo(region.y + region.height)
    expect(guide.getAttribute('stroke-dasharray')).toBeTruthy()

    const triangle = rect(marker(plot, 'a')!.querySelector('polygon'))
    const text = rect(label(plot, 'a'))
    expect(triangle.bottom).toBeCloseTo(plotTop(plot), 0)
    expect(text.bottom).toBeLessThanOrEqual(triangle.top + 2)
    expect((text.left + text.right) / 2 - rect(plot.element).left).toBeCloseTo(x, 0)
    expect(label(plot, 'a')!.textContent).toBe('T0')
    expect(
      plot.element.querySelector('[data-layer="time-markers"]')!.getAttribute('aria-hidden'),
    ).toBe('true')
  })

  test('uses the foreground color unless the marker color is set', async () => {
    const { plot } = await setup({ plugins: [timeMarkers({ markers: [at('a', 24)] })] })
    const triangle = marker(plot, 'a')!.querySelector('polygon')!
    expect(triangle.getAttribute('fill')).toContain(plot.theme.get().foreground)
    plot.element.style.setProperty('--fews-chart-time-marker-color', 'rgb(1, 2, 3)')
    expect(getComputedStyle(triangle).fill).toBe('rgb(1, 2, 3)')
    expect(getComputedStyle(label(plot, 'a')!).fill).toBe('rgb(1, 2, 3)')
  })

  test('updates in place, and follows a shared scale while hiding what is out of view', async () => {
    const markers = timeMarkers({ markers: [at('a', 24)] })
    const { plot, t } = await setup({ plugins: [markers] })
    const other = await setup({ plugins: [timeMarkers({ markers: [at('b', 30)] })] }, t)
    const layer = plot.element.querySelector('[data-layer="time-markers"]')

    markers.update({ markers: [at('a', 30), at('c', 60)] })
    await frame()
    expect(plot.element.querySelector('[data-layer="time-markers"]')).toBe(layer)
    expect(lineX(plot, 'a')).toBeCloseTo(plot.scales.t.project(start + 30 * hour))
    expect(marker(plot, 'c')).not.toBeNull()

    t.domain.set([start + 26 * hour, start + 40 * hour])
    await frame()
    expect(lineX(plot, 'a')).toBeCloseTo(plot.scales.t.project(start + 30 * hour))
    expect(lineX(other.plot, 'b')).toBeCloseTo(lineX(plot, 'a'))
    expect(marker(plot, 'c')).toBeNull()

    markers.update({ markers: [] })
    await frame()
    expect(plot.element.querySelector('[data-time-marker]')).toBeNull()
  })

  test.each([
    [46, 48],
    [50, 48],
    [48, 48],
  ])('keeps the label of a marker at %i h clear of now at %i h', async (time, current) => {
    // The order of the plugins does not matter.
    for (const nowFirst of [true, false]) {
      const plugins = [now(current), timeMarkers({ markers: [at('a', time)] })]
      const { plot } = await setup({ plugins: nowFirst ? plugins : plugins.reverse() })
      const badge = nowBadge(plot)
      expect(label(plot, 'a')).not.toBeNull()
      expect(overlap(rect(label(plot, 'a')), badge)).toBe(false)
      expect(overlap(rect(marker(plot, 'a')!.querySelector('polygon')), badge)).toBe(false)
      const left = rect(label(plot, 'a')).left < badge.left
      if (time !== current) expect(left).toBe(time < current)
      // Now stays centered on its own line.
      expect((badge.left + badge.right) / 2 - rect(plot.element).left).toBeCloseTo(
        plot.scales.t.project(start + current * hour),
        0,
      )
    }
  })

  test('gives earlier markers priority, leaving out labels but not lines', async () => {
    const markers = Array.from({ length: 6 }, (_, k) => at(`m${k}`, 40 + k * 0.5, `T0 [${k}]`))
    const { plot } = await setup({ plugins: [timeMarkers({ markers })] })
    expect(plot.element.querySelectorAll('[data-time-marker] line')).toHaveLength(6)
    expect(plot.element.querySelectorAll('[data-time-marker] polygon')).toHaveLength(6)
    const first = rect(label(plot, 'm0'))
    expect((first.left + first.right) / 2 - rect(plot.element).left).toBeCloseTo(
      lineX(plot, 'm0'),
      0,
    )
    const labels = [...plot.element.querySelectorAll('[data-time-marker-label]')].map(rect)
    expect(labels.length).toBeGreaterThan(1)
    expect(labels.length).toBeLessThan(6)
    for (const [index, box] of labels.entries()) {
      for (const other of labels.slice(index + 1)) expect(overlap(box, other)).toBe(false)
    }
  })

  test('keeps the label of the first marker whatever the later one, and keeps it stable', async () => {
    const clock = sharedClock({ initial: start + 60 * hour })
    const markers = timeMarkers({ markers: [at('a', 58), at('b', 55, 'T0 [2]')] })
    const { plot, t } = await setup({
      margins: {},
      plugins: [currentTime({ clock, text: 'Now', label: 'none' }), markers],
    })
    const place = () => {
      const box = label(plot, 'a')
      return box && Math.round((rect(box).left - rect(plot.element).left - lineX(plot, 'a')) * 10)
    }
    expect(place()).not.toBeNull()

    // Wherever the later marker is, the first label is shown and clear.
    for (let hours = 50; hours <= 64; hours += 0.5) {
      markers.update({ markers: [at('a', 58), at('b', hours, 'T0 [2]')] })
      await frame()
      expect(place(), String(hours)).not.toBeNull()
      const boxes = [
        nowBadge(plot),
        ...['a', 'b'].flatMap((id) => [
          rect(marker(plot, id)!.querySelector('polygon')),
          ...(label(plot, id) ? [rect(label(plot, id))] : []),
        ]),
      ]
      const [, triangleA, labelA] = boxes
      for (const other of boxes) {
        if (other !== labelA && other !== triangleA) expect(overlap(labelA, other)).toBe(false)
      }
    }

    // Panning moves the label along with its marker.
    markers.update({ markers: [at('a', 58), at('b', 55, 'T0 [2]')] })
    await frame()
    const before = place()
    for (let shift = 0; shift <= 20; shift += 2.5) {
      t.domain.set([domain[0] + shift * hour, domain[1] + shift * hour])
      await frame()
      expect(place(), String(shift)).toBe(before)
    }

    // While time passes, the label changes sides at most twice: when now arrives and leaves.
    t.domain.set(domain)
    let changes = 0
    let previous: boolean | undefined
    for (let hours = 50; hours <= 66; hours += 0.5) {
      clock.set(start + hours * hour)
      await frame()
      const offset = place()
      expect(offset, String(hours)).not.toBeNull()
      const side = offset! > 0
      if (previous !== undefined && side !== previous) changes += 1
      previous = side
    }
    expect(changes).toBeLessThanOrEqual(2)
  })

  test('keeps its color in an SVG without the styles of the page', async () => {
    const element = host()
    element.style.setProperty('--marker', 'rgb(1, 2, 3)')
    element.style.setProperty('--fews-chart-time-marker-color', 'var(--marker)')
    const plot = createPlot(element, {
      width: 400,
      height: 200,
      scales: { t: timeScale({ domain }), q: linearScale() },
      directions: { t: 'x', q: 'y' },
      plugins: [timeMarkers({ markers: [at('a', 24)] })],
    })
    plots.push(plot)
    await vi.waitFor(() => expect(label(plot, 'a')).not.toBeNull())
    const exported = document.createElement('div')
    hosts.push(exported)
    document.body.append(exported)
    exported.append(plot.element.cloneNode(true))
    for (const selector of ['polygon', '[data-time-marker-label]']) {
      const node = exported.querySelector(`[data-layer^="time-marker"] ${selector}`)!
      expect(getComputedStyle(node).fill).toBe('rgb(1, 2, 3)')
    }
  })

  test('puts the label inside the plot without a margin above it', async () => {
    const markers = timeMarkers({ markers: [at('a', 46), at('b', 20)] })
    const { plot } = await setup({
      margins: { top: 0, right: 0, bottom: 0, left: 0 },
      plugins: [now(48), markers],
    })
    for (const id of ['a', 'b']) {
      const text = rect(label(plot, id))
      expect(text.top).toBeGreaterThanOrEqual(plotTop(plot) - 2)
      expect(label(plot, id)!.getAttribute('paint-order')).toBe('stroke')
      expect(overlap(text, nowBadge(plot))).toBe(false)
      expect(overlap(rect(marker(plot, id)!.querySelector('polygon')), nowBadge(plot))).toBe(false)
    }
    // Every distance to now leaves room for the label on the far side.
    for (let hours = 44; hours <= 52; hours += 0.5) {
      markers.update({ markers: [at('a', hours)] })
      await frame()
      expect(label(plot, 'a'), String(hours)).not.toBeNull()
      expect(overlap(rect(label(plot, 'a')), nowBadge(plot)), String(hours)).toBe(false)
    }
  })

  test('moves the label inside the plot when it would cover the title', async () => {
    const { plot } = await setup({
      title: 'A long title over the middle of the plot',
      margins: { top: 0, right: 10, bottom: 10, left: 10 },
      plugins: [timeMarkers({ markers: [at('a', 48)] })],
    })
    const title = [...plot.element.children].find((node) => node.tagName === 'text')!
    expect(overlap(rect(label(plot, 'a')), rect(title))).toBe(false)
    expect(rect(label(plot, 'a')).top).toBeGreaterThanOrEqual(plotTop(plot) - 2)
  })

  test('keeps value labels of a cross-section clear of marker labels', async () => {
    const { plot } = await setup({
      margins: { top: 0, right: 0, bottom: 0, left: 0 },
      marks: [line({ x: 't', y: 'q', xValues: domain, yValues: [9.8, 9.8] })],
      plugins: [
        crossSectionSelect(start + 48 * hour, undefined, { x: 't', interpolate: true }),
        now(47),
        timeMarkers({ markers: [at('a', 48), at('b', 51)] }),
      ],
    })
    const value = rect(plot.element.querySelector('[data-cross-section-entry]'))
    const others = [...plot.element.querySelectorAll('[data-time-marker-label]')].map(rect)
    expect(others.length).toBeGreaterThan(0)
    for (const box of [...others, nowBadge(plot)]) expect(overlap(value, box)).toBe(false)
  })

  test('paints lines, now, labels, value labels and the crosshair in that order', async () => {
    const clock = sharedClock({ initial: start + 54 * hour })
    const create = {
      crosshair: () => crosshair(),
      now: () => currentTime({ clock, text: 'Now', label: 'none' }),
      section: () => crossSectionSelect(start, undefined, { x: 't' }),
      markers: () => timeMarkers({ markers: [at('a', 50, 'T0 [1]'), at('b', 47, 'T0 [2]')] }),
    }
    const orders: (keyof typeof create)[][] = [
      ['now', 'markers'],
      ['markers', 'now'],
      ['now', 'markers', 'section', 'crosshair'],
      ['crosshair', 'section', 'markers', 'now'],
      ['section', 'now', 'markers', 'crosshair'],
      ['crosshair', 'markers', 'section', 'now'],
    ]
    const painted = [
      'time-markers',
      'current-time',
      'time-marker-labels',
      'cross-section-select',
      'crosshair',
    ]
    const layers = (plot: Plot) =>
      [...plot.element.children]
        .map((node) => node.getAttribute('data-layer') ?? '')
        .filter((name) => painted.includes(name))
    const { plot } = await setup({ plugins: [timeMarkers()] })
    for (const order of orders) {
      plot.update({ plugins: order.map((name) => create[name]()) })
      await frame()
      const expected = order.length === 2 ? painted.slice(0, 3) : painted
      expect(layers(plot), order.join()).toEqual(expected)
      for (const name of ['time-markers', 'time-marker-labels']) {
        const layer = plot.element.querySelector(`[data-layer="${name}"]`)!
        expect(layer.getAttribute('pointer-events')).toBe('none')
        expect(layer.getAttribute('aria-hidden')).toBe('true')
      }
      expect(label(plot, 'a')!.closest('[data-layer]')!.getAttribute('data-layer')).toBe(
        'time-marker-labels',
      )
    }
    // Also when now is added to a plot that has markers already.
    const markers = create.markers()
    plot.update({ plugins: [markers] })
    plot.update({ plugins: [markers, create.now()] })
    await frame()
    expect(layers(plot)).toEqual(painted.slice(0, 3))
    plot.update({ plugins: [] })
    await frame()
    expect(layers(plot)).toEqual([])
  })

  test('interrupts the line of now with the halo of a label inside the plot', async () => {
    const { plot } = await setup({
      margins: { top: 0, right: 0, bottom: 0, left: 0 },
      plugins: [
        // A third run beyond the line of now takes the room there.
        timeMarkers({
          markers: [at('a', 50, 'T0 [1]'), at('b', 47, 'T0 [2]'), at('c', 57, 'T0 [3]')],
        }),
        now(53.4),
      ],
    })
    const text = label(plot, 'a')!
    const guide = plot.element.querySelector('[data-current-time-line]')!
    const x = Number(guide.getAttribute('x1')) + rect(plot.element).left
    expect(rect(text).left).toBeLessThan(x)
    expect(rect(text).right).toBeGreaterThan(x)
    expect(text.getAttribute('paint-order')).toBe('stroke')
    expect(guide.compareDocumentPosition(text) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  test('rejects invalid options and plots', async () => {
    const create = (markers: unknown) => () => timeMarkers({ markers: markers as TimeMarker[] })
    expect(create('a')).toThrow('must be an array')
    expect(create([null])).toThrow('marker objects')
    expect(create([{ ...at('a', 1), id: '' }])).toThrow('id must be')
    expect(create([at('a', 1), at('a', 2)])).toThrow('more than once')
    expect(create([{ ...at('a', 1), time: NaN }])).toThrow('time must be')
    expect(create([{ ...at('a', 1), label: 1 }])).toThrow('label must be')
    expect(create([{ ...at('a', 1), color: 'red' }])).toThrow()
    expect(() =>
      createPolarPlot(host(), {
        scales: { a: angularScale(), r: radialScale() },
        plugins: [timeMarkers()],
      }),
    ).toThrow('Cartesian')
    const markers = timeMarkers()
    const { plot } = await setup({ plugins: [markers] })
    expect(() => markers.update({ x: 'q' })).toThrow('timeMarkers.x must name a time scale')
    expect(() => plot.update({ plugins: [markers, timeMarkers()] })).toThrow('at most one')
  })
})

test('moveAside takes the nearest free place within reach', () => {
  const box = { x: 50, y: 0, width: 20, height: 10 }
  const blocker = { x: 60, y: 0, width: 40, height: 10 }
  expect(moveAside(box, [], 200, 0)).toEqual(box)
  expect(moveAside(box, [blocker], 200, 30)?.x).toBe(36)
  expect(moveAside(box, [blocker], 200, 10)).toBeUndefined()
  expect(moveAside(box, [blocker, { ...blocker, x: 0 }], 200, 60)?.x).toBe(104)
  expect(moveAside(box, [{ ...blocker, y: 40 }], 200, 0)).toEqual(box)
})

describe('timeMarkers next to the line of now', () => {
  // Web OC: two runs six hours apart in a period of four days, with inset classic axes.
  const webOc = (width: number, hoursAfter: number) =>
    setup({
      width,
      height: 420,
      axisLayout: 'inset',
      margins: { top: 27, right: 50, bottom: 40, left: 50 },
      axes: [
        axis('t', { position: 'bottom', style: 'classic' }),
        axis('q', { position: 'left', style: 'classic', label: 'Water level', unit: 'm' }),
      ],
      plugins: [
        now(48 + hoursAfter),
        timeMarkers({ markers: [at('a', 48, 'T0 [1]'), at('b', 42, 'T0 [2]')] }),
      ],
    })

  test.each([
    [780, 3],
    [600, 4],
    [600, 5],
    [460, 6],
    [460, 7],
    [460, 8],
  ])('at %i px, %i hours after T0, no label is struck through', async (width, hours) => {
    const element = document.documentElement
    element.style.setProperty('--fews-chart-font-size', '14.4px')
    try {
      const { plot } = await webOc(width, hours)
      const guide = rect(plot.element.querySelector('[data-current-time-line]'))
      const labels = ['a', 'b'].map((id) => rect(label(plot, id)))
      for (const box of labels) {
        expect(box.left > guide.left || box.right < guide.left).toBe(true)
        expect(overlap(box, nowBadge(plot))).toBe(false)
      }
      expect(overlap(labels[0], labels[1])).toBe(false)
    } finally {
      element.style.removeProperty('--fews-chart-font-size')
    }
  })
})
