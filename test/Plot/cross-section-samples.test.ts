import { afterEach, describe, expect, test, vi } from 'vite-plus/test'
import {
  createPlot,
  createSeries,
  crossSectionSelect,
  line,
  linearScale,
  logScale,
  series,
  subscribe,
  timeScale,
  type CrossSectionSelectHandle,
  type CrossSectionSelectOptions,
  type Plot,
  type PlotConfig,
} from '../../src/index.js'
import { timeSamples } from '../../src/plot/interaction/time-sampling.js'

const hour = 3_600_000
const start = Date.UTC(2030, 0, 1)
const at = (hours: number) => start + hours * hour
const plots: Plot[] = []

async function frames(count = 2) {
  for (let index = 0; index < count; index += 1) await new Promise(requestAnimationFrame)
}

afterEach(() => {
  for (const plot of plots.splice(0)) {
    const host = plot.element.parentElement
    plot.destroy()
    host?.remove()
  }
})

function hourly(id: string, from: number, values: readonly (number | null)[], label?: string) {
  return line({
    id,
    label,
    x: 't',
    y: 'q',
    xValues: values.map((_, index) => at(from + index)),
    yValues: values,
    digits: 1,
  })
}

const marks = () => [
  hourly('whole', 0, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 'Whole series'),
  hourly('short', 0, [1, 2, 3]),
  hourly('late', 6, [6, 7, 8]),
  hourly('gap', 0, [1, 1, 1, null, null, null, null, 1, 1, 1, 1]),
  hourly('empty', 0, [null, null]),
]

async function setup(
  hours: number | undefined,
  options: Partial<CrossSectionSelectOptions> = {},
  config: PlotConfig = {},
) {
  const host = document.createElement('div')
  document.body.append(host)
  const selection = crossSectionSelect(hours === undefined ? undefined : at(hours), undefined, {
    x: 't',
    missing: 'ended',
    ...options,
  })
  const plot = createPlot(host, {
    width: 600,
    height: 300,
    margins: { top: 0, right: 0, bottom: 0, left: 0 },
    directions: { t: 'x', q: 'y' },
    scales: {
      t: timeScale({ domain: [at(0), at(10)], timeZone: 'UTC' }),
      q: linearScale({ domain: [0, 10] }),
    },
    marks: marks(),
    plugins: [selection],
    ...config,
  })
  plots.push(plot)
  await frames()
  return { plot, selection }
}

const markers = (plot: Plot) =>
  [...plot.element.querySelectorAll<SVGElement>('[data-cross-section-point]')].map(
    (node) => node.dataset.crossSectionPoint,
  )
const states = (selection: CrossSectionSelectHandle) =>
  Object.fromEntries(selection.samples.get().map(({ id, state }) => [id, state]))

describe('series that have not started at the selection', () => {
  test.each(['ended', 'hide'] as const)(
    'are not marked before their first value (%s)',
    async (missing) => {
      const { plot, selection } = await setup(5.5, { missing })
      expect(markers(plot)).not.toContain('late')
      expect(states(selection).late).toBe('notStarted')
      selection.setValue(at(6))
      await frames()
      expect(markers(plot)).toContain('late')
      expect(states(selection).late).toBe('value')
    },
  )

  test('still count within an explicit tolerance, and by default show their first value', async () => {
    const { plot, selection } = await setup(5.5, { tolerance: hour })
    expect(states(selection).late).toBe('value')
    selection.update({ tolerance: undefined, missing: 'last' })
    await frames()
    expect(markers(plot)).toContain('late')
    expect(states(selection).late).toBe('notStarted')
  })
})

