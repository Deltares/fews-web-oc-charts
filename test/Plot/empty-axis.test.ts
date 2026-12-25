import { afterEach, describe, expect, test } from 'vite-plus/test'
import {
  axis,
  createPlot,
  createSeries,
  crossSectionSelect,
  crosshair,
  linearScale,
  series,
  timeMarkers,
  timeScale,
  zoom,
  type Plot,
  type PlotConfig,
} from '../../src/index.js'

const hour = 3_600_000
const start = Date.UTC(2030, 0, 1)
const plots: Plot[] = []

async function frame() {
  for (let count = 0; count < 4; count += 1) await new Promise(requestAnimationFrame)
}

afterEach(() => {
  for (const plot of plots.splice(0)) {
    const host = plot.element.parentElement
    plot.destroy()
    host?.remove()
  }
})

async function setup(
  value = linearScale(),
  config: PlotConfig = {},
  style: 'default' | 'classic' = 'default',
) {
  const host = document.createElement('div')
  document.body.append(host)
  const plot = createPlot(host, {
    width: 500,
    height: 300,
    axisLayout: style === 'classic' ? 'inset' : 'outside',
    scales: { t: timeScale({ domain: [start, start + 24 * hour] }), q: value },
    axes: [
      axis('t', { position: 'bottom', style, whenEmpty: 'blank' }),
      axis('q', { position: 'left', style, label: 'Level', grid: true, whenEmpty: 'blank' }),
    ],
    ...config,
  })
  plots.push(plot)
  await frame()
  return plot
}

const texts = (plot: Plot, position: string) =>
  [...plot.element.querySelectorAll(`[data-position="${position}"] text`)].map(
    (text) => text.textContent,
  )
const gridlines = (plot: Plot) => plot.element.querySelectorAll('[data-layer="grid"] line').length

function move(plot: Plot) {
  const rect = plot.element.getBoundingClientRect()
  plot.element.dispatchEvent(
    new PointerEvent('pointermove', {
      clientX: rect.left + 250,
      clientY: rect.top + 100,
      isPrimary: true,
    }),
  )
}

