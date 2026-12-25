import { afterEach, describe, expect, test, vi } from 'vite-plus/test'
import {
  angularScale,
  axis,
  createPlot,
  createPolarPlot,
  currentTime,
  crosshair,
  crossSectionSelect,
  line as lineMark,
  linearScale,
  radialScale,
  sharedClock,
  timeMarkers,
  timeScale,
  type CurrentTimeHandle,
  type Plot,
} from '../../src/index.js'

const start = Date.UTC(2026, 0, 1)
const hour = 3_600_000
const domain: [number, number] = [start, start + 10 * hour]

const plots: Plot[] = []
const hosts: HTMLElement[] = []

async function frame() {
  await new Promise(requestAnimationFrame)
  await new Promise(requestAnimationFrame)
}

function host() {
  const element = document.createElement('div')
  element.style.width = '500px'
  element.style.height = '300px'
  document.body.append(element)
  hosts.push(element)
  return element
}

const layer = (plot: Plot) =>
  plot.element.querySelector<SVGGElement>(':scope > [data-layer="current-time"]')

async function setup(
  interaction: CurrentTimeHandle,
  config: Parameters<typeof createPlot>[1] = {},
) {
  const t = timeScale({ domain, timeZone: 'UTC' })
  const plot = createPlot(host(), {
    width: 500,
    height: 300,
    scales: { t, q: linearScale({ domain: [0, 10] }) },
    axes: [axis('t', { position: 'bottom' }), axis('q', { position: 'left' })],
    plugins: [interaction],
    ...config,
  })
  plots.push(plot)
  // Plugins install once the browser reports the plot as visible, which can take a few frames.
  await vi.waitFor(() => expect(layer(plot)).not.toBeNull())
  await frame()
  return { plot, t }
}

const line = (plot: Plot) => layer(plot)?.querySelector('[data-current-time-line]')
const label = (plot: Plot) => layer(plot)?.querySelector<SVGGElement>('[data-current-time-label]')

afterEach(() => {
  vi.restoreAllMocks()
  while (plots.length) plots.pop()?.destroy()
  while (hosts.length) hosts.pop()?.remove()
})

