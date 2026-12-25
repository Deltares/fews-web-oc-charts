import { afterEach, describe, expect, test, vi } from 'vite-plus/test'
import {
  createPlot,
  line,
  linearScale,
  createSeries,
  series,
  timeScale,
  pan,
  subscribe,
  ModifierKey,
  zoom,
  type Plot,
  type PlotConfig,
  type ZoomHandle,
} from '../../src/index.js'

const plots: Plot[] = []

async function frame() {
  await new Promise(requestAnimationFrame)
  await new Promise(requestAnimationFrame)
}

afterEach(() => {
  for (const plot of plots.splice(0)) {
    const host = plot.element.parentElement
    plot.destroy()
    host?.remove()
  }
})

async function setup(interaction: ZoomHandle, config: PlotConfig = {}) {
  const host = document.createElement('div')
  document.body.append(host)
  const plot = createPlot(host, {
    width: 400,
    height: 300,
    margins: { top: 20, right: 20, bottom: 20, left: 20 },
    directions: { x: 'x', y: 'y' },
    scales: { x: linearScale({ domain: [0, 360] }), y: linearScale() },
    marks: [line({ x: 'x', y: 'y', xValues: [0, 360], yValues: [0, 260] })],
    plugins: [interaction],
    ...config,
  })
  plots.push(plot)
  await frame()
  return plot
}

const at = (plot: Plot, x: number, y: number) => {
  const { left, top } = plot.element.getBoundingClientRect()
  return { clientX: left + x, clientY: top + y, button: 0, cancelable: true, bubbles: true }
}

async function drag(plot: Plot, from: [number, number], to: [number, number], ctrlKey = false) {
  const send = (type: string, [x, y]: [number, number]) =>
    plot.element.dispatchEvent(
      new PointerEvent(type, { ...at(plot, x, y), pointerId: 1, isPrimary: true, ctrlKey }),
    )
  send('pointerdown', from)
  send('pointermove', to)
  send('pointerup', to)
  await frame()
}

async function wheel(plot: Plot) {
  plot.element.dispatchEvent(new WheelEvent('wheel', { ...at(plot, 200, 150), deltaY: -100 }))
  await frame()
}

async function doubleClick(plot: Plot) {
  plot.element.dispatchEvent(new MouseEvent('dblclick', at(plot, 200, 150)))
  await frame()
}