describe('the rule for a current value', () => {
  const NONE = null
  const shapes: Record<string, readonly [number[], (number | null)[]?]> = {
    equidistant: [[2, 3, 4, 5, 6, 7, 8]],
    changing: [[1, 1.25, 1.5, 1.75, 2, 2.25, 3.25, 4.25, 5.25, 6.25, 7.25]],
    irregular: [[1, 1.2, 2.5, 2.7, 4.6, 5, 7.9]],
    'missing rows': [[1, 1.5, 2, 2.5, 5, 5.5, 6, 6.5]],
    sparse: [
      [1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6, 6.5, 7],
      [NONE, 1, NONE, NONE, NONE, 2, NONE, NONE, 3, NONE, NONE, 4, NONE],
    ],
    'same time twice': [[2, 3, 3, 4, 5]],
    single: [[4]],
    unordered: [[5, 2, 3, 4, 7]],
  }

  test.each(Object.keys(shapes))(
    'is that of the tooltip, up to its reach in pixels: %s',
    async (id) => {
      const [hours, values = hours.map((_, index) => index / 2)] = shapes[id]
      const mark = line({ id, x: 't', y: 'q', xValues: hours.map(at), yValues: values })
      const { plot, selection } = await setup(0, { showLabels: false }, { marks: [mark] })
      const { scales } = plot
      const seen = new Set<string>()
      for (let x = 0; x <= 600; x += 1) {
        const [expected] = timeSamples(mark, { scales, point: { x, y: 0 } })!
        selection.setValue(Number(scales.t.invert(x)))
        const [sample] = selection.samples.get()
        seen.add(sample.state)
        if (sample.state !== expected.state) {
          // The pointer is near a value that the selection is just outside of.
          expect([x, expected.state]).toEqual([x, 'value'])
          expect(Math.abs(scales.t.project(expected.hit!.x as number) - x)).toBeLessThanOrEqual(4)
          continue
        }
        if (expected.state === 'value') {
          expect(sample).toMatchObject({ x: expected.hit!.x, y: expected.hit!.y, shown: true })
          expect(selection.currentData.get()[0].index).toBe(expected.hit!.index)
        } else if (expected.state === 'ended') expect(sample.x).toBe(expected.lastX)
        else if (expected.state === 'notStarted') expect(sample.x).toBe(expected.nextX)
      }
      expect([...seen]).toEqual(expect.arrayContaining(['notStarted', 'value', 'ended']))
    },
  )

  // A pixel is 75 seconds, half an hour and two hours.
  test.each([12.5, 300, 1200])('does not depend on the zoom: %d hours in view', async (hours) => {
    const minute = 60_000
    const nullRow = line({
      id: 'null row',
      x: 't',
      y: 'q',
      xValues: Array.from({ length: 41 }, (_, row) => at(5) + row * 1.5 * minute),
      yValues: Array.from({ length: 41 }, (_, row) => (row === 20 ? null : row / 10)),
    })
    const missing = at(5) + 30 * minute
    for (const interpolate of [false, true]) {
      for (const mode of ['ended', 'hide', 'last'] as const) {
        const { plot, selection } = await setup(
          0,
          { missing: mode, interpolate },
          {
            marks: [nullRow],
            scales: {
              t: timeScale({ domain: [at(0), at(hours)], timeZone: 'UTC' }),
              q: linearScale({ domain: [0, 10] }),
            },
          },
        )
        const sample = (time: number) => {
          selection.setValue(time)
          return selection.samples.get()[0]
        }
        expect(sample(missing).state).toBe('gap')
        if (mode !== 'last') {
          expect(selection.currentData.get()).toEqual([])
          expect(sample(missing).x).toBeUndefined()
          // Between two values the nearest one, at its own time.
          const between = sample(at(5) + 0.5 * minute)
          if (!interpolate) expect(between).toMatchObject({ state: 'value', x: at(5), y: 0 })
        }
        // Within a millisecond is rounding, as of a time that comes from a pixel.
        for (const [time, state] of [
          [at(5) - 1, 'notStarted'],
          [at(5) - 0.01, 'value'],
          [at(5), 'value'],
          [missing + 0.9 * minute, 'value'],
          [at(6), 'value'],
          [at(6) + 0.01, 'value'],
          [at(6) + 1, 'ended'],
          [at(6) + 15 * minute, 'ended'],
        ] as const) {
          expect([time - at(5), sample(time).state]).toEqual([time - at(5), state])
        }
        selection.setValue(at(6) + minute)
        await frames()
        expect(markers(plot)).toHaveLength(
          mode === 'hide' || (mode === 'last' && interpolate) ? 0 : 1,
        )
        const open = plot.element.querySelectorAll('[data-cross-section-ended]')
        expect(open).toHaveLength(mode === 'ended' ? 1 : 0)
        // Keeps the next plot in view, because others do not draw.
        plot.element.parentElement!.remove()
        plots.pop()!.destroy()
      }
    }
  })

  test('takes the nearest value within a tolerance', async () => {
    const { selection } = await setup(4.5, { tolerance: 2 * hour }, { marks: [marks()[3]] })
    expect(selection.samples.get()[0]).toMatchObject({ state: 'gap', x: undefined })
    selection.setValue(at(5.5))
    expect(selection.samples.get()[0]).toMatchObject({ state: 'value', x: at(7) })
    selection.setValue(at(3.5))
    expect(selection.samples.get()[0]).toMatchObject({ state: 'value', x: at(2) })
  })

  test.each(['ended', 'last'] as const)(
    'reads few points of long series, also after a long end without values (%s)',
    async (missing) => {
      const length = 10_000
      let reads = 0
      const counted = (values: number[]) =>
        new Proxy(values, {
          get(target, key) {
            reads += 1
            return Reflect.get(target, key) as unknown
          },
        })
      const long = Array.from({ length: 5 }, (_, k) =>
        line({
          id: `s${k}`,
          x: 't',
          y: 'q',
          xValues: counted(Array.from({ length }, (_x, index) => at(index / 1000))),
          yValues: counted(
            Array.from({ length }, (_y, index) => (k && index > 1000 ? NaN : k + 1)),
          ),
        }),
      )
      const { selection } = await setup(9.99, { missing }, { marks: long })
      expect(selection.samples.get().map(({ state }) => state)).toEqual([
        'value',
        ...Array.from({ length: 4 }, () => 'ended'),
      ])
      reads = 0
      selection.setValue(at(9.9))
      expect(selection.samples.get()).toHaveLength(5)
      expect(reads).toBeGreaterThan(0)
      expect(reads / long.length).toBeLessThan(200)
    },
  )
})

