import { afterEach, describe, expect, test, vi } from 'vite-plus/test'
import {
  createPlot,
  line,
  linearScale,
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
