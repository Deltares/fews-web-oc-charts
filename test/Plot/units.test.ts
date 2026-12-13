import { afterEach, describe, expect, test, vi } from 'vite-plus/test'
import {
  axis,
  colorScale,
  createEnsemble,
  createGrid,
  createPlot,
  crossSectionSelect,
  direction,
  heatmap,
  histogram,
  createTable,
  createSeries,
  crosshair,
  ensemble,
  legend,
  line,
  linearScale,
  logScale,
  radialScale,
  rule,
  timeScale,
  series,
  tooltip,
  type Plot,
} from '../../src/index.js'
import {
  circularMean,
  fromDisplayValue,
  normalizeMarkUnit,
  toDisplayValue,
  unitRefusal,
  type DisplayConversionOptions,
  type SeriesConversionOptions,
} from '../../src/scales/units.js'
import { refusedMarks } from '../../src/plot/units.js'
import { withSource } from '../../src/core/runtime.js'

const plots: Plot[] = []
const hosts: HTMLElement[] = []

const foot: DisplayConversionOptions = { unit: 'ft', scale: 1 / 0.3048, digits: 2 }
const metre: DisplayConversionOptions = { unit: 'm', scale: 1, digits: 2 }

function host() {
  const element = document.createElement('div')
  document.body.append(element)
  hosts.push(element)
  return element
}

function plot(config: Parameters<typeof createPlot>[1]) {
  const result = createPlot(host(), { width: 500, height: 300, ...config })
  plots.push(result)
  return result
}

async function frame() {
  await new Promise(requestAnimationFrame)
  await new Promise(requestAnimationFrame)
}

function tickLabels(current: Plot, scale: string) {
  return [...current.element.querySelectorAll(`[data-scale="${scale}"] text`)]
    .filter((node) => !node.hasAttribute('data-axis-caption'))
    .map((node) => node.textContent)
}

function pathYs(current: Plot, id: string) {
  const d = current.element.querySelector(`[data-mark-id="${id}"][data-mark="line"]`)!
  return [...d.getAttribute('d')!.matchAll(/[ML][\d.-]+,([\d.-]+)/g)].map((match) =>
    Number(match[1]),
  )
}

afterEach(() => {
  for (const current of plots.splice(0)) current.destroy()
  for (const element of hosts.splice(0)) element.remove()
  vi.restoreAllMocks()
})