describe('formatting', () => {
  test('happens only for values that are drawn or read', async () => {
    const formatValue = vi.fn((value: number) => value.toFixed(1))
    const { plot, selection } = await setup(5, { formatValue })
    expect(new Set(formatValue.mock.calls.map(([value]) => value))).toEqual(new Set([5, 3]))
    formatValue.mockClear()
    plot.scales.t.scale.update({ domain: [at(6), at(9)] })
    selection.setValue(at(4))
    await frames()
    expect(selection.currentData.get()).toEqual([])
    expect(formatValue).not.toHaveBeenCalled()
    expect(selection.samples.get()[0]).toMatchObject({ y: 4, value: '4.0', shown: false })
    expect(formatValue).toHaveBeenCalled()
  })

  test('that fails out of view does not stop the plot, and is told to a reader', async () => {
    const report = vi.spyOn(console, 'error').mockImplementation(() => {})
    const formatValue = vi.fn((value: number) => {
      if (value > 8) throw new Error('Too high')
      return String(value)
    })
    const { plot, selection } = await setup(
      5,
      { formatValue },
      {
        marks: [marks()[0]],
        scales: {
          t: timeScale({ domain: [at(0), at(8)], timeZone: 'UTC' }),
          q: linearScale({ domain: [0, 10] }),
        },
      },
    )
    selection.setValue(at(9))
    await frames()
    const layer = plot.element.querySelector('[data-layer="cross-section-select"]')
    expect(layer?.getAttribute('display')).toBe('none')
    expect(report).not.toHaveBeenCalled()
    expect(() => selection.samples.get()).toThrow('Too high')
    selection.setValue(at(3))
    await frames()
    expect(markers(plot)).toEqual(['whole'])
    expect(selection.samples.get()[0]).toMatchObject({ value: '3' })
  })
})

