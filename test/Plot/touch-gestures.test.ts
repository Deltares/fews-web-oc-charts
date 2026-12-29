import { cdp } from 'vite-plus/test/browser'
import { afterEach, describe, expect, test, vi } from 'vite-plus/test'
import { withSource } from '../../src/core/runtime.js'
import {
  axis,
  bandScale,
  brush,
  createPlot,
  crosshair,
  crossSectionSelect,
  line,
  linearScale,
  logScale,
  ModifierKey,
  pan,
  sharedPointer,
  subscribe,
  timeScale,
  tooltip,
  touchGestures,
  zoom,
  type DomainChangeDetail,
  type Plot,
  type PlotConfig,
  type PlotPointer,
  type ScaleHandle,
} from '../../src/index.js'

interface Finger {
  readonly x: number
  readonly y: number
  readonly id?: number
}
type TouchType = 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel'

interface InputSession {
  send(method: string, parameters: object): Promise<unknown>
}

const plots: Plot[] = []
const hosts: HTMLElement[] = []
const session = cdp() as unknown as InputSession

async function frames() {
  for (let index = 0; index < 3; index += 1) await new Promise(requestAnimationFrame)
}

/** Client coordinates in the page of the test runner, which shows the tests in a frame. */
function toPage({ x, y }: Finger) {
  const frame = window.frameElement?.getBoundingClientRect()
  const scale = frame ? frame.width / window.innerWidth : 1
  return { x: (frame?.x ?? 0) + x * scale, y: (frame?.y ?? 0) + y * scale }
}

/** Real input of the browser: it also decides on scrolling, zooming and double clicks. */
async function touch(type: TouchType, ...fingers: readonly Finger[]) {
  await session.send('Input.dispatchTouchEvent', {
    type,
    touchPoints: fingers.map((finger) => ({ ...toPage(finger), id: finger.id ?? 0 })),
  })
}

async function mouse(type: 'mouseMoved' | 'mousePressed' | 'mouseReleased', at: Finger) {
  const button = type === 'mouseMoved' ? {} : { button: 'left', clickCount: 1 }
  await session.send('Input.dispatchMouseEvent', { type, ...toPage(at), ...button })
}

async function slide(from: Finger, to: Finger, steps = 8) {
  for (let step = 1; step <= steps; step += 1) {
    const part = step / steps
    await touch('touchMove', {
      x: from.x + (to.x - from.x) * part,
      y: from.y + (to.y - from.y) * part,
    })
  }
}

async function drag(from: Finger, to: Finger) {
  await touch('touchStart', from)
  await slide(from, to)
  await touch('touchEnd')
  await frames()
}

async function tap(at: Finger) {
  await touch('touchStart', at)
  await touch('touchEnd')
  await frames()
}

/** Two fingers that move from one pair of places to another. */
async function pinch(from: readonly [Finger, Finger], to: readonly [Finger, Finger], steps = 8) {
  const pair = (part: number) =>
    from.map((finger, id) => ({
      x: finger.x + (to[id].x - finger.x) * part,
      y: finger.y + (to[id].y - finger.y) * part,
      id,
    }))
  await touch('touchStart', pair(0)[0])
  await touch('touchStart', ...pair(0))
  for (let step = 1; step <= steps; step += 1) await touch('touchMove', ...pair(step / steps))
}

async function mount(config: PlotConfig, { width = 380, height = 260 } = {}) {
  const host = document.createElement('div')
  host.style.cssText = `width:${width}px;height:${height}px`
  document.body.append(host)
  hosts.push(host)
  const plot = createPlot(host, config)
  plots.push(plot)
  await vi.waitFor(() => expect(plot.regions.get().plot.width).toBeGreaterThan(0))
  await frames()
  return plot
}

const day = 86_400_000
const xValues = Float64Array.from({ length: 11 }, (_, index) => index * day)
const yValues = [1, 2, 4, 8, 6, 5, 4, 3, 2, 2, 1]
const flow = () => line({ id: 'flow', x: 't', y: 'q', xValues, yValues })
const axes = () => [axis('t', { position: 'bottom' }), axis('q', { position: 'left' })]

async function timeChart(config: PlotConfig = {}) {
  const t = timeScale({ domain: [0, 10 * day] })
  const q = linearScale({ domain: [0, 10] })
  const gestures = touchGestures()
  const plot = await mount({
    scales: { t, q },
    axes: axes(),
    marks: [flow()],
    ...config,
    plugins: [gestures, zoom({ mode: 'auto' }), pan({ mode: 'x' }), ...(config.plugins ?? [])],
  })
  return { plot, t: plot.scales.t.scale, q: plot.scales.q.scale, gestures }
}

/** A client position at a fraction of the plot, with an offset in pixels. */
function at(plot: Plot, fx: number, fy: number, dx = 0, dy = 0): Finger {
  const box = plot.element.getBoundingClientRect()
  const { x, y, width, height } = plot.regions.get().plot
  return { x: box.x + x + width * fx + dx, y: box.y + y + height * fy + dy }
}

const days = (scale: ScaleHandle) => scale.domain.get().map((value) => Number(value) / day)
const guide = (plot: Plot) => plot.element.querySelector('[data-layer="crosshair"]')!
const hasGuide = (plot: Plot) => guide(plot).getAttribute('display') !== 'none'

afterEach(async () => {
  await touch('touchCancel').catch(() => undefined)
  for (const plot of plots.splice(0)) plot.destroy()
  for (const host of hosts.splice(0)) host.remove()
  document.body.style.height = ''
  window.scrollTo(0, 0)
  await mouse('mouseMoved', { x: 1, y: 890 })
})

function sources(plot: Plot) {
  const seen: DomainChangeDetail[] = []
  plot.on('domainchange', (detail) => seen.push(detail))
  return (scale: string) => [
    ...new Set(seen.filter((detail) => detail.scale === scale).map(({ source }) => source)),
  ]
}