describe('unit model (#292)', () => {
  test('ticks are nice in the display unit', async () => {
    const level = linearScale({ domain: [0, 10], unit: { source: 'm', display: foot } })
    const current = plot({
      directions: { t: 'x', level: 'y' },
      scales: { t: linearScale({ domain: [0, 1] }), level },
      axes: [axis('level', { position: 'left', tickCount: 6 })],
    })
    await frame()
    const labels = tickLabels(current, 'level')
    expect(labels).toEqual(['0', '5', '10', '15', '20', '25', '30'])
    // Each tick sits where its ft value lies on the m scale: no 0.3048 steps.
    expect(current.scales.level.ticks(6).map((value) => Number(value) / 0.3048)).toEqual(
      [0, 5, 10, 15, 20, 25, 30].map((value) => expect.closeTo(value, 9)),
    )
    expect(current.element.querySelector('[data-axis-caption]')?.textContent).toBe('(ft)')
  })

  test('classic axes tick and label in the display unit too', async () => {
    const level = linearScale({
      domain: [0, 10],
      unit: { source: 'm', datum: 'NAP', display: foot },
    })
    const current = plot({
      directions: { t: 'x', level: 'y' },
      scales: { t: linearScale({ domain: [0, 1] }), level },
      axes: [axis('level', { position: 'left', style: 'classic', tickCount: 6 })],
    })
    await frame()
    const labels = [
      ...current.element.querySelectorAll('[data-scale="level"] [data-axis-ticks] .tick text'),
    ].map((node) => node.textContent)
    expect(labels).toEqual(['0', '5', '10', '15', '20', '25', '30'])
    expect(current.element.querySelector('[data-scale="level"]')?.textContent).toContain('ft NAP')
  })

  test('without a display conversion, ticks and labels are unchanged', async () => {
    const level = linearScale({ domain: [0, 10], unit: { source: 'm' } })
    const plain = linearScale({ domain: [0, 10] })
    const current = plot({
      directions: { t: 'x', level: 'y', plain: 'y' },
      scales: { t: linearScale({ domain: [0, 1] }), level, plain },
      axes: [axis('level', { position: 'left' }), axis('plain', { position: 'right' })],
    })
    await frame()
    expect(tickLabels(current, 'level')).toEqual(tickLabels(current, 'plain'))
  })

  test('nice domains and padding are computed in display space', () => {
    const level = linearScale({
      nice: true,
      unit: { source: 'm', display: foot },
    })
    const nice = level.options.get().resolved
    expect(nice.unit?.display?.unit).toBe('ft')
    level.update({ domain: [0.1, 2.9] })
    const [low, high] = level.domain.get().map((value) => value / 0.3048)
    // 0.33–9.51 ft is niced to 0–10 ft, not to 0–3 m.
    expect(low).toBeCloseTo(0, 9)
    expect(high).toBeCloseTo(10, 9)
  })

  test('a conversion change keeps the domain and the stores', async () => {
    const store = createSeries({ x: [0, 1, 2], y: [1, 2, 3] })
    const level = linearScale({ unit: { source: 'm', display: metre }, nice: true })
    const current = plot({
      directions: { t: 'x', level: 'y' },
      scales: { t: linearScale({ domain: [0, 2] }), level },
      axes: [axis('level', { position: 'left' })],
      marks: [series(store, { id: 'h', x: 't', y: 'level' })],
    })
    await frame()
    // A zoomed (explicit) domain stays exactly where it is.
    level.update({ domain: [1.234, 2.345] })
    const zoomed = level.domain.get()
    const version = store.version
    const before = tickLabels(current, 'level')
    level.update({ unit: { display: { ...foot, origin: 'user' } } })
    await frame()
    expect(level.domain.get()).toEqual(zoomed)
    expect(store.version).toBe(version)
    expect([0, 1, 2].map(store.yAt)).toEqual([1, 2, 3])
    expect(level.options.get().resolved.unit?.display).toMatchObject({ unit: 'ft', origin: 'user' })
    expect(tickLabels(current, 'level')).not.toEqual(before)
    expect(current.element.querySelector('[data-axis-caption]')?.textContent).toBe('(ft)')
    // Without nice or padding, an autoscaled domain is unchanged by a conversion too.
    const plain = linearScale({ unit: { source: 'm' } })
    const other = plot({
      directions: { t: 'x', plain: 'y' },
      scales: { t: linearScale({ domain: [0, 2] }), plain },
      marks: [series(store, { id: 'h', x: 't', y: 'plain' })],
    })
    await frame()
    const autoscaled = plain.domain.get()
    plain.update({ unit: { display: foot } })
    await frame()
    expect(plain.domain.get()).toEqual(autoscaled)
    expect(other.destroyed).toBe(false)
  })

  test('tooltip, crosshair, legend and rule labels show the same converted value', async () => {
    const level = linearScale({
      domain: [0, 4],
      unit: { source: 'm', datum: 'NAP', display: foot },
    })
    const water = line({
      id: 'water',
      label: 'Water level',
      x: 't',
      y: 'level',
      xValues: [0, 5, 10],
      yValues: [1, 2.5, 3],
      unit: { source: 'm', datum: 'NAP' },
    })
    const lat = rule({
      id: 'lat',
      scale: 'level',
      value: 2.5,
      label: 'LAT {value} {unit}',
      text: '{label}: {value} {unit} {datum}',
      unit: { source: 'm', datum: 'NAP' },
    })
    const guide = crosshair({
      mode: 'xy',
      snap: { mark: water, axis: 'x' },
      labels: { x: 't', y: 'level' },
    })
    const current = plot({
      directions: { t: 'x', level: 'y' },
      scales: { t: linearScale({ domain: [0, 10] }), level },
      marks: [water, lat],
      plugins: [tooltip({ marks: [water], showY: true }), guide],
    })
    await frame()
    vi.spyOn(current.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 500, 300))
    current.element.dispatchEvent(
      new PointerEvent('pointermove', {
        clientX: current.scales.t.project(5),
        clientY: current.scales.level.project(2.5),
        isPrimary: true,
      }),
    )
    await frame()
    const expected = '8.20 ft'
    expect(current.element.querySelector('[data-crosshair-label="y"]')?.textContent).toBe(expected)
    const rows = [...document.querySelectorAll('[data-tooltip-entry]')].map(
      (row) => row.textContent,
    )
    expect(rows.join(' ')).toContain(expected)
    expect(current.element.querySelector('[data-mark="rule-text"]')?.textContent).toBe(
      `LAT {value} {unit}: ${expected} NAP`,
    )
    const legendLabels = current.legend.entries.get().map((entry) => entry.label)
    expect(legendLabels).toContain(`LAT ${expected}`)
  })

  test('three series with different datum offsets draw in the shared datum', async () => {
    const level = linearScale({ domain: [0, 10], unit: { source: 'm', datum: 'NAP' } })
    const gauge = (id: string, offset: number) =>
      line({
        id,
        x: 't',
        y: 'level',
        xValues: [0, 1],
        // Each gauge stores 5 m NAP in its own datum.
        yValues: [5 - offset, 5 - offset],
        unit: {
          source: 'm',
          datum: `${id} zero`,
          seriesConversions: [{ kind: 'datum', scale: 1, offset, from: `${id} zero`, to: 'NAP' }],
        },
      })
    const marks = [gauge('a', 1.83), gauge('b', -0.42), gauge('c', 3)]
    const current = plot({
      directions: { t: 'x', level: 'y' },
      scales: { t: linearScale({ domain: [0, 1] }), level },
      marks,
    })
    await frame()
    const expected = current.scales.level.project(5)
    for (const id of ['a', 'b', 'c']) {
      for (const y of pathYs(current, id)) expect(y).toBeCloseTo(expected, 6)
    }
    expect(refusedMarks(current)).toEqual([])
    // The steps are presentation only: the stored values are unchanged.
    expect(marks[0].yValues).toEqual([5 - 1.83, 5 - 1.83])
  })

  test('autoscale uses the values after the series steps', async () => {
    const level = linearScale({ unit: { source: 'm', datum: 'NAP' } })
    const current = plot({
      directions: { t: 'x', level: 'y' },
      scales: { t: linearScale({ domain: [0, 1] }), level },
      marks: [
        line({
          x: 't',
          y: 'level',
          xValues: [0, 1],
          yValues: [0, 1],
          unit: {
            source: 'm',
            datum: 'gauge',
            seriesConversions: [{ kind: 'datum', scale: 1, offset: 10, from: 'gauge', to: 'NAP' }],
          },
        }),
      ],
    })
    await frame()
    expect(level.domain.get()).toEqual([10, 11])
    expect(current.destroyed).toBe(false)
  })

  test('a mismatched mark is refused with a reason, not thrown', async () => {
    const level = linearScale({ domain: [0, 10], unit: { source: 'm', datum: 'NAP' } })
    const good = line({
      id: 'good',
      label: 'Good',
      x: 't',
      y: 'level',
      xValues: [0, 1],
      yValues: [1, 2],
      unit: { source: 'm', datum: 'NAP' },
    })
    const msl = line({
      id: 'msl',
      label: 'In MSL',
      x: 't',
      y: 'level',
      xValues: [0, 1],
      yValues: [1, 2],
      unit: { source: 'm', datum: 'MSL' },
    })
    const feet = line({
      id: 'feet',
      label: 'In feet',
      x: 't',
      y: 'level',
      xValues: [0, 1],
      yValues: [1, 2],
      unit: { source: 'ft', datum: 'NAP' },
    })
    const current = plot({
      directions: { t: 'x', level: 'y' },
      scales: { t: linearScale({ domain: [0, 1] }), level },
      marks: [good, msl, feet],
      plugins: [legend()],
    })
    await frame()
    expect(current.element.querySelector('[data-mark-id="good"]')).not.toBeNull()
    expect(current.element.querySelector('[data-mark-id="msl"]')).toBeNull()
    expect(current.element.querySelector('[data-mark-id="feet"]')).toBeNull()
    expect(refusedMarks(current)).toEqual([
      {
        markId: 'msl',
        code: 'datumMismatch',
        reason: expect.stringContaining('MSL'),
        expected: 'm NAP',
        actual: 'm MSL',
      },
      {
        markId: 'feet',
        code: 'unitMismatch',
        reason: expect.stringContaining('ft'),
        expected: 'm NAP',
        actual: 'ft NAP',
      },
    ])
    const entry = current.legend.entries.get().find((candidate) => candidate.id === 'msl')!
    expect(entry).toMatchObject({ drawn: false, refusal: { code: 'datumMismatch' } })
    const legendEntry = document.querySelector('[data-legend-entry="msl"]')!
    expect(legendEntry.getAttribute('data-drawn')).toBe('false')
    expect(legendEntry.querySelector('title')?.textContent).toContain('not drawn')
    expect(current.hitTest({ clientX: 10, clientY: 10 }, { marks: [msl] })).toEqual([])
  })

  test('a mark that changes unit is refused or drawn again without a new store', async () => {
    const store = createSeries({ x: [0, 1], y: [1, 2] })
    const level = linearScale({ domain: [0, 10], unit: { source: 'm', datum: 'NAP' } })
    const mark = series(store, { id: 's', x: 't', y: 'level', unit: { source: 'm', datum: 'NAP' } })
    const current = plot({
      directions: { t: 'x', level: 'y' },
      scales: { t: linearScale({ domain: [0, 1] }), level },
      marks: [mark],
    })
    await frame()
    expect(current.element.querySelector('[data-mark-id="s"]')).not.toBeNull()
    mark.update({ unit: { source: 'm', datum: 'LAT' } })
    await frame()
    expect(current.element.querySelector('[data-mark-id="s"]')).toBeNull()
    expect(refusedMarks(current)).toMatchObject([{ markId: 's', code: 'datumMismatch' }])
    mark.update({
      unit: {
        source: 'm',
        datum: 'LAT',
        seriesConversions: [{ kind: 'datum', scale: 1, offset: -2.7, from: 'LAT', to: 'NAP' }],
      },
    })
    await frame()
    expect(current.element.querySelector('[data-mark-id="s"]')).not.toBeNull()
    expect(refusedMarks(current)).toEqual([])
  })

  test('conversion, difference and circular mismatches have their own codes', () => {
    const scale = { source: 'mm h-1' }
    expect(
      unitRefusal(
        normalizeMarkUnit(
          {
            source: 'm3 s-1',
            seriesConversions: [
              { kind: 'area', scale: 3.6, offset: 0, from: 'm3 s-1', to: 'mm d-1' },
            ],
          },
          'line.unit',
        ),
        scale,
      )?.code,
    ).toBe('conversionMismatch')
    expect(unitRefusal({ source: 'mm h-1', difference: true }, scale)?.code).toBe(
      'conversionMismatch',
    )
    expect(unitRefusal({ source: 'deg', circular: { period: 360 } }, { source: 'deg' })?.code).toBe(
      'chart.circularMismatch',
    )
    expect(
      unitRefusal(
        { source: 'deg', circular: { period: 360 } },
        { source: 'deg', circular: { period: 360 } },
      ),
    ).toBeUndefined()
  })

  test('the reverse conversion round-trips', () => {
    const steps: SeriesConversionOptions[] = [
      { kind: 'datum', scale: 1, offset: 1.83, from: 'gauge', to: 'NAP' },
      { kind: 'area', scale: 3.6 / 120, offset: 0, from: 'm3 s-1', to: 'mm h-1' },
    ]
    const conversion = {
      seriesConversions: steps,
      display: { unit: '°X', scale: 1.8, offset: 32, digits: 1 },
    }
    for (const value of [-12.5, 0, 0.1, 3.25, 1e6]) {
      const shown = toDisplayValue(value, conversion)
      expect(fromDisplayValue(shown, conversion)).toBeCloseTo(value, 9)
    }
    // Order matters: the axis conversion is undone first, then the steps in reverse.
    expect(toDisplayValue(1, conversion)).toBeCloseTo((1 + 1.83) * 0.03 * 1.8 + 32, 12)
    // Differences convert by the factor only.
    const difference = { ...conversion, difference: true }
    expect(toDisplayValue(2, difference)).toBeCloseTo(2 * 0.03 * 1.8, 12)
    expect(fromDisplayValue(toDisplayValue(2, difference), difference)).toBeCloseTo(2, 12)
  })

  test('an offset on a log scale and non-affine conversions are refused as malformed options', () => {
    expect(() =>
      logScale({
        unit: { source: 'mm', display: { unit: 'in', scale: 0.03937, offset: 1, digits: 2 } },
      }),
    ).toThrow(/offset is not allowed on a log scale/)
    expect(() =>
      logScale({ unit: { source: 'mm', display: { unit: 'in', scale: 0.03937, digits: 2 } } }),
    ).not.toThrow()
    const level = linearScale({ unit: { source: 'm' } })
    expect(() => level.update({ unit: { display: { unit: 'x', scale: 0, digits: 1 } } })).toThrow(
      /nonzero/,
    )
    expect(() =>
      level.update({ unit: { display: { unit: 'x', scale: Number.NaN, digits: 1 } } }),
    ).toThrow(/finite/)
    expect(() =>
      line({
        x: 't',
        y: 'y',
        xValues: [0],
        yValues: [0],
        unit: {
          source: 'm',
          datum: 'A',
          seriesConversions: [{ kind: 'datum', scale: 1, offset: 1, from: 'B', to: 'NAP' }],
        },
      }),
    ).toThrow(/datum before the step/)
    expect(() =>
      linearScale({
        unit: { source: 'm', display: { unit: 'ft', scale: 1, digits: 2, extra: 1 } as never },
      }),
    ).toThrow(/Unknown option/)
  })

  test('difference scales use the factor only and at least one decimal', async () => {
    const gap = linearScale({
      domain: [-1, 1],
      unit: {
        source: 'K',
        difference: true,
        display: { unit: '°F', scale: 1.8, offset: 32, digits: 0 },
      },
    })
    const mark = rule({
      scale: 'gap',
      value: 0.5,
      text: '{value} {unit}',
      unit: { source: 'K', difference: true },
    })
    const current = plot({
      directions: { t: 'x', gap: 'y' },
      scales: { t: linearScale({ domain: [0, 1] }), gap },
      marks: [mark],
    })
    await frame()
    expect(current.element.querySelector('[data-mark="rule-text"]')?.textContent).toBe('0.9 °F')
  })

  test('circular measures are carried and tooltip means are circular', async () => {
    expect(circularMean([350, 10], 360)).toBeCloseTo(0, 9)
    expect(circularMean([80, 100, 90], 360)).toBeCloseTo(90, 9)
    expect(circularMean([0, 180], 360)).toBeNaN()
    const store = createEnsemble({
      x: [0, 1],
      members: [
        [350, 350],
        [10, 10],
      ],
    })
    const direction = linearScale({
      domain: [0, 360],
      unit: { source: 'deg', circular: { period: 360, convention: 'from' } },
    })
    const mark = ensemble(store, {
      id: 'wind',
      x: 't',
      y: 'direction',
      mean: {},
      unit: { source: 'deg', circular: { period: 360, convention: 'from' } },
    })
    const current = plot({
      directions: { t: 'x', direction: 'y' },
      scales: { t: linearScale({ domain: [0, 1] }), direction },
      marks: [mark],
    })
    await frame()
    expect(direction.options.get().resolved.unit?.circular).toEqual({
      period: 360,
      convention: 'from',
    })
    const [hit] = current.hitTest(
      { clientX: current.scales.t.project(0), clientY: current.scales.direction.project(10) },
      { marks: [mark], axis: 'x' },
    )
    const mean = (hit.hit as unknown as { parts: { part: string; value?: number }[] }).parts.find(
      (part) => part.part === 'mean',
    )
    expect(mean?.value).toBeCloseTo(0, 9)
  })

  test('a display update replaces the conversion as a whole', () => {
    const temperature = linearScale({
      unit: {
        source: 'K',
        display: { unit: '°C', scale: 1, offset: -273.15, digits: 1, origin: 'user' },
      },
    })
    temperature.update({ unit: { display: { unit: 'K', scale: 1, digits: 1 } } })
    expect(temperature.options.get().resolved.unit).toEqual({
      source: 'K',
      display: { unit: 'K', scale: 1, digits: 1 },
    })
    // Other unit keys still merge.
    temperature.update({ unit: { quantity: 'temperature' } })
    expect(temperature.options.get().resolved.unit?.display).toEqual({
      unit: 'K',
      scale: 1,
      digits: 1,
    })
    expect(temperature.options.get().resolved.unit?.quantity).toBe('temperature')
  })

  test('a held domain is released by a later shaping change', () => {
    const level = linearScale({ domain: [0.1, 2.9], nice: true, unit: { source: 'm' } })
    expect(level.domain.get()).toEqual([0, 3])
    level.update({ unit: { display: foot } })
    expect(level.domain.get()).toEqual([0, 3])
    level.update({ nice: false })
    expect(level.domain.get()).toEqual([0.1, 2.9])
    level.update({ unit: { display: metre } })
    expect(level.domain.get()).toEqual([0.1, 2.9])
    level.update({ padding: 0.1 })
    expect(level.domain.get()[0]).toBeCloseTo(-0.18, 9)
  })

  test('cross-section labels show the value after the series steps', async () => {
    const level = linearScale({ domain: [0, 10], unit: { source: 'm', datum: 'NAP' } })
    const mark = line({
      id: 'gauge',
      x: 't',
      y: 'level',
      xValues: [0, 5, 10],
      yValues: [1, 1, 1],
      digits: 1,
      unit: {
        source: 'm',
        datum: 'gauge',
        seriesConversions: [{ kind: 'datum', scale: 1, offset: 2, from: 'gauge', to: 'NAP' }],
      },
    })
    const formatValue = vi.fn((value: number) => `${value}`)
    const select = crossSectionSelect(5, undefined, { x: 't' })
    const current = plot({
      directions: { t: 'x', level: 'y' },
      scales: { t: linearScale({ domain: [0, 10] }), level },
      marks: [mark],
      plugins: [select],
    })
    await frame()
    expect(current.element.querySelector('[data-cross-section-label]')?.textContent).toBe('3.0')
    select.update({ formatValue })
    await frame()
    expect(formatValue).toHaveBeenCalledWith(3, expect.objectContaining({ source: 1 }))
  })

  test('tooltip formatValue receives the display value and the stored value', async () => {
    const level = linearScale({ domain: [0, 4], unit: { source: 'm', display: foot } })
    const water = line({
      id: 'water',
      x: 't',
      y: 'level',
      xValues: [0, 5, 10],
      yValues: [1, 2.5, 3],
    })
    const formatValue = vi.fn((_value: unknown, info: { defaultText: string }) => info.defaultText)
    const current = plot({
      directions: { t: 'x', level: 'y' },
      scales: { t: linearScale({ domain: [0, 10] }), level },
      marks: [water],
      plugins: [tooltip({ marks: [water], showY: true, formatValue })],
    })
    await frame()
    vi.spyOn(current.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 500, 300))
    current.element.dispatchEvent(
      new PointerEvent('pointermove', {
        clientX: current.scales.t.project(5),
        clientY: current.scales.level.project(2.5),
        isPrimary: true,
      }),
    )
    await frame()
    expect(formatValue).toHaveBeenCalledWith(
      expect.closeTo(2.5 / 0.3048, 9),
      expect.objectContaining({ axis: 'y', source: 2.5, defaultText: '8.20 ft' }),
    )
  })

  test('steps that could reach zero on a log scale refuse the mark, not the render', async () => {
    const rain = logScale({ domain: [0.1, 100], unit: { source: 'mm' } })
    const shifted = line({
      id: 'shifted',
      x: 't',
      y: 'rain',
      xValues: [0, 1],
      yValues: [1, 10],
      unit: {
        source: 'm',
        seriesConversions: [{ kind: 'scale', scale: 1000, offset: -5, from: 'm', to: 'mm' }],
      },
    })
    const plain = line({ id: 'plain', x: 't', y: 'rain', xValues: [0, 1], yValues: [1, 10] })
    const current = plot({
      directions: { t: 'x', rain: 'y' },
      scales: { t: linearScale({ domain: [0, 1] }), rain },
      marks: [shifted, plain],
    })
    await frame()
    expect(refusedMarks(current)).toMatchObject([{ markId: 'shifted', code: 'conversionMismatch' }])
    expect(current.element.querySelector('[data-mark-id="plain"]')).not.toBeNull()
  })

  test('radial scales need a positive display factor', () => {
    expect(() =>
      radialScale({ unit: { source: 'm s-1', display: { unit: 'x', scale: -1, digits: 1 } } }),
    ).toThrow(/positive on a radial scale/)
  })

  test('classic log axes label every decade differently', async () => {
    const rain = logScale({
      domain: [0.01, 100],
      unit: { source: 'mm', display: { unit: 'cm', scale: 0.1, digits: 1 } },
    })
    const current = plot({
      directions: { t: 'x', rain: 'y' },
      scales: { t: linearScale({ domain: [0, 1] }), rain },
      axes: [axis('rain', { position: 'left', style: 'classic' })],
    })
    await frame()
    const labels = [
      ...current.element.querySelectorAll('[data-scale="rain"] [data-axis-ticks] .tick text'),
    ]
      .map((node) => node.textContent)
      .filter(Boolean)
    expect(new Set(labels).size).toBe(labels.length)
  })

  test('a tick at display zero reads 0, without float drift', async () => {
    const level = linearScale({
      domain: [-20, 0],
      unit: { source: 'ft', display: { unit: 'm', scale: 0.3048, offset: 3, digits: 2 } },
    })
    const current = plot({
      directions: { t: 'x', level: 'y' },
      scales: { t: linearScale({ domain: [0, 1] }), level },
      axes: [axis('level', { position: 'left' })],
    })
    await frame()
    const labels = tickLabels(current, 'level')
    expect(labels).toContain('0')
    expect(labels.every((label) => String(label).length < 8)).toBe(true)
  })

  test('a direction strip with a circular unit is drawn on a speed scale', async () => {
    const speed = linearScale({ domain: [0, 20], unit: { source: 'm s-1' } })
    const current = plot({
      directions: { t: 'x', speed: 'y' },
      scales: { t: timeScale({ domain: [0, 10] }), speed },
      marks: [
        direction({
          id: 'wind-direction',
          x: 't',
          y: 'speed',
          xValues: [2, 5],
          yValues: [10, 10],
          directionValues: [350, 10],
          unit: { source: 'deg', circular: { period: 360, convention: 'from' } },
        }),
      ],
    })
    await frame()
    expect(refusedMarks(current)).toEqual([])
    expect(current.element.querySelector('[data-mark-id="wind-direction"]')).not.toBeNull()
  })

  test('a heatmap value unit is not compared with its position scales', async () => {
    const grid = createGrid({ xEdges: [0, 1, 2], yEdges: [0, 5, 10], values: [1, 2, 3, 4] })
    const current = plot({
      directions: { x: 'x', y: 'y' },
      scales: {
        x: linearScale({ unit: { source: 'km' } }),
        y: linearScale({ unit: { source: 'm' } }),
      },
      marks: [
        heatmap(grid, {
          id: 'temperature',
          scales: { x: 'x', y: 'y' },
          color: colorScale({ colors: ['black', 'white'] }),
          unit: { source: '°C' },
        }),
      ],
    })
    await frame()
    expect(refusedMarks(current)).toEqual([])
  })

  test('a profile declares a unit per scale and converts only that scale', async () => {
    const temperature = linearScale({ domain: [0, 30], unit: { source: '°C' } })
    const depth = linearScale({ domain: [0, 100], unit: { source: 'm' } })
    const profile = line({
      id: 'profile',
      x: 'temperature',
      y: 'depth',
      xValues: [283.15, 293.15],
      yValues: [0, 50],
      unit: {
        x: {
          source: 'K',
          seriesConversions: [{ kind: 'unit', scale: 1, offset: -273.15, from: 'K', to: '°C' }],
        },
        y: { source: 'm' },
      },
    })
    const current = plot({
      directions: { temperature: 'x', depth: 'y' },
      scales: { temperature, depth },
      marks: [profile],
    })
    await frame()
    expect(refusedMarks(current)).toEqual([])
    const d = current.element.querySelector('[data-mark-id="profile"][data-mark="line"]')!
    const [first] = [...d.getAttribute('d')!.matchAll(/M([\d.-]+),([\d.-]+)/g)]
    expect(Number(first[1])).toBeCloseTo(current.scales.temperature.project(10), 6)
    expect(Number(first[2])).toBeCloseTo(current.scales.depth.project(0), 6)
    // The x unit is compared with x only: a K series on a °C scale without steps is refused.
    const wrong = line({
      id: 'wrong',
      x: 'temperature',
      y: 'depth',
      xValues: [283.15],
      yValues: [0],
      unit: { x: { source: 'K' } },
    })
    current.update({ marks: [profile, wrong] })
    await frame()
    expect(refusedMarks(current)).toMatchObject([{ markId: 'wrong', code: 'unitMismatch' }])
  })

  test('a datum or steps on a scale without a unit are refused, a plain mark is drawn', async () => {
    const current = plot({
      directions: { t: 'x', y: 'y' },
      scales: { t: linearScale({ domain: [0, 1] }), y: linearScale({ domain: [0, 10] }) },
      marks: [
        line({ id: 'plain', x: 't', y: 'y', xValues: [0], yValues: [1], unit: { source: 'm' } }),
        line({
          id: 'datum',
          x: 't',
          y: 'y',
          xValues: [0],
          yValues: [1],
          unit: { source: 'm', datum: 'NAP' },
        }),
      ],
    })
    await frame()
    expect(refusedMarks(current)).toMatchObject([
      { markId: 'datum', code: 'conversionMismatch', expected: '(no unit declared)' },
    ])
  })

  test('refusals show the difference flag in expected and actual', () => {
    expect(unitRefusal({ source: 'K', difference: true }, { source: 'K' })).toMatchObject({
      code: 'conversionMismatch',
      expected: 'K',
      actual: 'K (difference)',
    })
  })

  test('visible autoscale compares the other scale window after the mark steps', async () => {
    // A profile stored in K on a °C scale: the depth scale autoscales to the visible points.
    const temperature = linearScale({ domain: [0, 30], unit: { source: '°C' } })
    const depth = linearScale({ autoscale: 'visible', unit: { source: 'm' } })
    const current = plot({
      directions: { temperature: 'x', depth: 'y' },
      scales: { temperature, depth },
      marks: [
        line({
          x: 'temperature',
          y: 'depth',
          xValues: [283.15, 293.15, 323.15],
          yValues: [0, 50, 80],
          unit: {
            x: {
              source: 'K',
              seriesConversions: [{ kind: 'unit', scale: 1, offset: -273.15, from: 'K', to: '°C' }],
            },
            y: { source: 'm' },
          },
        }),
      ],
    })
    await frame()
    // 10 °C and 20 °C are inside 0–30 °C; 50 °C is not.
    expect(depth.domain.get()).toEqual([0, 50])
    // A series with a datum step on y: the time scale autoscales to the points inside the
    // visible NAP window, which holds the stored values only after the +10 step.
    const t = linearScale({ autoscale: 'visible' })
    const level = linearScale({ domain: [10, 10.5], unit: { source: 'm', datum: 'NAP' } })
    const shifted = plot({
      directions: { t: 'x', level: 'y' },
      scales: { t, level },
      marks: [
        line({
          x: 't',
          y: 'level',
          xValues: [0, 1, 2],
          yValues: [0, 0.5, 3],
          unit: {
            source: 'm',
            datum: 'gauge',
            seriesConversions: [{ kind: 'datum', scale: 1, offset: 10, from: 'gauge', to: 'NAP' }],
          },
        }),
      ],
    })
    await frame()
    expect(t.domain.get()).toEqual([0, 1])
    expect(shifted.destroyed).toBe(false)
    expect(current.destroyed).toBe(false)
  })

  test('a unit-held domain survives updates that do not shape the domain', () => {
    const level = linearScale({ domain: [1.234, 2.345], nice: true, unit: { source: 'm' } })
    expect(level.domain.get()).toEqual([1.2, 2.4])
    level.update({ unit: { display: foot } })
    expect(level.domain.get()).toEqual([1.2, 2.4])
    level.update({ locale: 'nl-NL' })
    expect(level.domain.get()).toEqual([1.2, 2.4])
    level.update({ reverse: true })
    expect(level.domain.get()).toEqual([1.2, 2.4])
    level.update({ timeZone: 'Europe/Amsterdam' })
    expect(level.domain.get()).toEqual([1.2, 2.4])
    // A unit change sent together with a key that doesn't shape the domain still holds it.
    level.update({ unit: { display: { ...foot, digits: 1 } }, locale: 'en-GB' })
    expect(level.domain.get()).toEqual([1.2, 2.4])
    // A shaping change releases it: the domain is re-niced in ft (4–8 ft).
    level.update({ symmetric: false, nice: true })
    expect(level.domain.get().map((value) => value / 0.3048)).toEqual(
      [4, 8].map((value) => expect.closeTo(value, 9)),
    )
  })

  test('a unit change with a shaping key releases the hold; reset releases it too', () => {
    // Without an earlier hold: unit plus a non-shaping key holds the explicit domain.
    const fresh = linearScale({ domain: [1.234, 2.345], nice: true, unit: { source: 'm' } })
    fresh.update({ unit: { display: foot }, locale: 'nl-NL' })
    expect(fresh.domain.get()).toEqual([1.2, 2.4])
    const level = linearScale({ domain: [1.234, 2.345], nice: true, unit: { source: 'm' } })
    level.update({ unit: { display: foot }, padding: 0 })
    // Shaping in the same patch: re-niced in ft (4–8 ft).
    expect(level.domain.get().map((value) => value / 0.3048)).toEqual(
      [4, 8].map((value) => expect.closeTo(value, 9)),
    )
    level.update({ unit: { display: metre } })
    expect(level.domain.get().map((value) => value / 0.3048)).toEqual(
      [4, 8].map((value) => expect.closeTo(value, 9)),
    )
    withSource('reset', () => level.update({}))
    expect(level.domain.get()).toEqual([1.2, 2.4])
  })

  test('a histogram unit describes the binned values on the bin axis (#292)', async () => {
    const data = createTable({ row: [0, 1, 2, 3], level: [0.2, 0.4, 1.2, 1.6] })
    const nap = linearScale({ unit: { source: 'm', datum: 'NAP', display: foot } })
    const count = linearScale()
    const current = plot({
      directions: { nap: 'x', count: 'y' },
      scales: { nap, count },
      marks: [
        histogram(data, {
          id: 'levels',
          x: 'level',
          scales: { x: 'nap', y: 'count' },
          bins: [0, 1, 2],
          unit: {
            source: 'm',
            datum: 'gauge',
            seriesConversions: [{ kind: 'datum', scale: 1, offset: 10, from: 'gauge', to: 'NAP' }],
          },
        }),
      ],
    })
    await frame()
    // The count axis declares no unit and is not compared; the bins are drawn after the step.
    expect(refusedMarks(current)).toEqual([])
    expect(nap.domain.get()).toEqual([10, 12])
    // A display change moves labels, never bin membership.
    const [mark] = current.options.get().resolved.marks as [ReturnType<typeof histogram>]
    const before = mark.bins
    nap.update({ unit: { source: 'm', datum: 'NAP', display: metre } })
    await frame()
    expect(mark.bins).toEqual(before)
    // A histogram in another datum is refused as a datum mismatch.
    current.update({
      marks: [
        histogram(data, {
          id: 'gauge',
          x: 'level',
          scales: { x: 'nap', y: 'count' },
          bins: [0, 1, 2],
          unit: { source: 'm', datum: 'gauge' },
        }),
      ],
    })
    await frame()
    expect(refusedMarks(current)).toMatchObject([{ markId: 'gauge', code: 'datumMismatch' }])
    // A histogram without unit (e.g. a rank histogram) is drawn without a refusal.
    current.update({
      marks: [histogram(data, { x: 'level', scales: { x: 'nap', y: 'count' }, bins: [0, 1, 2] })],
    })
    await frame()
    expect(refusedMarks(current)).toEqual([])
  })

  test('a horizontal histogram compares its unit with the bin axis (#292)', async () => {
    const data = createTable({ row: [0, 1, 2, 3], level: [0.2, 0.4, 1.2, 1.6] })
    const nap = linearScale({ unit: { source: 'm', datum: 'NAP' } })
    const count = linearScale()
    const current = plot({
      directions: { count: 'x', nap: 'y' },
      scales: { nap, count },
      marks: [
        histogram(data, {
          id: 'levels',
          x: 'level',
          orientation: 'horizontal',
          scales: { x: 'nap', y: 'count' },
          bins: [0, 1, 2],
          unit: {
            source: 'm',
            datum: 'gauge',
            seriesConversions: [{ kind: 'datum', scale: 1, offset: 10, from: 'gauge', to: 'NAP' }],
          },
        }),
      ],
    })
    await frame()
    expect(refusedMarks(current)).toEqual([])
    expect(nap.domain.get()).toEqual([10, 12])
    expect(count.domain.get()).toEqual([0, 2])
  })

  test('a negative step factor on the bin axis mirrors the bins (#292)', async () => {
    const data = createTable({ row: [0, 1, 2, 3], level: [0.2, 0.4, 1.2, 1.6] })
    const depth = linearScale({ unit: { source: 'm', datum: 'surface' } })
    const current = plot({
      directions: { depth: 'x', count: 'y' },
      scales: { depth, count: linearScale() },
      marks: [
        histogram(data, {
          x: 'level',
          scales: { x: 'depth', y: 'count' },
          bins: [0, 1, 2],
          unit: {
            source: 'm',
            datum: 'gauge',
            seriesConversions: [
              { kind: 'datum', scale: -1, offset: 10, from: 'gauge', to: 'surface' },
            ],
          },
        }),
      ],
    })
    await frame()
    expect(refusedMarks(current)).toEqual([])
    expect(depth.domain.get()).toEqual([8, 10])
  })
})