describe('axis without data', () => {
  test.each(['default', 'classic'] as const)(
    'has no numbers until there is data, and keeps the time axis (%s)',
    async (style) => {
      const data = createSeries({ x: [], y: [] })
      const marks = [series(data, { x: 't', y: 'q' })]
      const plot = await setup(linearScale(), { marks }, style)
      expect(texts(plot, 'left')).toEqual(['Level'])
      expect(gridlines(plot)).toBe(0)
      expect(texts(plot, 'bottom').length).toBeGreaterThan(2)
      // Data with the same extent as the fallback domain must bring the numbers back too.
      data.append({ x: [start, start + hour], y: [0, 1] })
      await frame()
      expect(texts(plot, 'left').length).toBeGreaterThan(2)
      expect(gridlines(plot)).toBeGreaterThan(1)
      data.clear()
      await frame()
      expect(texts(plot, 'left')).toEqual(['Level'])
    },
  )

  test.each([
    ['domain', () => linearScale({ domain: [0, 5] })],
    ['defaultDomain', () => linearScale({ defaultDomain: [0, 5] })],
    ['fixed policy', () => linearScale({ autoscale: 'fixed' })],
  ])('keeps its numbers with a configured %s', async (_name, scale) => {
    const plot = await setup(scale())
    expect(texts(plot, 'left').length).toBeGreaterThan(2)
  })

  test.each(['default', 'classic'] as const)(
    'can be blank with a configured range too (%s)',
    async (style) => {
      const data = createSeries({ x: [], y: [] })
      const axes = [axis('q', { position: 'left', style, grid: true, whenEmpty: 'blank-always' })]
      const marks = [series(data, { x: 't', y: 'q' })]
      for (const range of [
        { domain: [0, 5] },
        { defaultDomain: [0, 5] },
        { autoscale: 'fixed' },
        {},
      ] as const) {
        const guide = crosshair({ mode: 'xy', labels: { y: 'q' } })
        const plot = await setup(linearScale(range), { axes, marks, plugins: [guide] }, style)
        expect(texts(plot, 'left')).toEqual([])
        expect(gridlines(plot)).toBe(0)
        move(plot)
        await frame()
        expect(plot.element.querySelector('[data-crosshair-label="y"]')).toBeNull()
        // The domain itself does not change when data arrives.
        data.append({ x: [start, start + hour], y: [1, 2] })
        await frame()
        expect(texts(plot, 'left').length).toBeGreaterThan(2)
        expect(gridlines(plot)).toBeGreaterThan(1)
        data.clear()
        await frame()
        expect(texts(plot, 'left')).toEqual([])
        axes[0].update({ whenEmpty: 'domain' })
        await frame()
        expect(texts(plot, 'left').length).toBeGreaterThan(2)
        axes[0].update({ whenEmpty: 'blank-always' })
        plot.destroy()
        plot.element.parentElement?.remove()
        plots.pop()
      }
    },
  )

  test('keeps its numbers by default', async () => {
    const plot = await setup(linearScale(), { axes: [axis('q', { position: 'left' })] })
    expect(texts(plot, 'left')).toContain('0.2')
    expect(() => axis('q', { whenEmpty: 'other' as never })).toThrow('axis.whenEmpty')
  })

  test('stays blank after zooming, and configured after zooming', async () => {
    const wheel = (plot: Plot) => {
      const rect = plot.element.getBoundingClientRect()
      plot.element.dispatchEvent(
        new WheelEvent('wheel', {
          clientX: rect.left + 250,
          clientY: rect.top + 100,
          deltaY: -100,
          cancelable: true,
        }),
      )
    }
    const blank = await setup(linearScale(), { plugins: [zoom({ wheel: 'xy' })] })
    wheel(blank)
    await frame()
    expect(texts(blank, 'left')).toEqual(['Level'])
    const configured = await setup(linearScale({ domain: [0, 5] }), {
      plugins: [zoom({ wheel: 'xy' })],
    })
    wheel(configured)
    await frame()
    expect(texts(configured, 'left').length).toBeGreaterThan(2)
  })

  test('has no crosshair value on a blank axis, nor a date without a time domain', async () => {
    const guide = () => crosshair({ mode: 'xy', labels: { x: 't', y: 'q' } })
    const shown = (plot: Plot) =>
      [...plot.element.querySelectorAll('[data-crosshair-label]:not([display="none"])')].map(
        (label) => label.getAttribute('data-crosshair-label'),
      )
    const plot = await setup(linearScale(), { plugins: [guide()] })
    move(plot)
    await frame()
    expect(shown(plot)).toEqual(['x'])
    const configured = await setup(linearScale({ domain: [0, 5] }), { plugins: [guide()] })
    move(configured)
    await frame()
    expect(shown(configured)).toEqual(['x', 'y'])
    const timeless = await setup(linearScale(), {
      scales: { t: timeScale(), q: linearScale() },
      plugins: [guide()],
    })
    move(timeless)
    await frame()
    expect(shown(timeless)).toEqual([])
  })
})

describe('time labels without a value', () => {
  const shown = (plot: Plot) => {
    const layer = plot.element.querySelector('[data-layer="cross-section-select"]')
    return layer !== null && layer.getAttribute('display') !== 'none'
  }

  test.each([undefined, null])('draws no selected time for %s', async (none) => {
    const selection = crossSectionSelect(none, undefined, { x: 't' })
    const plot = await setup(linearScale(), { plugins: [selection] })
    expect(shown(plot)).toBe(false)
    expect(selection.value.get()).toBeUndefined()
    selection.setValue(start + hour)
    await frame()
    expect(shown(plot)).toBe(true)
    selection.setValue(none)
    await frame()
    expect(shown(plot)).toBe(false)
    expect(selection.currentData.get()).toEqual([])
    expect(() => selection.setValue(Number.NaN)).toThrow('finite number')
  })

  test('draws no selected time while the time axis has no domain', async () => {
    const plot = await setup(linearScale(), {
      scales: { t: timeScale(), q: linearScale() },
      plugins: [crossSectionSelect(0, undefined, { x: 't' })],
    })
    expect(shown(plot)).toBe(false)
  })

  test('skips time markers without a time', async () => {
    const markers = timeMarkers({
      markers: [
        { id: 'a', time: undefined, label: 'A' },
        { id: 'b', time: null, label: 'B' },
        { id: 'c', time: start + hour, label: 'C' },
      ],
    })
    const plot = await setup(linearScale(), { plugins: [markers] })
    const ids = [...plot.element.querySelectorAll<SVGElement>('[data-time-marker]')].map(
      (marker) => marker.dataset.timeMarker,
    )
    expect(ids).toEqual(['c'])
    expect(() => markers.update({ markers: [{ id: 'a', time: NaN, label: '' }] })).toThrow('time')
  })
})