describe('reading with one finger', () => {
  test('a tap places a line that stays, and a tap outside the plot removes it', async () => {
    const { plot, gestures } = await timeChart({ plugins: [crosshair({ mode: 'x' })] })
    await tap(at(plot, 0.4, 0.5))
    expect(Number(gestures.value.get()) / day).toBeCloseTo(4, 1)
    expect(plot.pointer.get()).toMatchObject({ inside: true, pinned: true })
    expect(plot.pointer.get().x.get('t')).toBe(gestures.value.get())
    expect(hasGuide(plot)).toBe(true)
    await tap(at(plot, 0, 0.5, -15))
    expect(gestures.value.get()).toBeUndefined()
    expect(plot.pointer.get()).toMatchObject({ inside: false, pinned: false })
    expect(hasGuide(plot)).toBe(false)
  })

  test('a sideways drag moves the line and draws no zoom box', async () => {
    const { plot, t, gestures } = await timeChart({ plugins: [crosshair({ mode: 'x' })] })
    const seen: PlotPointer[] = []
    subscribe(plot.pointer, (pointer) => seen.push(pointer), { immediate: true })
    seen.length = 0
    const [from, to] = [at(plot, 0.2, 0.5), at(plot, 0.7, 0.5)]
    await touch('touchStart', from)
    expect(gestures.value.get()).toBeUndefined()
    await slide(from, to)
    await frames()
    expect(Number(gestures.value.get()) / day).toBeCloseTo(7, 1)
    expect(hasGuide(plot)).toBe(true)
    expect(plot.element.querySelector('[data-zoom-selection]')!.getAttribute('display')).toBe(
      'none',
    )
    await touch('touchEnd')
    await frames()
    expect(Number(gestures.value.get()) / day).toBeCloseTo(7, 1)
    expect(seen.length).toBeGreaterThan(1)
    expect(seen.every(({ inside, pinned }) => inside && pinned)).toBe(true)
    expect(days(t)).toEqual([0, 10])
  })

  test('a drag past the edge reads the edge', async () => {
    const { plot, gestures } = await timeChart()
    await drag(at(plot, 0.8, 0.5), at(plot, 1, 0.5, 8))
    expect(gestures.value.get()).toBe(10 * day)
    expect(plot.pointer.get().inside).toBe(true)
  })

  test('up and down scrolls the page and leaves the line where it was', async () => {
    const { plot, t, gestures } = await timeChart()
    document.body.style.height = '4000px'
    await drag(at(plot, 0.5, 0.9), at(plot, 0.5, 0.1))
    await vi.waitFor(() => expect(window.scrollY).toBeGreaterThan(50))
    expect(gestures.value.get()).toBeUndefined()
    gestures.setValue(3 * day)
    window.scrollTo(0, 0)
    await frames()
    const canceled = vi.fn()
    plot.element.addEventListener('pointercancel', canceled)
    await drag(at(plot, 0.6, 0.9), at(plot, 0.6, 0.1))
    await vi.waitFor(() => expect(window.scrollY).toBeGreaterThan(50))
    expect(canceled).toHaveBeenCalled()
    expect(gestures.value.get()).toBe(3 * day)
    expect(days(t)).toEqual([0, 10])
  })

  test('a canceled drag puts the line back', async () => {
    const { plot, gestures } = await timeChart()
    await tap(at(plot, 0.3, 0.25))
    const before = plot.pointer.get()
    await touch('touchStart', at(plot, 0.5, 0.5))
    await slide(at(plot, 0.5, 0.5), at(plot, 0.8, 0.5))
    await frames()
    expect(Number(gestures.value.get()) / day).toBeCloseTo(8, 1)
    await touch('touchCancel')
    await frames()
    expect(plot.pointer.get().px).toBeCloseTo(before.px, 6)
    expect(plot.pointer.get().py).toBeCloseTo(before.py, 6)
  })

  test('holding still first opens no menu and does not end the drag', async () => {
    const { plot, gestures } = await timeChart()
    const canceled = vi.fn()
    plot.element.addEventListener('pointercancel', canceled)
    const from = at(plot, 0.2, 0.5)
    await touch('touchStart', from)
    await new Promise((resolve) => setTimeout(resolve, 900))
    await slide(from, at(plot, 0.6, 0.5))
    await touch('touchEnd')
    await frames()
    expect(canceled).not.toHaveBeenCalled()
    expect(Number(gestures.value.get()) / day).toBeCloseTo(6, 1)
  })

  test('two quick taps read twice and do not reset the zoom', async () => {
    const { plot, t, gestures } = await timeChart()
    const doubleClicks = vi.fn()
    plot.element.addEventListener('dblclick', doubleClicks)
    t.domain.set([2 * day, 4 * day])
    await frames()
    await tap(at(plot, 0.5, 0.5))
    await tap(at(plot, 0.5, 0.5))
    // The event of the browser, as a mouse gives it too.
    const { x, y } = at(plot, 0.5, 0.5)
    plot.element.dispatchEvent(
      new MouseEvent('dblclick', { clientX: x, clientY: y, button: 0, bubbles: true }),
    )
    await frames()
    expect(doubleClicks).toHaveBeenCalled()
    expect(days(t)).toEqual([2, 4])
    expect(Number(gestures.value.get()) / day).toBeCloseTo(3, 1)
  })

  test('takes the category of a band scale, also at its axis', async () => {
    const gestures = touchGestures()
    const plot = await mount({
      scales: { t: bandScale({ domain: ['a', 'b', 'c'] }), q: linearScale({ domain: [0, 1] }) },
      axes: axes(),
      plugins: [gestures],
    })
    await tap(at(plot, 0.5, 0.5))
    expect(gestures.value.get()).toBe('b')
    expect(plot.pointer.get().x.get('t')).toBe('b')
    await drag(at(plot, 0.5, 1, 0, -5), at(plot, 0.9, 1, 0, -5))
    expect(gestures.value.get()).toBe('c')
    gestures.setValue('nowhere')
    await frames()
    expect(plot.pointer.get()).toMatchObject({ inside: false, pinned: false })
  })
})

describe('the line of the application', () => {
  test('is set and removed from code, and stays at its value', async () => {
    const { plot, t, gestures } = await timeChart({ plugins: [crosshair({ mode: 'x' })] })
    const values: unknown[] = []
    plot.subscribe(gestures.value, (value) => values.push(value))
    gestures.setValue(3 * day)
    await frames()
    const { width } = plot.regions.get().plot
    expect(plot.pointer.get()).toMatchObject({ inside: true, pinned: true })
    expect(plot.pointer.get().px).toBeCloseTo(0.3 * width, 6)
    t.domain.set([2 * day, 4 * day])
    await frames()
    expect(plot.pointer.get().px).toBeCloseTo(0.5 * width, 6)
    expect(plot.pointer.get().x.get('t')).toBe(3 * day)
    t.domain.set([5 * day, 6 * day])
    await frames()
    expect(plot.pointer.get()).toMatchObject({ inside: false, pinned: true })
    expect(hasGuide(plot)).toBe(false)
    t.domain.set([0, 10 * day])
    await frames()
    expect(plot.pointer.get()).toMatchObject({ inside: true, pinned: true })
    gestures.setValue(undefined)
    await frames()
    expect(plot.pointer.get()).toMatchObject({ inside: false, pinned: false })
    expect(values).toEqual([3 * day, undefined])
    expect(() => gestures.setValue(Number.NaN)).toThrow(/finite number/)
  })

  test('can be set before the plot exists', async () => {
    const gestures = touchGestures()
    gestures.setValue(5)
    const pointer = sharedPointer()
    const plot = await mount({
      scales: { t: linearScale({ domain: [0, 10] }) },
      directions: { t: 'x' },
      plugins: [gestures, crosshair({ mode: 'x', pointer })],
    })
    await frames()
    expect(plot.pointer.get()).toMatchObject({ inside: true, pinned: true })
    expect(pointer.state.get()).toMatchObject({ active: true, pinned: true })
  })
})