describe('currentTime', () => {
  test('draws a line at the clock time across the plot area', async () => {
    const clock = sharedClock({ initial: start + 5 * hour })
    const { plot } = await setup(currentTime({ clock }))

    const x = plot.scales.t.project(start + 5 * hour)
    const guide = line(plot)!
    expect(Number(guide.getAttribute('x1'))).toBeCloseTo(x)
    expect(Number(guide.getAttribute('x2'))).toBeCloseTo(x)
    const region = plot.regions.get().plot
    expect(Number(guide.getAttribute('y1'))).toBeCloseTo(region.y)
    expect(Number(guide.getAttribute('y2'))).toBeCloseTo(region.y + region.height)
    expect(guide.getAttribute('stroke')).toBe(plot.theme.get().accent)
  })

  test('follows the shared clock across plots without starting it', async () => {
    const clock = sharedClock({ initial: start + 2 * hour })
    const first = await setup(currentTime({ clock }))
    const second = await setup(currentTime({ clock }))
    expect(clock.running.get()).toBe(false)

    clock.set(start + 7 * hour)
    await frame()

    for (const { plot } of [first, second]) {
      expect(Number(line(plot)!.getAttribute('x1'))).toBeCloseTo(
        plot.scales.t.project(start + 7 * hour),
      )
    }
  })

  test('is hidden outside the domain and returns when the domain moves', async () => {
    const clock = sharedClock({ initial: start + 20 * hour })
    const { plot, t } = await setup(currentTime({ clock }))
    expect(layer(plot)!.getAttribute('display')).toBe('none')

    t.domain.set([start + 15 * hour, start + 25 * hour])
    await frame()

    expect(layer(plot)!.hasAttribute('display')).toBe(false)
    expect(Number(line(plot)!.getAttribute('x1'))).toBeCloseTo(
      plot.scales.t.project(start + 20 * hour),
    )
  })

  test('follows a reversed time scale', async () => {
    const clock = sharedClock({ initial: start + 2 * hour })
    const { plot } = await setup(currentTime({ clock }), {
      scales: {
        t: timeScale({ domain, timeZone: 'UTC', reverse: true }),
        q: linearScale({ domain: [0, 10] }),
      },
    })
    const x = Number(line(plot)!.getAttribute('x1'))
    expect(x).toBeCloseTo(plot.scales.t.project(start + 2 * hour))
    const region = plot.regions.get().plot
    expect(x).toBeGreaterThan(region.x + region.width / 2)
  })

  test('shows the label on hover by default', async () => {
    const clock = sharedClock({ initial: start + 5 * hour })
    const { plot } = await setup(currentTime({ clock, format: () => 'now' }))
    // The browser's real pointer can already be over the indicator, depending on the platform.
    const indicator = layer(plot)!.querySelector('[data-current-time-indicator]')!
    indicator.dispatchEvent(new PointerEvent('pointerleave'))
    await frame()
    expect(label(plot)!.getAttribute('display')).toBe('none')

    indicator.dispatchEvent(new PointerEvent('pointerenter'))
    await frame()
    expect(label(plot)!.hasAttribute('display')).toBe(false)
    expect(label(plot)!.textContent).toBe('now')

    indicator.dispatchEvent(new PointerEvent('pointerleave'))
    await frame()
    expect(label(plot)!.getAttribute('display')).toBe('none')
  })

  test('label can always show or never show, and formats in the scale time zone', async () => {
    const clock = sharedClock({ initial: start + 5 * hour })
    const interaction = currentTime({ clock, label: 'always' })
    const { plot } = await setup(interaction)
    expect(label(plot)!.hasAttribute('display')).toBe(false)
    expect(label(plot)!.textContent).toContain('05:00')

    interaction.update({ label: 'none' })
    await frame()
    expect(label(plot)!.getAttribute('display')).toBe('none')
    const indicator = layer(plot)!.querySelector('[data-current-time-indicator]')!
    expect(indicator.getAttribute('display')).toBe('none')
  })

  const tint = (plot: Plot) =>
    plot.element.querySelector<SVGRectElement>(':scope > [data-layer="future-tint"]')!

  test('tints the visible period after now, behind the grid and the marks', async () => {
    const clock = sharedClock({ initial: start + 5 * hour })
    const interaction = currentTime({ clock })
    const { plot, t } = await setup(interaction)
    expect(tint(plot).getAttribute('display')).toBe('none')

    interaction.update({ futureTint: true })
    await frame()
    const region = plot.regions.get().plot
    const span = () => {
      const x = Number(tint(plot).getAttribute('x'))
      return [x, x + Number(tint(plot).getAttribute('width'))]
    }
    expect(tint(plot).hasAttribute('display')).toBe(false)
    expect(span()[0]).toBeCloseTo(plot.scales.t.project(start + 5 * hour))
    expect(span()[1]).toBeCloseTo(region.x + region.width)
    expect(Number(tint(plot).getAttribute('y'))).toBeCloseTo(region.y)
    expect(Number(tint(plot).getAttribute('height'))).toBeCloseTo(region.height)
    for (const name of ['grid', 'marks']) {
      const other = plot.element.querySelector(`:scope > [data-layer="${name}"]`)!
      expect(
        tint(plot).compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
    }

    // Zoomed or panned until now is left of the domain: everything is in the future.
    t.domain.set([start + 6 * hour, start + 8 * hour])
    await frame()
    expect(layer(plot)!.getAttribute('display')).toBe('none')
    expect(span()[0]).toBeCloseTo(region.x)
    expect(span()[1]).toBeCloseTo(region.x + region.width)

    t.domain.set([start, start + 5 * hour])
    await frame()
    expect(tint(plot).getAttribute('display')).toBe('none')

    plot.update({ plugins: [] })
    await frame()
    expect(tint(plot)).toBeNull()
  })

  test('tints the left side of a reversed scale, with themeable color and opacity', async () => {
    const clock = sharedClock({ initial: start + 2 * hour })
    const { plot } = await setup(currentTime({ clock, futureTint: true }), {
      scales: {
        t: timeScale({ domain, timeZone: 'UTC', reverse: true }),
        q: linearScale({ domain: [0, 10] }),
      },
    })
    const region = plot.regions.get().plot
    expect(Number(tint(plot).getAttribute('x'))).toBeCloseTo(region.x)
    expect(Number(tint(plot).getAttribute('width'))).toBeCloseTo(region.width * 0.8)
    expect(getComputedStyle(tint(plot)).fillOpacity).toBe('0.08')
    plot.element.style.setProperty('--fews-chart-future-tint', 'rgb(1, 2, 3)')
    plot.element.style.setProperty('--fews-chart-future-tint-opacity', '0.5')
    expect(getComputedStyle(tint(plot)).fill).toBe('rgb(1, 2, 3)')
    expect(getComputedStyle(tint(plot)).fillOpacity).toBe('0.5')
  })

  test('keeps future tint color and opacity in an SVG copied out of its styled host', async () => {
    const element = host()
    element.style.setProperty('--tint', 'rgb(1, 2, 3)')
    element.style.setProperty('--opacity', '0.35')
    element.style.setProperty('--fews-chart-future-tint', 'var(--tint)')
    element.style.setProperty('--fews-chart-future-tint-opacity', 'var(--opacity)')
    const clock = sharedClock({ initial: start + 2 * hour })
    const t = timeScale({ domain, timeZone: 'UTC' })
    const plot = createPlot(element, {
      width: 500,
      height: 300,
      themeElement: element,
      scales: { t, q: linearScale({ domain: [0, 10] }) },
      directions: { t: 'x', q: 'y' },
      plugins: [currentTime({ clock, futureTint: true })],
    })
    plots.push(plot)
    await vi.waitFor(() => expect(layer(plot)).not.toBeNull())
    await frame()

    const copyOut = () => {
      const exported = document.createElement('div')
      hosts.push(exported)
      document.body.append(exported)
      exported.append(plot.element.cloneNode(true))
      return exported.querySelector<SVGRectElement>('[data-layer="future-tint"]')!
    }

    const first = copyOut()
    expect(getComputedStyle(first).fill).toBe('rgb(1, 2, 3)')
    expect(getComputedStyle(first).fillOpacity).toBe('0.35')

    element.style.setProperty('--tint', 'rgb(4, 5, 6)')
    element.style.setProperty('--opacity', '0.2')
    await vi.waitFor(() => {
      const updated = copyOut()
      expect(getComputedStyle(updated).fill).toBe('rgb(4, 5, 6)')
      expect(getComputedStyle(updated).fillOpacity).toBe('0.2')
    })
  })

  test('shows a fixed text above the plot, alone or with the time', async () => {
    const clock = sharedClock({ initial: start + 5 * hour })
    const interaction = currentTime({ clock, text: 'Now', label: 'none', format: () => '05:00' })
    const { plot, t } = await setup(interaction, {
      margins: { top: 40, right: 10, bottom: 10, left: 10 },
    })
    expect(label(plot)!.textContent).toBe('Now')
    const svg = plot.element.getBoundingClientRect()
    const region = plot.regions.get().plot
    const box = label(plot)!.getBoundingClientRect()
    expect(box.bottom - svg.top).toBeLessThanOrEqual(region.y + 1)
    expect((box.left + box.right) / 2 - svg.left).toBeCloseTo(
      plot.scales.t.project(start + 5 * hour),
      0,
    )
    expect(label(plot)!.querySelector('rect')!.getAttribute('fill')).toBe(plot.theme.get().accent)

    interaction.update({ label: 'always' })
    await frame()
    expect(label(plot)!.textContent).toBe('Now · 05:00')

    t.domain.set([start + 6 * hour, start + 8 * hour])
    await frame()
    expect(layer(plot)!.getAttribute('display')).toBe('none')
  })

  test('moves the fixed text into the plot when it would cover the plot title', async () => {
    const clock = sharedClock({ initial: start + 5 * hour })
    const { plot } = await setup(currentTime({ clock, text: 'Now', label: 'none' }), {
      title: 'A title over the current time',
    })
    await frame()
    const box = label(plot)!.getBoundingClientRect()
    const svg = plot.element.getBoundingClientRect()
    expect(box.top - svg.top).toBeGreaterThanOrEqual(plot.regions.get().plot.y - 1)
  })

  test('keeps the value labels of a cross-section clear of the fixed text', async () => {
    const clock = sharedClock({ initial: start + 5 * hour })
    const { plot } = await setup(currentTime({ clock, text: 'Now', label: 'always' }), {
      margins: { top: 0, right: 0, bottom: 0, left: 0 },
      marks: [
        lineMark({
          x: 't',
          y: 'q',
          xValues: [start, start + 5 * hour, start + 10 * hour],
          yValues: [1, 9.9, 1],
        }),
      ],
      plugins: [
        crossSectionSelect(start + 5 * hour, undefined, { x: 't' }),
        currentTime({ clock, text: 'Now', label: 'always' }),
      ],
    })
    await frame()
    const badge = label(plot)!.getBoundingClientRect()
    const value = plot.element.querySelector('[data-cross-section-entry]')!.getBoundingClientRect()
    const callout = plot.element
      .querySelector('[data-cross-section-callout]')!
      .getBoundingClientRect()
    for (const box of [value, callout]) {
      expect(
        box.left < badge.right &&
          badge.left < box.right &&
          box.top < badge.bottom &&
          badge.top < box.bottom,
      ).toBe(false)
    }
  })

  test('runs a private clock when none is given, and stops it with the plugin', async () => {
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval')
    const clearIntervalSpy = vi.spyOn(globalThis, 'clearInterval')
    const now = Date.now()
    const { plot } = await setup(currentTime(), {
      scales: {
        t: timeScale({ domain: [now - hour, now + hour], timeZone: 'UTC' }),
        q: linearScale({ domain: [0, 10] }),
      },
    })

    expect(layer(plot)!.hasAttribute('display')).toBe(false)
    const started = setIntervalSpy.mock.calls.filter(([, delay]) => delay === 10_000)
    expect(started).toHaveLength(1)

    const timer = setIntervalSpy.mock.results[setIntervalSpy.mock.calls.indexOf(started[0])].value
    plot.destroy()
    plots.length = 0
    expect(clearIntervalSpy).toHaveBeenCalledWith(timer)
  })

  test('switches between a private and a shared clock', async () => {
    const clock = sharedClock({ initial: start + 3 * hour })
    const interaction = currentTime({ clock })
    const { plot } = await setup(interaction)
    const shared = plot.scales.t.project(start + 3 * hour)
    expect(Number(line(plot)!.getAttribute('x1'))).toBeCloseTo(shared)

    const other = sharedClock({ initial: start + 8 * hour })
    interaction.update({ clock: other })
    await frame()
    expect(Number(line(plot)!.getAttribute('x1'))).toBeCloseTo(
      plot.scales.t.project(start + 8 * hour),
    )
  })

  test('infers the only time scale, and requires a name when ambiguous', async () => {
    const clock = sharedClock({ initial: start })
    expect(() =>
      createPlot(host(), {
        scales: {
          a: timeScale({ domain, timeZone: 'UTC' }),
          b: timeScale({ domain, timeZone: 'UTC' }),
          q: linearScale({ domain: [0, 1] }),
        },
        directions: { a: 'x', b: 'x', q: 'y' },
        plugins: [currentTime({ clock })],
      }),
    ).toThrow('currentTime.x must name a time scale')

    expect(() =>
      createPlot(host(), {
        scales: { n: linearScale({ domain: [0, 1] }), q: linearScale({ domain: [0, 1] }) },
        directions: { n: 'x', q: 'y' },
        plugins: [currentTime({ clock })],
      }),
    ).toThrow('currentTime.x must name a time scale')

    const named = await setup(currentTime({ clock, x: 'a' }), {
      scales: {
        a: timeScale({ domain, timeZone: 'UTC' }),
        b: timeScale({ domain, timeZone: 'UTC' }),
        q: linearScale({ domain: [0, 1] }),
      },
      directions: { a: 'x', b: 'x', q: 'y' },
      axes: [],
    })
    expect(line(named.plot)).not.toBeNull()
  })

  test('rejects invalid options and plots, leaving the handle unchanged', async () => {
    expect(() => currentTime({ label: 'sometimes' as never })).toThrow('currentTime.label')
    expect(() => currentTime({ format: 'x' as never })).toThrow('currentTime.format')
    expect(() => currentTime({ text: 1 as never })).toThrow('currentTime.text')
    expect(() => currentTime({ futureTint: 'yes' as never })).toThrow('currentTime.futureTint')
    expect(() => currentTime({ clock: {} })).toThrow('currentTime.clock')
    expect(() => currentTime({ unknown: 1 } as never)).toThrow()
    expect(() =>
      createPolarPlot(host(), {
        scales: { a: angularScale(), r: radialScale() },
        plugins: [currentTime()],
      }),
    ).toThrow('Cartesian')

    const clock = sharedClock({ initial: start })
    const interaction = currentTime({ clock })
    await setup(interaction)
    expect(() => interaction.update({ x: 'q' })).toThrow('currentTime.x must name a time scale')
    expect(interaction.options.get().resolved.x).toBeUndefined()
  })

  test('renders below the crosshair, and removes its layer with the plugin', async () => {
    const clock = sharedClock({ initial: start + 5 * hour })
    const interaction = currentTime({ clock })
    const { plot } = await setup(interaction, { plugins: [crosshair(), interaction] })

    const crosshairLayer = plot.element.querySelector(':scope > [data-layer="crosshair"]')!
    expect(
      crosshairLayer.compareDocumentPosition(layer(plot)!) & Node.DOCUMENT_POSITION_PRECEDING,
    ).toBeTruthy()

    plot.update({ plugins: [] })
    await frame()
    expect(layer(plot)).toBeNull()
  })
})

describe('currentTime clock ticks', () => {
  test('change nothing in the plot until the line has visibly moved', async () => {
    // Not on a half pixel, where the first tick would already move the rounded position.
    const from = start + 30.1 * hour
    const clock = sharedClock({ initial: from })
    const element = document.createElement('div')
    document.body.append(element)
    const plot = createPlot(element, {
      width: 600,
      height: 300,
      margins: { top: 40, right: 10, bottom: 10, left: 10 },
      scales: { t: timeScale({ domain: [start, start + 96 * hour] }), q: linearScale() },
      axes: [axis('t', { position: 'bottom' })],
      plugins: [
        currentTime({ clock, text: 'Now', label: 'none', futureTint: true }),
        timeMarkers({ markers: [{ id: 'a', time: start + 27 * hour, label: 'T0' }] }),
      ],
    })
    const frames = async () => {
      for (let i = 0; i < 3; i += 1) await new Promise(requestAnimationFrame)
    }
    await frames()
    const line = plot.element.querySelector('[data-current-time-line]')!
    const before = Number(line.getAttribute('x1'))
    let mutations = 0
    const observer = new MutationObserver((records) => {
      mutations += records.length
    })
    observer.observe(plot.element, { subtree: true, childList: true, attributes: true })
    try {
      for (let second = 1; second <= 5; second += 1) {
        clock.set(from + second * 1000)
        await frames()
      }
      expect(mutations).toBe(0)

      clock.set(start + 31 * hour)
      await frames()
      expect(mutations).toBeGreaterThan(0)
      expect(Number(line.getAttribute('x1'))).toBeGreaterThan(before + 1)
    } finally {
      observer.disconnect()
      plot.destroy()
      element.remove()
    }
  })
})