describe('zoom state', () => {
  test('is reactive for box zoom, and reset() goes back to the initial domains', async () => {
    const interaction = zoom({ mode: 'x' })
    expect(interaction.state.get()).toEqual({ zoomed: false, zoomedScales: [], domains: {} })
    expect(() => interaction.reset()).not.toThrow()
    const plot = await setup(interaction)
    const listener = vi.fn()
    const stop = subscribe(interaction.state, listener)
    expect(interaction.state.get()).toEqual({
      zoomed: false,
      zoomedScales: [],
      domains: { x: [0, 360], y: [0, 260] },
    })
    await drag(plot, [100, 100], [300, 100])
    expect(listener).toHaveBeenCalledTimes(1)
    const state = interaction.state.get()
    expect(state).toMatchObject({ zoomed: true, zoomedScales: ['x'] })
    expect(state.domains.x).toEqual([expect.closeTo(80, 8), expect.closeTo(280, 8)])

    interaction.reset()
    await frame()
    expect(interaction.state.get()).toMatchObject({
      zoomed: false,
      domains: { x: [0, 360], y: [0, 260] },
    })
    // The box zoom held the y domain; it follows the data again.
    plot.update({ marks: [line({ x: 'x', y: 'y', xValues: [0, 360], yValues: [0, 500] })] })
    await frame()
    expect(interaction.state.get().domains.y).toEqual([0, 500])
    stop()
  })

  test('follows the wheel, panning and a double click', async () => {
    const interaction = zoom({ mode: 'x', wheel: 'x' })
    const plot = await setup(interaction, {
      plugins: [interaction, pan({ mode: 'xy', modifier: ModifierKey.Ctrl })],
    })
    await wheel(plot)
    expect(interaction.state.get().zoomedScales).toEqual(['x'])
    await doubleClick(plot)
    expect(interaction.state.get().zoomed).toBe(false)

    await drag(plot, [100, 100], [150, 150], true)
    expect(interaction.state.get().zoomedScales).toEqual(['x', 'y'])
    // A double click resets the axes of the mode, reset() everything that was changed.
    await doubleClick(plot)
    expect(interaction.state.get().zoomedScales).toEqual(['y'])
    interaction.reset()
    expect(interaction.state.get()).toMatchObject({
      zoomed: false,
      domains: { x: [0, 360], y: [0, 260] },
    })
  })

  test('is not zoomed by a domain from the application, nor reset by an echo', async () => {
    const interaction = zoom({ mode: 'x' })
    const plot = await setup(interaction)
    const { scale } = plot.scales.x
    scale.update({ domain: [10, 20] })
    expect(interaction.state.get()).toMatchObject({ zoomed: false, domains: { x: [10, 20] } })
    await drag(plot, [100, 100], [300, 100])
    scale.update({ domain: scale.domain.get() })
    expect(interaction.state.get().zoomed).toBe(true)
    scale.update({ domain: [30, 40] })
    expect(interaction.state.get().zoomed).toBe(false)
    interaction.reset()
    expect(scale.domain.get()).toEqual([30, 40])
  })

  test.each(['another domain', 'no domain', 'a double click'])(
    'lets the other axis follow its data again after %s',
    async (change) => {
      const interaction = zoom({ mode: 'x' })
      const plot = await setup(interaction)
      const { scale } = plot.scales.x
      const data = (top: number) => ({
        marks: [line({ x: 'x', y: 'y', xValues: [0, 360], yValues: [0, top] })],
      })
      await drag(plot, [100, 100], [300, 100])
      plot.update(data(500))
      await frame()
      expect(interaction.state.get().domains.y).toEqual([0, 260])
      if (change === 'another domain') scale.update({ domain: [0, 180] })
      else if (change === 'no domain') scale.update({ domain: undefined })
      else await doubleClick(plot)
      await frame()
      expect(interaction.state.get()).toMatchObject({ zoomed: false, domains: { y: [0, 500] } })
      plot.update(data(600))
      await frame()
      expect(interaction.state.get().domains.y).toEqual([0, 600])
    },
  )

  test('counts an axis that is still held as zoomed, and releases it with reset()', async () => {
    const interaction = zoom({ mode: 'x' })
    const plot = await setup(interaction)
    const { y } = plot.options.get().resolved.scales
    await drag(plot, [100, 100], [300, 100])
    plot.update({
      scales: { x: linearScale({ domain: [0, 360] }), y },
      marks: [line({ x: 'x', y: 'y', xValues: [0, 360], yValues: [0, 500] })],
    })
    await frame()
    expect(interaction.state.get()).toMatchObject({
      zoomed: true,
      zoomedScales: ['y'],
      domains: { x: [0, 360], y: [0, 260] },
    })
    interaction.reset()
    await frame()
    expect(interaction.state.get()).toMatchObject({ zoomed: false, domains: { y: [0, 500] } })
  })

  test('holds an axis for as long as one of the zoomed scales is', async () => {
    const interaction = zoom({ mode: 'x' })
    const scales = {
      x: linearScale({ domain: [0, 360] }),
      x2: linearScale({ domain: [0, 100] }),
      y: linearScale(),
    }
    const plot = await setup(interaction, { directions: { x: 'x', x2: 'x', y: 'y' }, scales })
    await drag(plot, [100, 100], [300, 100])
    plot.update({ marks: [line({ x: 'x', y: 'y', xValues: [0, 360], yValues: [0, 500] })] })
    scales.x.update({ domain: [0, 180] })
    expect(interaction.state.get()).toMatchObject({
      zoomedScales: ['x2'],
      domains: { y: [0, 260] },
    })
    scales.x2.update({ domain: [0, 50] })
    expect(interaction.state.get()).toMatchObject({ zoomed: false, domains: { y: [0, 500] } })
  })

  test('resumes a live time axis that the box zoom of another axis paused', async () => {
    const interaction = zoom({ mode: 'y' })
    const data = createSeries({ x: [1000, 2000], y: [0, 10] })
    const x = timeScale({ follow: { window: 1000 } })
    const y = linearScale({ domain: [0, 10] })
    const plot = await setup(interaction, {
      scales: { x, y },
      marks: [series(data, { x: 'x', y: 'y' })],
    })
    await drag(plot, [100, 100], [100, 200])
    data.append({ x: [3000], y: [5] })
    expect(x.domain.get()).toEqual([1000, 2000])
    y.update({ domain: [0, 20] })
    expect(x.following.get()).toBe(true)
    expect(x.domain.get()).toEqual([2000, 3000])
  })

  test.each(['reset()', 'a double click'])(
    'keeps a held axis free when its domain is written back, until %s',
    async (way) => {
      const interaction = zoom({ mode: 'x' })
      const plot = await setup(interaction)
      await drag(plot, [100, 100], [300, 100])
      for (const [name, domain] of Object.entries(interaction.state.get().domains)) {
        plot.scales[name].scale.update({ domain })
      }
      plot.update({ marks: [line({ x: 'x', y: 'y', xValues: [0, 360], yValues: [0, 500] })] })
      await frame()
      expect(interaction.state.get()).toMatchObject({ zoomed: true, domains: { y: [0, 260] } })
      if (way === 'reset()') interaction.reset()
      else await doubleClick(plot)
      expect(interaction.state.get()).toMatchObject({ zoomed: false, domains: { y: [0, 500] } })
      expect(plot.scales.y.scale.options.get().explicit.domain).toBeUndefined()
    },
  )

  test('fixes a held axis when the application sets another domain or a policy with it', async () => {
    const interaction = zoom({ mode: 'x' })
    const plot = await setup(interaction)
    const { scale } = plot.scales.y
    for (const patch of [{ domain: [0, 100] }, { domain: [0, 260], autoscale: 'data' }] as const) {
      scale.update({ domain: undefined })
      await drag(plot, [100, 100], [300, 100])
      scale.update(patch)
      interaction.reset()
      expect(scale.options.get().explicit.domain).toEqual(patch.domain)
    }
  })

  test('resumes a held live time axis after its domain came back as whole ms', async () => {
    const interaction = zoom({ mode: 'y' })
    const data = createSeries({ x: [1000.4, 2000.4], y: [0, 10] })
    const x = timeScale({ follow: { window: 1000 } })
    const plot = await setup(interaction, {
      scales: { x, y: linearScale({ domain: [0, 10] }) },
      marks: [series(data, { x: 'x', y: 'y' })],
    })
    await drag(plot, [100, 100], [100, 200])
    x.update({ domain: [1000, 2000] })
    data.append({ x: [3000], y: [5] })
    interaction.reset()
    expect(x.following.get()).toBe(true)
    expect(x.domain.get()).toEqual([2000, 3000])
  })

  test('holds a shared live axis until no linked plot is zoomed', async () => {
    const data = createSeries({ x: [1000, 2000], y: [0, 10] })
    const x = timeScale({ follow: { window: 1000 } })
    const link = async () => {
      const interaction = zoom({ mode: 'y' })
      const plot = await setup(interaction, {
        scales: { x, y: linearScale({ domain: [0, 10] }) },
        marks: [series(data, { x: 'x', y: 'y' })],
      })
      return { interaction, plot }
    }
    const first = await link()
    const second = await link()
    const zoomBoth = async () => {
      await drag(first.plot, [100, 100], [100, 200])
      await drag(second.plot, [100, 100], [100, 200])
    }
    await zoomBoth()
    // The plot that zoomed first is still zoomed, so its hold counts as well.
    await doubleClick(second.plot)
    expect(x.following.get()).toBe(false)
    await doubleClick(first.plot)
    expect(x.following.get()).toBe(true)

    await zoomBoth()
    first.interaction.reset()
    expect(x.following.get()).toBe(true)
    expect(first.interaction.state.get().zoomed).toBe(false)
    expect(second.interaction.state.get().zoomedScales).toEqual(['y'])

    await zoomBoth()
    first.plot.destroy()
    await doubleClick(second.plot)
    expect(x.following.get()).toBe(true)
  })

  test('reset() returns to the domain that the application set last', async () => {
    const interaction = zoom({ mode: 'x' })
    const plot = await setup(interaction)
    const { scale } = plot.scales.x
    scale.update({ domain: [10, 20] })
    await drag(plot, [100, 100], [300, 100])
    interaction.reset()
    expect(scale.domain.get()).toEqual([10, 20])
    scale.update({ domain: undefined })
    await drag(plot, [100, 100], [300, 100])
    interaction.reset()
    expect(scale.domain.get()).toEqual([0, 360])
    // A double click keeps its meaning: the domain at installation.
    scale.update({ domain: [10, 20] })
    await drag(plot, [100, 100], [300, 100])
    await doubleClick(plot)
    expect(scale.domain.get()).toEqual([0, 360])
  })

  test('stays zoomed when a time domain comes back in whole milliseconds', async () => {
    const interaction = zoom({ mode: 'x' })
    const start = Date.UTC(2030, 0, 1)
    const x = timeScale({ domain: [start, start + 3_600_001] })
    const plot = await setup(interaction, {
      scales: { x, y: linearScale() },
      marks: [line({ x: 'x', y: 'y', xValues: [start, start + 3_600_001], yValues: [0, 260] })],
    })
    await drag(plot, [101, 100], [298, 100])
    const zoomed = x.domain.get().map(Number) as [number, number]
    const stored = zoomed.map((time) => new Date(time).getTime()) as [number, number]
    expect(stored).not.toEqual(zoomed)
    x.update({ domain: stored })
    expect(interaction.state.get().zoomed).toBe(true)
    interaction.reset()
    expect(x.domain.get()).toEqual([start, start + 3_600_001])
    await drag(plot, [101, 100], [298, 100])
    x.update({ domain: [stored[0] + 2, stored[1]] })
    expect(interaction.state.get().zoomed).toBe(false)
  })

  test('with reset: toggle, reset() never zooms in but a double click still can', async () => {
    const interaction = zoom({ mode: 'x', reset: 'toggle' })
    const plot = await setup(interaction)
    await drag(plot, [100, 100], [300, 100])
    const zoomedDomain = interaction.state.get().domains.x
    interaction.reset()
    interaction.reset()
    await frame()
    expect(interaction.state.get()).toMatchObject({ zoomed: false, domains: { x: [0, 360] } })
    await doubleClick(plot)
    expect(interaction.state.get()).toMatchObject({ zoomed: true, domains: { x: zoomedDomain } })
    await doubleClick(plot)
    expect(interaction.state.get().zoomed).toBe(false)
  })

  test('covers plots that share the handle or a scale, until they are gone', async () => {
    const interaction = zoom({ mode: 'x' })
    const x = linearScale({ domain: [0, 360] })
    const first = await setup(interaction, { scales: { x, y: linearScale() } })
    const second = await setup(interaction, { scales: { x, y: linearScale() } })
    const other = zoom({ mode: 'x' })
    await setup(other, { scales: { x, y: linearScale() } })
    await drag(first, [100, 100], [300, 100])
    expect(interaction.state.get().zoomed).toBe(true)
    expect(other.state.get().zoomed).toBe(true)
    first.update({ plugins: [] })
    expect(interaction.state.get().zoomed).toBe(true)
    interaction.reset()
    expect(x.domain.get()).toEqual([0, 360])
    expect(other.state.get().zoomed).toBe(false)
    second.update({ plugins: [] })
    expect(interaction.state.get().domains).toEqual({})
  })
})