describe('moving along the axis', () => {
  test('pans the time scale and takes the line along', async () => {
    const { plot, t, gestures } = await timeChart()
    const source = sources(plot)
    gestures.setValue(5 * day)
    const { height } = plot.regions.get().axes[0]
    await drag(at(plot, 0.6, 1, 0, height / 2), at(plot, 0.4, 1, 0, height / 2))
    expect(days(t)).toEqual([expect.closeTo(2, 5), expect.closeTo(12, 5)])
    expect(source('t')).toEqual(['pan'])
    expect(source('q')).toEqual([])
    expect(gestures.value.get()).toBe(5 * day)
    expect(plot.pointer.get().px).toBeCloseTo(0.3 * plot.regions.get().plot.width, 4)
  })

  test('starts up to 16 px inside the plot, where a tap still reads', async () => {
    const { plot, t, gestures } = await timeChart()
    await drag(at(plot, 0.4, 1, 0, -15), at(plot, 0.5, 1, 0, -15))
    expect(days(t)[0]).toBeCloseTo(-1, 5)
    expect(gestures.value.get()).toBeUndefined()
    await tap(at(plot, 0.5, 1, 0, -10))
    expect(gestures.value.get()).toBeDefined()
    const domain = days(t)
    await drag(at(plot, 0.4, 1, 0, -18), at(plot, 0.5, 1, 0, -18))
    expect(days(t)).toEqual(domain)
  })

  test('has 44 px when a small axis leaves room for it', async () => {
    const { plot, t } = await timeChart({
      axisLayout: 'outside',
      margins: { top: 8, right: 8, bottom: 40, left: 8 },
    })
    await drag(at(plot, 0.4, 1, 0, 27), at(plot, 0.5, 1, 0, 27))
    expect(days(t)[0]).toBeCloseTo(-1, 5)
  })

  test('uses the margin of inset axes, and no other side', async () => {
    const { plot, t } = await timeChart({
      axisLayout: 'inset',
      title: 'Discharge',
      margins: { top: 30, right: 10, bottom: 30, left: 30 },
    })
    await drag(at(plot, 0.4, 1, 0, 25), at(plot, 0.5, 1, 0, 25))
    expect(days(t)[0]).toBeCloseTo(-1, 5)
    await drag(at(plot, 0.4, 0, 0, -10), at(plot, 0.5, 0, 0, -10))
    expect(days(t)[0]).toBeCloseTo(-1, 5)
  })
})

