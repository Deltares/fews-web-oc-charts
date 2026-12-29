import { afterEach, describe, expect, test, vi } from 'vite-plus/test'
import {
  createPlot,
  linearScale,
  logScale,
  pan,
  subscribe,
  timeScale,
  zoom,
  type Plot,
  type ScaleHandle,
} from '../../src/index.js'

const day = 86_400_000
const plots: Plot[] = []
const hosts: HTMLElement[] = []

afterEach(() => {
  for (const plot of plots.splice(0)) plot.destroy()
  for (const host of hosts.splice(0)) host.remove()
})

const nextFrame = () => new Promise(requestAnimationFrame)

async function mount(scale: ScaleHandle, reset: 'full' | 'initial' | 'toggle' = 'full') {
  const host = document.createElement('div')
  host.style.cssText = 'width:400px;height:200px'
  document.body.append(host)
  hosts.push(host)
  const navigation = zoom({ mode: 'x', reset })
  const plot = createPlot(host, {
    scales: { t: scale },
    directions: { t: 'x' },
    plugins: [navigation, pan({ mode: 'x' })],
  })
  plots.push(plot)
  await vi.waitFor(() => expect(plot.regions.get().plot.width).toBeGreaterThan(0))
  return { plot, navigation }
}

/** Drags with the mouse over a part of the plot width, in many small steps. */
async function drag(plot: Plot, part: number, steps = 40) {
  const box = plot.element.getBoundingClientRect()
  const { x, y, width, height } = plot.regions.get().plot
  const send = (type: string, fraction: number) =>
    plot.element.dispatchEvent(
      new PointerEvent(type, {
        clientX: box.x + x + width * fraction,
        clientY: box.y + y + height / 2,
        pointerId: 1,
        isPrimary: true,
        pointerType: 'mouse',
        cancelable: true,
      }),
    )
  send('pointerdown', 0.5)
  for (let step = 1; step <= steps; step += 1) send('pointermove', 0.5 + (part * step) / steps)
  send('pointerup', 0.5 + part)
  await nextFrame()
}

function doubleClick(plot: Plot) {
  const box = plot.element.getBoundingClientRect()
  const init = { clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 }
  plot.element.dispatchEvent(new MouseEvent('dblclick', init))
}

const near = (domain: readonly number[]) => domain.map((value) => expect.closeTo(value, 5))

describe('panning in small steps moves the domain by what the mouse moved', () => {
  test.each([
    ['nice', { nice: true }, [0, 100], [20, 120]],
    ['padding', { padding: 0.05 }, [-5, 105], [17, 127]],
    ['includeZero', { includeZero: true }, [0, 100], [20, 120]],
    ['symmetric', { symmetric: true }, [-100, 100], [-60, 140]],
  ])('with %s', async (_name, options, full, moved) => {
    const scale = linearScale({ domain: [0, 100], ...options })
    const { plot, navigation } = await mount(scale)
    expect(scale.domain.get()).toEqual(near(full))
    await drag(plot, -0.2)
    expect(scale.domain.get()).toEqual(near(moved))
    await drag(plot, 0.2)
    expect(scale.domain.get()).toEqual(near(full))
    await drag(plot, -0.2)
    navigation.reset()
    // Without data and without a domain of the application.
    expect(scale.options.get().explicit.domain).toBeUndefined()
    expect(navigation.state.get().zoomed).toBe(false)
  })

  test('on time and log scales', async () => {
    const time = timeScale({ domain: [0, 10 * day], nice: true })
    await drag((await mount(time)).plot, -0.2)
    expect(time.domain.get().map((value) => value / day)).toEqual(near([2, 12]))
    const log = logScale({ domain: [2, 5000], nice: true })
    expect(log.domain.get()).toEqual([1, 10_000])
    await drag((await mount(log)).plot, -0.25)
    expect(log.domain.get().map(Math.log10)).toEqual(near([1, 5]))
  })
})

describe('the domain of a pan', () => {
  test('goes back to the rounded or padded domain with a reset', async () => {
    const scale = linearScale({ domain: [3, 97], nice: true })
    const { plot, navigation } = await mount(scale, 'initial')
    expect(scale.domain.get()).toEqual([0, 100])
    await drag(plot, -0.03)
    expect(scale.domain.get()).toEqual(near([3, 103]))
    navigation.reset()
    expect(scale.domain.get()).toEqual([0, 100])
    await drag(plot, -0.03)
    doubleClick(plot)
    expect(scale.domain.get()).toEqual([0, 100])
  })

  test('comes back as it was when a reset is toggled', async () => {
    const scale = linearScale({ domain: [0, 100], padding: 0.05 })
    const { plot } = await mount(scale, 'toggle')
    await drag(plot, -0.2)
    const moved = scale.domain.get()
    doubleClick(plot)
    doubleClick(plot)
    expect(scale.domain.get()).toEqual(moved)
  })

  test('is written back by a listener to the options without a loop', async () => {
    const scale = linearScale({ domain: [3, 97], nice: true })
    const { plot } = await mount(scale)
    let calls = 0
    const stop = subscribe(scale.options, ({ explicit }) => {
      calls += 1
      scale.update({ domain: explicit.domain })
    })
    await drag(plot, -0.2)
    for (let frame = 0; frame < 5; frame += 1) await nextFrame()
    const settled = calls
    for (let frame = 0; frame < 20; frame += 1) await nextFrame()
    stop()
    expect(settled).toBeGreaterThan(0)
    expect(calls).toBe(settled)
    expect(scale.domain.get()).toEqual(near([20, 120]))
  })

  test('is still a pan in a linked plot when the first one writes it back', async () => {
    const scale = linearScale({ domain: [3, 97], nice: true })
    const { plot } = await mount(scale)
    const { plot: linked } = await mount(scale)
    const seen: string[] = []
    plot.on('domainchange', ({ handle, domain }) => handle.update({ domain }))
    linked.on('domainchange', ({ source }) => seen.push(source))
    await drag(plot, -0.2)
    await nextFrame()
    expect(new Set(seen)).toEqual(new Set(['pan']))
  })

  test.each([
    ['includeZero', { includeZero: true }, [0, 151]],
    ['symmetric', { symmetric: true }, [-151, 151]],
    ['padding', { padding: 0.1 }, [41, 161]],
    ['nice', { nice: true }, [50, 160]],
  ] as const)('follows a change of %s at once', async (_name, options, expected) => {
    const scale = linearScale({ domain: [0, 100] })
    const { plot } = await mount(scale)
    await drag(plot, -0.51)
    // The same options again change nothing.
    const panned = scale.domain.get()
    scale.update({ nice: false, padding: 0, includeZero: false, symmetric: false })
    expect(scale.domain.get()).toEqual(panned)
    scale.update(options)
    expect(scale.domain.get()).toEqual(near(expected))
  })

  test('stays when the application writes it back, and ends with another domain', async () => {
    const scale = timeScale({ domain: [0, 10 * day], nice: true })
    const { plot } = await mount(scale)
    await drag(plot, -0.234)
    const [start, end] = scale.domain.get()
    scale.update({ domain: [start, end] })
    expect(scale.domain.get()).toEqual([start, end])
    // A trip through Date loses the fraction of a millisecond.
    const dates = [Math.trunc(start), Math.trunc(end)] as const
    scale.update({ domain: dates })
    expect(scale.domain.get()).toEqual(dates)
    scale.update({ domain: [2.4 * day, 7.6 * day] })
    expect(scale.domain.get()).toEqual([2 * day, 8 * day])
  })
})