describe('samples at the selection', () => {
  test('have the state of every series, with what the plot marks', async () => {
    const { plot, selection } = await setup(5)
    const [whole, short, late, gap, empty] = plot.options.get().resolved.marks
    expect(selection.samples.get()).toEqual([
      {
        id: 'whole',
        name: 'Whole series',
        mark: whole,
        state: 'value',
        x: at(5),
        y: 5,
        value: '5.0',
        shown: true,
      },
      {
        id: 'short',
        name: 'short',
        mark: short,
        state: 'ended',
        x: at(2),
        y: 3,
        value: '3.0',
        shown: true,
      },
      {
        id: 'late',
        name: 'late',
        mark: late,
        state: 'notStarted',
        x: at(6),
        y: undefined,
        value: undefined,
        shown: false,
      },
      {
        id: 'gap',
        name: 'gap',
        mark: gap,
        state: 'gap',
        x: undefined,
        y: undefined,
        value: undefined,
        shown: false,
      },
      {
        id: 'empty',
        name: 'empty',
        mark: empty,
        state: 'gap',
        x: undefined,
        y: undefined,
        value: undefined,
        shown: false,
      },
    ])
    const shown = selection.samples.get().filter((sample) => sample.shown)
    expect(new Set(markers(plot))).toEqual(new Set(shown.map(({ id }) => id)))

    selection.update({ missing: 'hide' })
    await frames()
    expect(selection.samples.get()[1]).toMatchObject({ state: 'ended', x: at(2), y: undefined })
    // By default the marker shows the last value, but the state says that it is not current.
    selection.update({ missing: 'last' })
    await frames()
    expect(selection.samples.get()[1]).toMatchObject({ state: 'ended', y: 3, shown: true })
  })

  test('say when a value is out of view, and are empty without a selection', async () => {
    const { plot, selection } = await setup(5)
    plot.scales.q.scale.update({ domain: [0, 4] })
    await frames()
    expect(selection.samples.get()[0]).toMatchObject({ state: 'value', y: 5, shown: false })
    expect(selection.currentData.get().map(({ id }) => id)).toEqual(['short'])
    plot.scales.t.scale.update({ domain: [at(7), at(9)] })
    await frames()
    expect(selection.currentData.get()).toEqual([])
    expect(selection.samples.get()).toHaveLength(5)
    expect(selection.samples.get().some(({ shown }) => shown)).toBe(false)
    selection.setValue(undefined)
    await frames()
    expect(selection.samples.get()).toEqual([])
  })

  test('can be read before there is a selection or a plot', async () => {
    const loose = crossSectionSelect(undefined, undefined, { x: 't' })
    expect(loose.samples.get()).toEqual([])
    const { selection } = await setup(undefined)
    expect(selection.samples.get()).toEqual([])
    const listener = vi.fn()
    const stop = subscribe(selection.samples, listener, { immediate: true })
    expect(listener).toHaveBeenLastCalledWith([], undefined)
    selection.setValue(at(5))
    await frames()
    expect(listener.mock.lastCall![0]).toHaveLength(5)
    stop()
  })

  test('include series without a marker, also without labels', async () => {
    const { plot, selection } = await setup(5, { showLabels: false, missing: 'hide' })
    expect(markers(plot)).toEqual(['whole'])
    expect(plot.element.querySelector('[data-cross-section-label]')).toBeNull()
    expect(states(selection)).toEqual({
      whole: 'value',
      short: 'ended',
      late: 'notStarted',
      gap: 'gap',
      empty: 'gap',
    })
  })

  test('follow interpolation, a log scale and hidden series', async () => {
    const live = series(createSeries({ x: [at(0), at(4)], y: [1, 3] }), {
      id: 'live',
      x: 't',
      y: 'q',
    })
    const zero = series(createSeries({ x: [at(0), at(4)], y: [0, 0] }), {
      id: 'zero',
      x: 't',
      y: 'q',
    })
    const { selection } = await setup(
      2,
      { interpolate: true },
      {
        marks: [live, zero],
        scales: { t: timeScale({ domain: [at(0), at(10)] }), q: logScale({ domain: [0.1, 10] }) },
      },
    )
    const [first, second] = selection.samples.get()
    expect(first).toMatchObject({ state: 'value', x: at(2), y: expect.closeTo(Math.sqrt(3)) })
    expect(second).toMatchObject({ state: 'gap', y: undefined })
    selection.setValue(at(5))
    await frames()
    expect(selection.samples.get()[0]).toMatchObject({ state: 'ended', x: at(4) })
    live.update({ visible: false })
    await frames()
    // Zero has no place on a log scale.
    expect(states(selection)).toEqual({ zero: 'gap' })
  })

  test('can be subscribed to, in the frame of the plot and only for changes', async () => {
    const data = createSeries({ x: [at(0), at(1)], y: [1, 2] })
    const { plot, selection } = await setup(1, {}, { marks: [series(data, { x: 't', y: 'q' })] })
    const drawn = () => plot.element.querySelector('[data-cross-section-label]')?.textContent
    const samples = vi.fn((_value: unknown) => drawn())
    const points = vi.fn()
    const value = vi.fn()
    const stops = [
      subscribe(selection.samples, samples),
      subscribe(selection.currentData, points),
      subscribe(selection.value, value),
    ]
    await frames()
    for (const listener of [samples, points, value]) listener.mockClear()

    selection.setValue(at(0))
    await frames(1)
    expect([samples, points, value].map(({ mock }) => mock.calls.length)).toEqual([1, 1, 1])
    expect(samples.mock.lastCall![0]).toMatchObject([{ y: 1 }])
    // The label in the plot is already the new one.
    expect(samples).toHaveLastReturnedWith('1.0')

    // Drawn again, without a change at the selection.
    const previous = selection.samples.get()
    data.append({ x: [at(2)], y: [3] })
    selection.update({ labelColor: 'neutral' })
    plot.update({ title: '' })
    await frames(3)
    expect(samples).toHaveBeenCalledTimes(1)
    expect(points).toHaveBeenCalledTimes(1)
    expect(selection.samples.get()).toBe(previous)

    selection.setValue(at(0) + 60_000)
    selection.setValue(at(0))
    await frames()
    expect(samples).toHaveBeenCalledTimes(1)
    plot.destroy()
    await frames()
    expect(samples).toHaveBeenLastCalledWith([], previous)
    stops.forEach((stop) => stop())
  })
})