describe('two fingers', () => {
  test('zoom around their middle, hold the other axis and can be reset', async () => {
    const t = timeScale({ domain: [0, 10 * day] })
    const q = linearScale({ autoscale: 'visible' })
    const navigation = zoom({ mode: 'auto', reset: 'full' })
    const gestures = touchGestures()
    const plot = await mount({
      scales: { t, q },
      axes: axes(),
      marks: [flow()],
      plugins: [navigation, gestures],
    })
    const source = sources(plot)
    const values = q.domain.get()
    await pinch([at(plot, 0.6, 0.5), at(plot, 0.8, 0.5)], [at(plot, 0.5, 0.5), at(plot, 0.9, 0.5)])
    await touch('touchEnd')
    await frames()
    // The 6th and the 8th day stay under the fingers, so the span is halved.
    expect(days(t)).toEqual([expect.closeTo(3.5, 1), expect.closeTo(8.5, 1)])
    expect(source('t')).toEqual(['zoom'])
    expect(q.domain.get()).toEqual(values)
    expect(navigation.state.get()).toMatchObject({ zoomed: true, zoomedScales: ['t'] })
    navigation.reset()
    await frames()
    expect(navigation.state.get().zoomed).toBe(false)
    expect(q.domain.get()).toEqual(values)
  })

  test('that move together also move the chart', async () => {
    const { plot, t } = await timeChart()
    await pinch([at(plot, 0.3, 0.5), at(plot, 0.6, 0.5)], [at(plot, 0.5, 0.5), at(plot, 0.8, 0.5)])
    await touch('touchEnd')
    await frames()
    expect(days(t)).toEqual([expect.closeTo(-2, 1), expect.closeTo(8, 1)])
  })

  test('that only move up or down zoom nothing', async () => {
    const navigation = zoom()
    const plot = await mount({
      scales: { t: timeScale({ domain: [0, 10 * day] }) },
      plugins: [touchGestures(), navigation],
    })
    await pinch(
      [at(plot, 0.33, 0.7), at(plot, 0.71, 0.7)],
      [at(plot, 0.33, 0.37), at(plot, 0.71, 0.37)],
    )
    await touch('touchEnd')
    await frames()
    expect(navigation.state.get().zoomed).toBe(false)
  })

  test('that spread across the axis zoom nothing, and slanting keep their values', async () => {
    const { plot, t } = await timeChart()
    // Above each other, with the few pixels of noise that fingers have.
    await pinch(
      [at(plot, 0.5, 0.45, -3), at(plot, 0.5, 0.55, 3)],
      [at(plot, 0.5, 0.1, -9), at(plot, 0.5, 0.9, 9)],
      20,
    )
    await touch('touchEnd')
    await frames()
    expect(days(t)).toEqual([expect.closeTo(0, 5), expect.closeTo(10, 5)])
    await pinch(
      [at(plot, 0.4, 0.45), at(plot, 0.6, 0.55)],
      [at(plot, 0.3, 0.1), at(plot, 0.8, 0.9)],
      20,
    )
    await touch('touchEnd')
    await frames()
    // The 4th and the 6th day are still under the fingers.
    const { project } = plot.scales.t
    const { x, width } = plot.regions.get().plot
    expect((project(4 * day) - x) / width).toBeCloseTo(0.3, 2)
    expect((project(6 * day) - x) / width).toBeCloseTo(0.8, 2)
  })

  test('end reading without a jump, and the last finger does nothing', async () => {
    const { plot, t, gestures } = await timeChart()
    gestures.setValue(9 * day)
    const first = at(plot, 0.4, 0.5)
    // The second finger lands at once: the line of before stays.
    await pinch([first, at(plot, 0.6, 0.5)], [first, at(plot, 0.8, 0.5)])
    expect(gestures.value.get()).toBe(9 * day)
    await touch('touchEnd')
    await frames()
    t.domain.set([0, 10 * day])
    await frames()

    // The second finger lands while the first one reads: the line stays where it is.
    await touch('touchStart', at(plot, 0.2, 0.5))
    await slide(at(plot, 0.2, 0.5), first)
    await frames()
    const value = gestures.value.get()
    expect(Number(value) / day).toBeCloseTo(4, 1)
    const second = { ...at(plot, 0.6, 0.5), id: 1 }
    await touch('touchStart', first, second)
    await touch('touchMove', at(plot, 0.3, 0.5), { ...at(plot, 0.7, 0.5), id: 1 })
    await frames()
    expect(gestures.value.get()).toBe(value)
    expect(days(t)[0]).toBeGreaterThan(0)

    // One finger lifts; the other one moves on.
    await touch('touchEnd', { ...at(plot, 0.7, 0.5), id: 1 })
    const domain = days(t)
    for (const part of [0.6, 0.5, 0.4]) await touch('touchMove', { ...at(plot, part, 0.5), id: 1 })
    await touch('touchEnd')
    await frames()
    expect(days(t)).toEqual(domain)
    expect(gestures.value.get()).toBe(value)
    await tap(at(plot, 0.5, 0.5))
    expect(gestures.value.get()).not.toBe(value)
  })

  test('take over from moving along the axis', async () => {
    const { plot, t } = await timeChart()
    const source = sources(plot)
    const [from, to] = [at(plot, 0.5, 1, 0, 10), at(plot, 0.6, 1, 0, 10)]
    await touch('touchStart', from)
    await slide(from, to)
    await frames()
    const [start, end] = days(t)
    await touch('touchStart', to, { ...at(plot, 0.2, 0.5), id: 1 })
    await touch('touchMove', to, { ...at(plot, 0.1, 0.5), id: 1 })
    await touch('touchEnd')
    await frames()
    expect(source('t')).toEqual(['pan', 'zoom'])
    expect(days(t)[1] - days(t)[0]).toBeLessThan(end - start)
  })

  test('zoom log and reversed scales by their pixels', async () => {
    const t = logScale({ domain: [1, 10_000], reverse: true })
    const plot = await mount({
      scales: { t },
      axes: [axis('t', { position: 'bottom' })],
      plugins: [touchGestures()],
    })
    await pinch(
      [at(plot, 0.375, 0.5), at(plot, 0.625, 0.5)],
      [at(plot, 0.25, 0.5), at(plot, 0.75, 0.5)],
    )
    await touch('touchEnd')
    await frames()
    expect(t.domain.get().map(Math.log10)).toEqual([expect.closeTo(1, 1), expect.closeTo(3, 1)])
  })

  test('leave band scales and the page alone', async () => {
    const plot = await mount({
      scales: { t: bandScale({ domain: ['a', 'b'] }), q: linearScale({ domain: [0, 1] }) },
      axes: axes(),
      plugins: [touchGestures(), zoom()],
    })
    await pinch([at(plot, 0.4, 0.5), at(plot, 0.6, 0.5)], [at(plot, 0.1, 0.5), at(plot, 0.9, 0.5)])
    await touch('touchEnd')
    expect(plot.scales.t.scale.domain.get()).toEqual(['a', 'b'])
    expect(plot.scales.q.scale.domain.get()).toEqual([0, 1])
    expect(window.parent.visualViewport?.scale).toBe(1)
  })

  test('make the next double click reset, instead of zoom back in', async () => {
    const t = timeScale({ domain: [0, 10 * day] })
    const plot = await mount({
      scales: { t },
      plugins: [touchGestures(), zoom({ mode: 'x', reset: 'toggle' })],
    })
    t.domain.set([4 * day, 5 * day])
    await frames()
    const doubleClick = async () => {
      const { x, y } = at(plot, 0.5, 0.5)
      const init = { clientX: x, clientY: y, button: 0, bubbles: true, pointerType: 'mouse' }
      plot.element.dispatchEvent(new PointerEvent('pointerdown', { ...init, isPrimary: true }))
      plot.element.dispatchEvent(new PointerEvent('pointerup', { ...init, isPrimary: true }))
      plot.element.dispatchEvent(new MouseEvent('dblclick', init))
      await frames()
    }
    await doubleClick()
    const full = t.domain.get()
    await pinch([at(plot, 0.4, 0.5), at(plot, 0.6, 0.5)], [at(plot, 0.3, 0.5), at(plot, 0.7, 0.5)])
    await touch('touchEnd')
    await frames()
    expect(t.domain.get()).not.toEqual(full)
    await doubleClick()
    expect(t.domain.get()).toEqual(full)
  })
})

