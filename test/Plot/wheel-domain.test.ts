import { afterEach, describe, expect, test, vi } from 'vite-plus/test'
import {
  createPlot,
  linearScale,
  logScale,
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

async function mount(scale: ScaleHandle, reset: 'full' | 'initial' | 'toggle' = 'initial') {
  const host = document.createElement('div')
  host.style.cssText = 'width:400px;height:200px'
  document.body.append(host)
  hosts.push(host)
  const navigation = zoom({ mode: 'x', wheel: 'x', reset })
  const plot = createPlot(host, {
    scales: { s: scale },
    directions: { s: 'x' },
    plugins: [navigation],
  })
  plots.push(plot)
  await vi.waitFor(() => expect(plot.regions.get().plot.width).toBeGreaterThan(0))
  return { plot, navigation }
}

/** A place in the plot, as a fraction of its width. */
function at(plot: Plot, fraction: number) {
  const box = plot.element.getBoundingClientRect()
  const { x, y, width, height } = plot.regions.get().plot
  return { clientX: box.x + x + width * fraction, clientY: box.y + y + height / 2 }
}

const steps = 30
/** The part of the range that is left after all steps in. */
const left = Math.exp(-0.02 * steps)

/**
 * Turns the wheel in many small steps, like a trackpad does. Returns the fraction of the width where
 * that was, as a wheel event has whole pixels.
 */
function wheel(plot: Plot, direction: 'in' | 'out', fraction: number) {
  const deltaY = direction === 'in' ? -10 : 10
  const box = plot.element.getBoundingClientRect()
  const { x, width } = plot.regions.get().plot
  for (let step = 0; step < steps; step += 1) {
    plot.element.dispatchEvent(
      new WheelEvent('wheel', { ...at(plot, fraction), deltaY, cancelable: true }),
    )
  }
  const { clientX } = new WheelEvent('wheel', at(plot, fraction))
  return (clientX - box.x - x) / width
}

/** The domain after all steps in, with the value at a fraction of the domain in its place. */
function zoomedIn([low, high]: readonly number[], fraction: number) {
  const anchor = low + (high - low) * fraction
  return [anchor + (low - anchor) * left, anchor + (high - anchor) * left]
}

const near = (domain: readonly number[]) => domain.map((value) => expect.closeTo(value, 5))

describe('the wheel zooms by the same amount in many small steps', () => {
  const cases: [string, ScaleHandle, number[]][] = [
    ['nice', linearScale({ domain: [3, 97], nice: true }), [0, 100]],
    ['padding', linearScale({ domain: [0, 100], padding: 0.05 }), [-5, 105]],
    ['nice and padding', linearScale({ domain: [0, 95], nice: true, padding: 0.05 }), [-10, 100]],
  ]

  test.each(cases)('with %s', async (_name, scale, full) => {
    const { plot, navigation } = await mount(scale)
    expect(scale.domain.get()).toEqual(near(full))
    const fraction = wheel(plot, 'in', 0.3)
    expect(scale.domain.get()).toEqual(near(zoomedIn(full, fraction)))
    wheel(plot, 'out', 0.3)
    expect(scale.domain.get()).toEqual(near(full))
    wheel(plot, 'out', 0.3)
    expect(navigation.state.get().zoomed).toBe(true)
    navigation.reset()
    expect(scale.domain.get()).toEqual(near(full))
    expect(navigation.state.get().zoomed).toBe(false)
  })

  test.each([
    ['includeZero', { domain: [40, 100], includeZero: true }, [0, 100]],
    ['symmetric', { domain: [-20, 100], symmetric: true }, [-100, 100]],
    [
      'includeZero, nice and padding',
      { domain: [40, 95], includeZero: true, nice: true, padding: 0.05 },
      [-10, 100],
    ],
  ] as const)('and keeps zero in place with %s', async (_name, options, full) => {
    const scale = linearScale(options)
    const { plot, navigation } = await mount(scale)
    expect(scale.domain.get()).toEqual(full)
    /** What a step does to a domain, with zero in it or in its middle. */
    const step = ([low, high]: readonly number[], fraction: number, factor: number) => {
      const anchor = low + (high - low) * fraction
      const next = [anchor + (low - anchor) * factor, anchor + (high - anchor) * factor]
      const end = Math.max(...next.map(Math.abs))
      return 'symmetric' in options ? [-end, end] : [Math.min(next[0], 0), Math.max(next[1], 0)]
    }
    let expected: readonly number[] = full
    const fraction = wheel(plot, 'in', 0.8)
    for (let index = 0; index < steps; index += 1) {
      expected = step(expected, fraction, Math.exp(-0.02))
    }
    expect(scale.domain.get()).toEqual(near(expected))
    expect(expected[1]).toBeLessThan(95)
    // One larger step.
    plot.element.dispatchEvent(
      new WheelEvent('wheel', { ...at(plot, 0.8), deltaY: -240, cancelable: true }),
    )
    expect(scale.domain.get()).toEqual(near(step(expected, fraction, Math.exp(-0.48))))
    navigation.reset()
    expect(scale.domain.get()).toEqual(full)
  })

  test('on a time scale with nice', async () => {
    const scale = timeScale({ domain: [0.2 * day, 9.7 * day], nice: true })
    const { plot, navigation } = await mount(scale)
    const inDays = () => scale.domain.get().map((value) => value / day)
    expect(inDays()).toEqual([0, 10])
    const fraction = wheel(plot, 'in', 0.6)
    expect(inDays()).toEqual(near(zoomedIn([0, 10], fraction)))
    wheel(plot, 'out', 0.6)
    expect(inDays()).toEqual(near([0, 10]))
    wheel(plot, 'in', 0.6)
    navigation.reset()
    expect(inDays()).toEqual([0, 10])
  })

  test.each([
    ['nice', { domain: [2, 5000], nice: true }, [0, 4]],
    ['padding', { domain: [1, 10_000], padding: 0.05 }, [-0.2, 4.2]],
  ] as const)('on a log scale with %s', async (_name, options, full) => {
    const scale = logScale(options)
    const { plot, navigation } = await mount(scale)
    const powers = () => scale.domain.get().map(Math.log10)
    expect(powers()).toEqual(near(full))
    const fraction = wheel(plot, 'in', 0.25)
    expect(powers()).toEqual(near(zoomedIn(full, fraction)))
    wheel(plot, 'out', 0.25)
    expect(powers()).toEqual(near(full))
    wheel(plot, 'in', 0.25)
    navigation.reset()
    expect(powers()).toEqual(near(full))
  })

  test.each([
    ['nice', { domain: [3, 97], nice: true }, [0, 100]],
    ['padding', { domain: [0, 100], padding: 0.05 }, [-5, 105]],
  ] as const)('on a reversed scale with %s', async (_name, options, full) => {
    const scale = linearScale({ ...options, reverse: true })
    const { plot, navigation } = await mount(scale)
    const fraction = wheel(plot, 'in', 0.2)
    // The high values are on the left.
    expect(scale.domain.get()).toEqual(near(zoomedIn(full, 1 - fraction)))
    wheel(plot, 'out', 0.2)
    expect(scale.domain.get()).toEqual(near(full))
    wheel(plot, 'in', 0.2)
    navigation.reset()
    expect(scale.domain.get()).toEqual(near(full))
  })
})

test('a double click goes back to the padded domain, and to the exact zoom', async () => {
  const scale = linearScale({ defaultDomain: [0, 100], padding: 0.05 })
  const { plot } = await mount(scale, 'toggle')
  const doubleClick = () => plot.element.dispatchEvent(new MouseEvent('dblclick', at(plot, 0.5)))
  wheel(plot, 'in', 0.3)
  const zoomed = scale.domain.get()
  doubleClick()
  expect(scale.domain.get()).toEqual(near([-5, 105]))
  doubleClick()
  expect(scale.domain.get()).toEqual(zoomed)
})

test('a box zoom still rounds its result', async () => {
  const scale = linearScale({ domain: [0, 100], nice: true })
  const { plot } = await mount(scale)
  const send = (type: string, fraction: number) =>
    plot.element.dispatchEvent(
      new PointerEvent(type, {
        ...at(plot, fraction),
        pointerId: 1,
        isPrimary: true,
        pointerType: 'mouse',
        cancelable: true,
      }),
    )
  send('pointerdown', 0.213)
  send('pointermove', 0.587)
  send('pointerup', 0.587)
  expect(scale.domain.get()).toEqual([20, 60])
})