describe('many small steps on a rounded or padded scale', () => {
  async function chart(scale: ScaleHandle, side: 'x' | 'y' = 'x') {
    const navigation = zoom({ mode: 'auto', reset: 'initial' })
    const plot = await mount({
      scales: { s: scale },
      directions: { s: side },
      axes: [axis('s', { position: side === 'x' ? 'bottom' : 'left' })],
      plugins: [touchGestures({ axis: side }), navigation],
    })
    return { plot, navigation }
  }
  const near = (domain: readonly number[]) => domain.map((value) => expect.closeTo(value, 0))

  test.each([
    // Name, options, the full domain, after two fingers, after a drag of a fifth.
    ['nice', { domain: [10, 90], nice: true }, [10, 90], [30, 70], [38, 78]],
    ['nice that rounds', { domain: [3, 97], nice: true }, [0, 100], [25, 75], [35, 85]],
    ['padding', { domain: [0, 100], padding: 0.05 }, [-5, 105], [22.5, 77.5], [33.5, 88.5]],
    ['includeZero', { domain: [40, 100], includeZero: true }, [0, 100], [25, 75], [35, 85]],
  ] as const)('%s', async (_name, { domain, ...options }, full, zoomed, moved) => {
    const scale = linearScale({ domain, ...options })
    const { plot, navigation } = await chart(scale)
    const [middle, wide] = [
      [at(plot, 0.4, 0.5), at(plot, 0.6, 0.5)],
      [at(plot, 0.3, 0.5), at(plot, 0.7, 0.5)],
    ] as [[Finger, Finger], [Finger, Finger]]
    expect(scale.domain.get()).toEqual(near(full))
    await pinch(middle, wide, 30)
    await touch('touchEnd')
    await frames()
    expect(scale.domain.get()).toEqual(near(zoomed))
    const from = at(plot, 0.6, 1, 0, 10)
    await touch('touchStart', from)
    await slide(from, at(plot, 0.4, 1, 0, 10), 30)
    await touch('touchEnd')
    await frames()
    expect(scale.domain.get()).toEqual(near(moved))
    navigation.reset()
    expect(scale.domain.get()).toEqual(near(full))
    expect(navigation.state.get().zoomed).toBe(false)
    // Out and back in.
    await pinch(wide, middle, 30)
    await touch('touchEnd')
    await pinch(middle, wide, 30)
    await touch('touchEnd')
    await frames()
    expect(scale.domain.get()).toEqual(near(full))
  })

  test('a time axis and a depth axis with nice', async () => {
    const time = timeScale({ domain: [0, 10 * day], nice: true })
    const { plot } = await chart(time)
    const from = at(plot, 0.6, 1, 0, 10)
    await touch('touchStart', from)
    await slide(from, at(plot, 0.4, 1, 0, 10), 30)
    await touch('touchEnd')
    await frames()
    expect(days(time)).toEqual([expect.closeTo(2, 4), expect.closeTo(12, 4)])

    const depth = linearScale({ domain: [-40, 0], nice: true })
    const { plot: profile } = await chart(depth, 'y')
    await pinch(
      [at(profile, 0.5, 0.4), at(profile, 0.5, 0.6)],
      [at(profile, 0.5, 0.3), at(profile, 0.5, 0.7)],
      30,
    )
    await touch('touchEnd')
    await frames()
    expect(depth.domain.get()).toEqual(near([-30, -10]))
    const label = at(profile, 0, 0.3, -8)
    await touch('touchStart', label)
    await slide(label, at(profile, 0, 0.6, -8), 30)
    await touch('touchEnd')
    await frames()
    expect(depth.domain.get()).toEqual(near([-24, -4]))
  })
})

describe('a gesture that the browser cancels', () => {
  async function liveChart(extra: PlotConfig['plugins'] = []) {
    const t = timeScale({ follow: { window: 5 * day }, nice: true })
    const q = linearScale({ autoscale: 'visible' })
    const navigation = zoom({ mode: 'auto' })
    const plot = await mount({
      scales: { t, q },
      axes: axes(),
      marks: [flow()],
      plugins: [touchGestures(), navigation, ...extra],
    })
    return { plot, t, q, navigation }
  }

  test('scrolls the page from the axis without a pan', async () => {
    const { plot, t, navigation } = await liveChart()
    document.body.style.height = '4000px'
    const seen = sources(plot)
    const domain = t.domain.get()
    const canceled = vi.fn()
    plot.element.addEventListener('pointercancel', canceled)
    // First a little sideways, which pans, and then up.
    const from = at(plot, 0.5, 1, 0, -5)
    const aside = { x: from.x + 7, y: from.y - 3 }
    await touch('touchStart', from)
    await touch('touchMove', aside)
    await touch('touchMove', { x: aside.x + 1, y: aside.y - 2 })
    await slide(aside, { x: aside.x, y: aside.y - 150 })
    await touch('touchEnd')
    await frames()
    await vi.waitFor(() => expect(window.scrollY).toBeGreaterThan(50))
    expect(canceled).toHaveBeenCalled()
    // Going back is no choice of the user.
    expect(seen('t')).toEqual(['pan', 'autoscale'])
    expect(t.domain.get()).toEqual(domain)
    expect(t.following.get()).toBe(true)
    expect(t.options.get().explicit.domain).toBeUndefined()
    expect(navigation.state.get().zoomed).toBe(false)
  })

  test('goes back to an earlier zoom, but not over a domain of the application', async () => {
    const { plot, t, navigation } = await liveChart()
    const from = at(plot, 0.5, 1, 0, 10)
    const drags = async () => {
      await touch('touchStart', from)
      await slide(from, at(plot, 0.7, 1, 0, 10))
      await frames()
    }
    await drags()
    await touch('touchEnd')
    const panned = t.domain.get()
    const changes: DomainChangeDetail[] = []
    plot.on('domainchange', (detail) => changes.push(detail))
    await drags()
    expect(t.domain.get()).not.toEqual(panned)
    await touch('touchCancel')
    await frames()
    expect(t.domain.get()).toEqual(panned)
    expect(t.following.get()).toBe(false)
    expect(navigation.state.get().zoomed).toBe(true)
    const last = changes.findLast(({ scale }) => scale === 't')
    expect(last).toMatchObject({ source: 'pan', domain: panned })

    await drags()
    t.update({ follow: undefined, domain: [2 * day, 4 * day] })
    await touch('touchCancel')
    await frames()
    expect(days(t)).toEqual([2, 4])
  })

  test('has the source of the application or of a reset again', async () => {
    const { plot, t } = await timeChart()
    const changes: DomainChangeDetail[] = []
    plot.on('domainchange', (detail) => changes.push(detail))
    const from = at(plot, 0.5, 1, 0, 10)
    const cancelledPan = async () => {
      await touch('touchStart', from)
      await slide(from, at(plot, 0.7, 1, 0, 10))
      await frames()
      expect(changes.at(-1)?.source).toBe('pan')
      await touch('touchCancel')
      await frames()
      expect(days(t)).toEqual([0, 10])
    }
    await cancelledPan()
    expect(changes.at(-1)?.source).toBe('api')
    withSource('reset', () => t.update({ domain: [1 * day, 9 * day] }))
    withSource('reset', () => t.update({ domain: [0, 10 * day] }))
    await frames()
    await cancelledPan()
    expect(changes.at(-1)?.source).toBe('reset')
  })

  test('undoes what one finger did before the second one came', async () => {
    const { plot, t, gestures } = await timeChart()
    gestures.setValue(9 * day)
    const second = { ...at(plot, 0.2, 0.3), id: 1 }
    const moved = { ...at(plot, 0.1, 0.3), id: 1 }
    for (const [height, dy] of [
      [1, 10],
      [0.5, 0],
    ]) {
      const [from, to] = [at(plot, 0.4, height, 0, dy), at(plot, 0.6, height, 0, dy)]
      await touch('touchStart', from)
      await slide(from, to)
      await touch('touchStart', to, second)
      await touch('touchMove', to, moved)
      await frames()
      expect(days(t)).not.toEqual([0, 10])
      await touch('touchCancel')
      await frames()
      expect(days(t)).toEqual([0, 10])
      expect(gestures.value.get()).toBe(9 * day)
    }
  })

  test('undoes two fingers, also what they held', async () => {
    const { plot, t, q, navigation } = await liveChart()
    const before = [t.domain.get(), q.domain.get()]
    await pinch([at(plot, 0.6, 0.5), at(plot, 0.8, 0.5)], [at(plot, 0.5, 0.5), at(plot, 0.9, 0.5)])
    await frames()
    expect(navigation.state.get().zoomed).toBe(true)
    await touch('touchCancel')
    await frames()
    expect([t.domain.get(), q.domain.get()]).toEqual(before)
    expect(t.following.get()).toBe(true)
    expect(navigation.state.get()).toMatchObject({ zoomed: false })
    // The value axis follows the data in view again.
    t.update({ follow: undefined, domain: [0, 2 * day] })
    await frames()
    expect(q.domain.get()).not.toEqual(before[1])
  })
})

describe('a vertical profile', () => {
  async function profile() {
    const q = linearScale({ domain: [0, 10] })
    const z = linearScale({ domain: [-10, 0] })
    const gestures = touchGestures({ axis: 'y' })
    const guideHandle = crosshair({ mode: 'y' })
    const plot = await mount({
      scales: { q, z },
      axes: [axis('q', { position: 'bottom' }), axis('z', { position: 'left' })],
      marks: [line({ x: 'q', y: 'z', xValues: [1, 5, 9], yValues: [-9, -5, -1] })],
      plugins: [zoom({ mode: 'auto' }), pan({ mode: 'y' }), guideHandle, gestures],
    })
    return { plot, q, z, gestures }
  }

  test('reads, moves and zooms along its own axis', async () => {
    const { plot, q, z, gestures } = await profile()
    expect(plot.element.style.touchAction).toBe('pan-x')
    await drag(at(plot, 0.5, 0.2), at(plot, 0.5, 0.6))
    expect(gestures.value.get()).toBeCloseTo(-6, 1)
    expect(plot.pointer.get()).toMatchObject({ inside: true, pinned: true })
    expect(hasGuide(plot)).toBe(true)
    await drag(at(plot, 0, 0.4, -8), at(plot, 0, 0.6, -8))
    expect(z.domain.get()).toEqual([expect.closeTo(-8, 4), expect.closeTo(2, 4)])
    await pinch([at(plot, 0.5, 0.4), at(plot, 0.5, 0.6)], [at(plot, 0.5, 0.3), at(plot, 0.5, 0.7)])
    await touch('touchEnd')
    await frames()
    expect(z.domain.get()).toEqual([expect.closeTo(-5.5, 0), expect.closeTo(-0.5, 0)])
    expect(q.domain.get()).toEqual([0, 10])
  })

  test('drops the line when the axis changes', async () => {
    const { plot, gestures } = await profile()
    gestures.setValue(-5)
    gestures.update({ axis: 'x' })
    await frames()
    expect(gestures.value.get()).toBeUndefined()
    expect(plot.pointer.get().pinned).toBe(false)
    expect(plot.element.style.touchAction).toBe('pan-y')
  })
})

describe('a finger that rests elsewhere on the page', () => {
  test('does not keep the chart from reading, moving and zooming', async () => {
    const { plot, t, gestures } = await timeChart()
    const page = document.createElement('div')
    page.style.cssText = 'width:300px;height:100px;touch-action:none'
    document.body.append(page)
    hosts.push(page)
    const box = page.getBoundingClientRect()
    const thumb = { x: box.x + 50, y: box.y + 50, id: 5 }
    const primary = vi.fn()
    plot.element.addEventListener('pointerdown', (event) => primary(event.isPrimary))
    await touch('touchStart', thumb)

    await touch('touchStart', thumb, { ...at(plot, 0.4, 0.5), id: 1 })
    await touch('touchEnd', { ...at(plot, 0.4, 0.5), id: 1 })
    await frames()
    expect(primary).toHaveBeenLastCalledWith(false)
    expect(Number(gestures.value.get()) / day).toBeCloseTo(4, 1)

    await touch('touchStart', thumb, { ...at(plot, 0.4, 1, 0, 10), id: 2 })
    for (const part of [0.45, 0.5]) {
      await touch('touchMove', thumb, { ...at(plot, part, 1, 0, 10), id: 2 })
    }
    await touch('touchEnd', { ...at(plot, 0.5, 1, 0, 10), id: 2 })
    await frames()
    expect(days(t)).toEqual([expect.closeTo(-1, 4), expect.closeTo(9, 4)])

    const pair = (first: number, second: number) => [
      thumb,
      { ...at(plot, first, 0.5), id: 3 },
      { ...at(plot, second, 0.5), id: 4 },
    ]
    await touch('touchStart', ...pair(0.4, 0.6).slice(0, 2))
    await touch('touchStart', ...pair(0.4, 0.6))
    await touch('touchMove', ...pair(0.3, 0.7))
    await frames()
    await touch('touchEnd')
    await frames()
    expect(days(t)[1] - days(t)[0]).toBeCloseTo(5, 1)
  })
})

describe('mouse and touch on the same chart', () => {
  test('the mouse takes over from a line, and touch from the mouse', async () => {
    const { plot, t, gestures } = await timeChart({ plugins: [crosshair({ mode: 'x' })] })
    await tap(at(plot, 0.3, 0.5))
    // Next to the plot, the mouse does not remove the line.
    await mouse('mouseMoved', at(plot, 0.5, 1, 0, 12))
    await frames()
    expect(plot.pointer.get().pinned).toBe(true)
    await mouse('mouseMoved', at(plot, 0.8, 0.5))
    await frames()
    expect(plot.pointer.get()).toMatchObject({ inside: true, pinned: false })
    expect(gestures.value.get()).toBeUndefined()
    await tap(at(plot, 0.4, 0.5))
    expect(plot.pointer.get()).toMatchObject({ inside: true, pinned: true })
    await mouse('mouseMoved', at(plot, 0.7, 0.5))
    await mouse('mouseMoved', at(plot, 0.5, 1, 0, 100))
    await frames()
    expect(plot.pointer.get()).toMatchObject({ inside: false, pinned: false })
    expect(hasGuide(plot)).toBe(false)
    expect(days(t)).toEqual([0, 10])
  })

  test('a mouse that lies still shows no old value after a finger moved the chart', async () => {
    const { plot, t } = await timeChart({ plugins: [crosshair({ mode: 'x' })] })
    await mouse('mouseMoved', at(plot, 0.5, 0.5))
    await frames()
    expect(plot.pointer.get()).toMatchObject({ inside: true, pinned: false })
    await drag(at(plot, 0.6, 1, 0, 10), at(plot, 0.4, 1, 0, 10))
    expect(days(t)[0]).toBeCloseTo(2, 5)
    expect(plot.pointer.get()).toMatchObject({ inside: false, pinned: false })
    expect(hasGuide(plot)).toBe(false)
    await mouse('mouseMoved', at(plot, 0.52, 0.5))
    await frames()
    expect(Number(plot.pointer.get().x.get('t')) / day).toBeCloseTo(7.2, 1)
  })

  test('the mouse still zooms with a box, pans and resets', async () => {
    const t = timeScale({ domain: [0, 10 * day] })
    const plot = await mount({
      scales: { t },
      axes: [axis('t', { position: 'bottom' })],
      plugins: [touchGestures(), zoom({ mode: 'x' })],
    })
    const boxZoom = async () => {
      await mouse('mouseMoved', at(plot, 0.2, 0.5))
      await mouse('mousePressed', at(plot, 0.2, 0.5))
      await mouse('mouseMoved', at(plot, 0.6, 0.5))
      await mouse('mouseReleased', at(plot, 0.6, 0.5))
      await frames()
    }
    await tap(at(plot, 0.5, 0.5))
    await boxZoom()
    expect(days(t)).toEqual([expect.closeTo(2, 1), expect.closeTo(6, 1)])
    const { x, y } = at(plot, 0.5, 0.5)
    plot.element.dispatchEvent(new MouseEvent('dblclick', { clientX: x, clientY: y }))
    await frames()
    expect(days(t)).toEqual([0, 10])
    plot.update({ plugins: [touchGestures(), pan({ mode: 'x' })] })
    await boxZoom()
    expect(days(t)).toEqual([expect.closeTo(-4, 1), expect.closeTo(6, 1)])
  })

  test('a pen hovers and drags like a mouse', async () => {
    const { plot, t } = await timeChart()
    const pen = async (type: string, fraction: number) => {
      const { x, y } = at(plot, fraction, 0.5)
      const init = { clientX: x, clientY: y, pointerType: 'pen', isPrimary: true, bubbles: true }
      plot.element.dispatchEvent(new PointerEvent(type, { ...init, button: 0, cancelable: true }))
      await frames()
    }
    await pen('pointermove', 0.5)
    expect(plot.pointer.get()).toMatchObject({ inside: true, pinned: false })
    await pen('pointerdown', 0.5)
    await pen('pointermove', 0.6)
    await pen('pointerup', 0.6)
    expect(days(t)[0]).toBeCloseTo(-1, 1)
  })
})

describe('linked charts', () => {
  async function linked() {
    const pointer = sharedPointer({ by: 'x' })
    const t = timeScale({ domain: [0, 10 * day] })
    const chart = async () => {
      const gestures = touchGestures()
      const plot = await mount(
        {
          scales: { t, q: linearScale({ domain: [0, 10] }) },
          axes: axes(),
          marks: [flow()],
          plugins: [zoom({ mode: 'auto' }), crosshair({ mode: 'x', pointer }), gestures],
        },
        { height: 180 },
      )
      return { plot, gestures }
    }
    return { pointer, t, first: await chart(), second: await chart() }
  }

  test('have one line together', async () => {
    const { pointer, first, second } = await linked()
    await tap(at(first.plot, 0.3, 0.5))
    expect(pointer.state.get()).toMatchObject({ active: true, pinned: true })
    expect(pointer.state.get().values[0].value).toBe(first.gestures.value.get())
    expect(hasGuide(second.plot)).toBe(true)

    await tap(at(second.plot, 0.6, 0.5))
    expect(first.gestures.value.get()).toBeUndefined()
    expect(first.plot.pointer.get().pinned).toBe(false)
    expect(pointer.state.get().values[0].value).toBe(second.gestures.value.get())
    expect(hasGuide(first.plot)).toBe(true)

    // Removed from the chart that did not set it.
    await tap(at(first.plot, 0, 0.5, -15))
    expect(second.gestures.value.get()).toBeUndefined()
    expect(pointer.state.get()).toMatchObject({ active: false, pinned: false })
    expect(hasGuide(first.plot) || hasGuide(second.plot)).toBe(false)
  })

  test('get the line back after a canceled drag in another chart', async () => {
    const { pointer, first, second } = await linked()
    await tap(at(first.plot, 0.3, 0.5))
    const { value } = pointer.state.get().values[0]
    await touch('touchStart', at(second.plot, 0.5, 0.5))
    await slide(at(second.plot, 0.5, 0.5), at(second.plot, 0.8, 0.5))
    await frames()
    expect(pointer.state.get().values[0].value).not.toBe(value)
    await touch('touchCancel')
    await frames()
    expect(pointer.state.get()).toMatchObject({ pinned: true })
    expect(pointer.state.get().values[0].value).toBe(value)
  })

  test('lose the line to a mouse on any of them', async () => {
    const { pointer, first, second } = await linked()
    await tap(at(first.plot, 0.3, 0.5))
    await mouse('mouseMoved', at(second.plot, 0.6, 0.5))
    await frames()
    expect(first.gestures.value.get()).toBeUndefined()
    expect(pointer.state.get()).toMatchObject({ active: true, pinned: false })
  })

  test('show no old value of a mouse on one while a finger moves the other', async () => {
    const { pointer, t, first, second } = await linked()
    const other = await timeChart()
    await mouse('mouseMoved', at(first.plot, 0.5, 0.5))
    await frames()
    expect(pointer.state.get().active).toBe(true)
    // A chart with other scales does not matter.
    await drag(at(other.plot, 0.6, 1, 0, 10), at(other.plot, 0.4, 1, 0, 10))
    expect(first.plot.pointer.get().inside).toBe(true)
    await drag(at(second.plot, 0.6, 1, 0, 10), at(second.plot, 0.4, 1, 0, 10))
    expect(days(t)[0]).toBeCloseTo(2, 5)
    expect(first.plot.pointer.get().inside).toBe(false)
    expect(pointer.state.get().active).toBe(false)
  })

  test('keep the line while it is out of view, and zoom together', async () => {
    const { pointer, t, first, second } = await linked()
    await tap(at(first.plot, 0.3, 0.5))
    t.domain.set([6 * day, 8 * day])
    await frames()
    expect(hasGuide(first.plot) || hasGuide(second.plot)).toBe(false)
    expect(pointer.state.get().pinned).toBe(true)
    t.domain.set([0, 10 * day])
    await frames()
    expect(hasGuide(first.plot) && hasGuide(second.plot)).toBe(true)
    const position = first.plot.pointer.get().px
    await pinch(
      [at(second.plot, 0.2, 0.5), at(second.plot, 0.4, 0.5)],
      [at(second.plot, 0.1, 0.5), at(second.plot, 0.5, 0.5)],
    )
    await touch('touchEnd')
    await frames()
    expect(days(t)[1] - days(t)[0]).toBeCloseTo(5, 0)
    expect(first.gestures.value.get()).toBeDefined()
    expect(first.plot.pointer.get().px).toBeCloseTo(position, 0)
  })

  test('can share one handle', async () => {
    const pointer = sharedPointer()
    const gestures = touchGestures()
    const t = timeScale({ domain: [0, 10 * day] })
    const create = () =>
      mount({ scales: { t }, plugins: [gestures, crosshair({ mode: 'x', pointer })] })
    const [first, second] = [await create(), await create()]
    await tap(at(first, 0.5, 0.5))
    await frames()
    expect(gestures.value.get()).toBeDefined()
    expect(first.pointer.get().pinned && second.pointer.get().pinned).toBe(true)
  })
})

describe('one handle on charts with their own time scales', () => {
  async function charts(gestures: ReturnType<typeof touchGestures>, linked: boolean) {
    const pointer = linked ? sharedPointer() : undefined
    const create = () =>
      mount(
        {
          scales: { t: timeScale({ domain: [0, 10 * day] }) },
          directions: { t: 'x' },
          plugins: [gestures, crosshair({ mode: 'x', pointer })],
        },
        { height: 180 },
      )
    return [await create(), await create()]
  }

  test('says once why a shared pointer leaves no line', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const gestures = touchGestures()
    const [first] = await charts(gestures, true)
    await tap(at(first, 0.5, 0.5))
    await tap(at(first, 0.6, 0.5))
    expect(gestures.value.get()).toBeUndefined()
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.lastCall?.[0]).toMatch(/one touchGestures\(\) per plot/)
    warn.mockRestore()
  })

  test('works without a shared pointer', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const gestures = touchGestures()
    const [first, second] = await charts(gestures, false)
    await tap(at(first, 0.5, 0.5))
    expect(first.pointer.get().pinned && second.pointer.get().pinned).toBe(true)
    expect(warn).not.toHaveBeenCalled()
    warn.mockRestore()
  })
})

describe('with other plugins', () => {
  const tip = () => document.querySelector<HTMLElement>('.fews-chart-tooltip')!.style.visibility

  test('the tooltip can stay away from a finger only', async () => {
    const interaction = tooltip({ pinned: false })
    const { plot } = await timeChart({ plugins: [interaction] })
    await tap(at(plot, 0.5, 0.5))
    expect(plot.pointer.get().inside).toBe(true)
    expect(tip()).toBe('hidden')
    await mouse('mouseMoved', at(plot, 0.6, 0.5))
    await frames()
    expect(tip()).toBe('visible')
    interaction.update({ pinned: true })
    await tap(at(plot, 0.5, 0.5))
    expect(tip()).toBe('visible')
    // It has a place in the window, and the chart leaves that.
    document.body.style.height = '4000px'
    window.scrollTo(0, 60)
    await frames()
    expect(tip()).toBe('hidden')
    expect(plot.pointer.get().inside).toBe(true)
    expect(() => interaction.update({ pinned: 'no' as never })).toThrow(/tooltip.pinned/)
  })

  test('a finger still drags the selected value and a brush', async () => {
    const selected = crossSectionSelect(5 * day, undefined, { x: 't', draggable: true })
    const overview = brush({ mode: 'x', persistent: true, modifier: ModifierKey.None })
    const { plot, gestures } = await timeChart({ plugins: [selected, overview] })
    await drag(at(plot, 0.5, 0.3), at(plot, 0.8, 0.3))
    expect(Number(selected.value.get()) / day).toBeCloseTo(8, 1)
    expect(gestures.value.get()).toBeUndefined()

    overview.setSelection({ mode: 'x', scales: { t: [1 * day, 3 * day] } })
    await frames()
    await drag(at(plot, 0.2, 0.7), at(plot, 0.4, 0.7))
    expect(Number(overview.selection.get()!.scales.t[0]) / day).toBeCloseTo(3, 1)
    expect(gestures.value.get()).toBeUndefined()
    // With a modifier key a finger cannot move the brush, so it reads.
    overview.update({ modifier: ModifierKey.Shift })
    await tap(at(plot, 0.4, 0.7))
    expect(Number(gestures.value.get()) / day).toBeCloseTo(4, 1)
  })

  test('leaves nothing behind when it is removed', async () => {
    const { plot, gestures } = await timeChart()
    expect(plot.element.style.touchAction).toBe('pan-y')
    await tap(at(plot, 0.5, 0.5))
    plot.update({ plugins: [zoom({ mode: 'xy' })] })
    await frames()
    expect(plot.pointer.get()).toMatchObject({ inside: false, pinned: false })
    expect(plot.element.style.touchAction).toBe('none')
    // Without the plugin a finger draws the zoom box, as before.
    const from = at(plot, 0.2, 0.2)
    await touch('touchStart', from)
    await slide(from, at(plot, 0.6, 0.6))
    await frames()
    expect(plot.element.querySelector('[data-zoom-selection]')!.getAttribute('display')).toBe('')
    await touch('touchCancel')
    expect(plot.pointer.get().inside).toBe(false)
    plot.update({ plugins: [gestures] })
    await frames()
    expect(plot.pointer.get().pinned).toBe(true)
    plot.update({ plugins: [] })
    expect(plot.element.style.touchAction).toBe('')
  })

  test('validates its options and its plot', () => {
    expect(() => touchGestures({ axis: 'xy' as never })).toThrow(/axis must be x or y/)
    const host = document.createElement('div')
    const plugins = [touchGestures(), touchGestures()]
    expect(() => createPlot(host, { plugins })).toThrow(/at most one touchGestures/)
  })
})
