import { afterEach, describe, expect, test, vi } from 'vite-plus/test'
import {
  axis,
  createPlot,
  crossSectionSelect,
  crosshair,
  linearScale,
  line,
  logScale,
  ModifierKey,
  pan,
  brush,
  type Plot,
} from '../../src/index.js'
import { mutedTooltipColor } from '../../src/theme/color-contrast.js'
import type { CrossSectionValueContext } from '../../src/plot/plugins/cross-section-select/cross-section-select.js'

const plots: Plot[] = []
const hosts: HTMLElement[] = []

async function frame() {
  await new Promise(requestAnimationFrame)
  await new Promise(requestAnimationFrame)
}

async function setup(
  interaction = crossSectionSelect(5, undefined, { x: 't' }),
  config: Parameters<typeof createPlot>[1] = {},
  host = document.createElement('div'),
) {
  document.body.append(host)
  hosts.push(host)
  const first = line({
    id: 'first',
    x: 't',
    y: 'q',
    xValues: [0, 5, 10],
    yValues: [2, 20, 4],
    stroke: '#1677a6',
  })
  const second = line({
    id: 'second',
    x: 't',
    y: 'q',
    xValues: [0, 4, 10],
    yValues: [8, 30, 6],
    stroke: '#d55e00',
  })
  const plot = createPlot(host, {
    width: 500,
    height: 300,
    scales: { t: linearScale({ domain: [0, 10] }), q: linearScale({ domain: [0, 40] }) },
    axes: [axis('t', { position: 'bottom' }), axis('q', { position: 'left' })],
    marks: [first, second],
    plugins: [interaction],
    ...config,
  })
  plots.push(plot)
  await frame()
  vi.spyOn(plot.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 500, 300))
  return { plot, interaction, first, second }
}

function pointer(plot: Plot, type: string, x: number, target: Element) {
  target.dispatchEvent(
    new PointerEvent(type, {
      clientX: x,
      clientY: 280,
      pointerId: 1,
      button: 0,
      isPrimary: true,
      bubbles: true,
      cancelable: true,
    }),
  )
}

afterEach(() => {
  for (const plot of plots.splice(0)) plot.destroy()
  for (const host of hosts.splice(0)) host.remove()
  vi.restoreAllMocks()
})

describe('cross-section select plugin', () => {
  test.each([true, false])(
    'paints mouseover callouts above cross-section callouts (crosshair first: %s)',
    async (crosshairFirst) => {
      const section = crossSectionSelect(5, undefined, { x: 't', draggable: true })
      const mouseover = crosshair({ mode: 'x', labels: { x: 't' } })
      const plugins = crosshairFirst ? [mouseover, section] : [section, mouseover]
      const { plot } = await setup(section, { plugins })
      const check = () => {
        const crosshairLayer = plot.element.querySelector('[data-layer="crosshair"]')!
        const sectionLayer = plot.element.querySelector('[data-layer="cross-section-select"]')!
        expect(
          sectionLayer.compareDocumentPosition(crosshairLayer) & Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy()
        expect(
          plot.element.querySelector('[data-cross-section-hitbox]')?.getAttribute('pointer-events'),
        ).toBe('all')
      }
      plot.element.dispatchEvent(
        new PointerEvent('pointermove', {
          clientX: plot.scales.t.project(5),
          clientY: plot.scales.q.project(20),
          isPrimary: true,
        }),
      )
      await frame()
      expect(plot.element.querySelector('[data-crosshair-label="x"]')).not.toBeNull()
      expect(plot.element.querySelector('[data-cross-section-callout]')).not.toBeNull()
      check()
      plot.update({ plugins: [...plugins].reverse(), theme: 'dark', width: 600 })
      await frame()
      check()
      plot.update({ plugins: [mouseover] })
      plot.update({ plugins: [mouseover, section] })
      await frame()
      check()
      plot.update({ plugins: [section] })
      plot.update({ plugins: [section, mouseover] })
      await frame()
      check()
    },
  )

  test('themes cross-section labels and callouts without changing series colors', async () => {
    const host = document.createElement('div')
    const { plot } = await setup(undefined, { theme: 'dark', themeElement: host }, host)
    const check = (background: string, color: string) => {
      const callout = plot.element.querySelector('[data-cross-section-callout]')!
      expect(getComputedStyle(callout.querySelector('rect')!).fill).toBe(background)
      expect(getComputedStyle(callout.querySelector('text')!).fill).toBe(color)
      const labels = [...plot.element.querySelectorAll('[data-cross-section-entry]')]
      expect(labels).toHaveLength(2)
      for (const label of labels) {
        expect(getComputedStyle(label.querySelector('rect')!).fill).toBe(background)
      }
      expect(labels.map((label) => getComputedStyle(label.querySelector('text')!).fill)).toEqual([
        'rgb(22, 119, 166)',
        'rgb(213, 94, 0)',
      ])
    }
    check('rgb(0, 0, 0)', 'rgb(229, 229, 229)')
    plot.update({ theme: 'light' })
    await frame()
    check('rgb(255, 255, 255)', 'rgb(34, 34, 34)')
    plot.update({ theme: 'dark' })
    await frame()
    check('rgb(0, 0, 0)', 'rgb(229, 229, 229)')
    host.style.setProperty('--fews-chart-tooltip-background', '#123456')
    host.style.setProperty('--fews-chart-tooltip-color', '#fedcba')
    await vi.waitFor(() => expect(plot.theme.get().tooltipBackground).toBe('#123456'))
    await frame()
    check('rgb(18, 52, 86)', 'rgb(254, 220, 186)')
  })

  test('remeasures callouts and sample labels for initial and live theme fonts', async () => {
    const host = document.createElement('div')
    host.style.setProperty('--fews-chart-font-family', 'monospace')
    host.style.setProperty('--fews-chart-font-size', '24px')
    const { plot } = await setup(undefined, { themeElement: host }, host)
    const check = (fontSize: number, fontFamily: string) => {
      const groups = [
        plot.element.querySelector('[data-cross-section-callout]')!,
        ...plot.element.querySelectorAll('[data-cross-section-entry]'),
      ]
      expect(groups).toHaveLength(3)
      for (const [index, group] of groups.entries()) {
        const text = group.querySelector('text')!
        const box = group.querySelector('rect')!.getBBox()
        const content = text.getBBox()
        const padding = index === 0 ? 12 : fontSize + 8
        expect(getComputedStyle(text).fontFamily).toBe(fontFamily)
        expect(getComputedStyle(text).fontSize).toBe(`${fontSize}px`)
        expect(box.width).toBeCloseTo(text.getComputedTextLength() + padding)
        expect(box.height).toBe(fontSize + (index === 0 ? 10 : 8))
        expect(content.y).toBeGreaterThanOrEqual(box.y)
        expect(content.y + content.height).toBeLessThanOrEqual(box.y + box.height)
        const bounds = group.getBoundingClientRect()
        expect(bounds.top).toBeGreaterThanOrEqual(0)
        expect(bounds.bottom).toBeLessThanOrEqual(plot.size.get().height)
      }
    }
    check(24, 'monospace')
    host.style.setProperty('--fews-chart-font-size', '36px')
    await vi.waitFor(() => expect(plot.theme.get().fontSize).toBe(36))
    await frame()
    check(36, 'monospace')
    host.style.setProperty('--fews-chart-font-family', 'serif')
    await vi.waitFor(() => expect(plot.theme.get().fontFamily).toBe('serif'))
    await frame()
    check(36, 'serif')
  })

  test('renders a guide and sample values from each selected line', async () => {
    const { plot, interaction } = await setup()
    expect(plot.element.querySelector('[data-cross-section-line]')?.getAttribute('x1')).toBe(
      String(plot.scales.t.project(5)),
    )
    expect(interaction.currentData.get().map(({ id, data }) => [id, data])).toEqual([
      ['first', { x: 5, y: 20 }],
      ['second', { x: 10, y: 6 }],
    ])
    expect(
      [...plot.element.querySelectorAll('[data-cross-section-label]')].map(
        (node) => node.textContent,
      ),
    ).toEqual(['20.0', '6.0'])
    const labelTops = [...plot.element.querySelectorAll('[data-cross-section-entry]')].map(
      (node) => node.getBoundingClientRect().top,
    )
    expect(labelTops[0]).toBeLessThan(labelTops[1])
    expect(plot.element.querySelectorAll('[data-cross-section-stem]')).toHaveLength(2)
    const layer = plot.element.querySelector('[data-layer="cross-section-select"]')!
    const order = [...layer.children].map((child) => [...child.attributes].map((a) => a.name))
    expect(order.findIndex((names) => names.includes('data-cross-section-points'))).toBeGreaterThan(
      order.findIndex((names) => names.includes('data-cross-section-labels')),
    )

    interaction.update({ marks: [interaction.currentData.get()[0].mark] })
    await frame()
    expect(interaction.currentData.get()).toHaveLength(1)
    expect(plot.element.querySelectorAll('[data-cross-section-point]')).toHaveLength(1)
  })

  test('formats each sample value per mark with formatValue', async () => {
    const formatValue = vi.fn((value: number, context: CrossSectionValueContext) =>
      context.mark.id === 'first' ? `${value.toFixed(0)} hPa` : `${context.defaultText} m`,
    )
    const { plot, interaction, first, second } = await setup(
      crossSectionSelect(5, undefined, { x: 't', formatValue }),
    )
    const labels = () =>
      [...plot.element.querySelectorAll('[data-cross-section-label]')].map(
        (node) => node.textContent,
      )
    expect(labels()).toEqual(['20 hPa', '6.0 m'])
    expect(interaction.currentData.get().map(({ value }) => value)).toEqual(['20 hPa', '6.0 m'])
    expect(formatValue).toHaveBeenCalledWith(20, {
      mark: first,
      x: 5,
      index: 1,
      defaultText: '20.0',
    })
    expect(formatValue).toHaveBeenCalledWith(6, {
      mark: second,
      x: 10,
      index: 2,
      defaultText: '6.0',
    })

    // Interpolated samples report the selection as x and the index of the point before it.
    formatValue.mockClear()
    interaction.update({ interpolate: true })
    await frame()
    expect(
      formatValue.mock.calls.find(([, context]) => context.mark === second)?.[1],
    ).toMatchObject({
      x: 5,
      index: 1,
    })

    interaction.update({ formatValue: undefined })
    await frame()
    expect(labels()).toEqual(['20.0', '26.0'])
    expect(() => interaction.update({ formatValue: 'x' as never })).toThrow(/formatValue/)
  })

  test('clamps a drag to the selected scale domain and calls back on release only', async () => {
    const changed = vi.fn()
    const interaction = crossSectionSelect(5, changed, { x: 't', draggable: true })
    const { plot } = await setup(interaction)
    const handle = plot.element.querySelector('[data-cross-section-handle]')!
    const startX = plot.scales.t.project(5)
    pointer(plot, 'pointerdown', startX, handle)
    pointer(plot, 'pointermove', plot.scales.t.project(8), plot.element)
    expect(interaction.value.get()).toBeCloseTo(8)
    expect(changed).not.toHaveBeenCalled()
    pointer(plot, 'pointerup', plot.scales.t.project(8), plot.element)
    expect(changed).toHaveBeenCalledWith(expect.closeTo(8))

    pointer(plot, 'pointerdown', plot.scales.t.project(8), handle)
    pointer(plot, 'pointermove', 900, plot.element)
    pointer(plot, 'pointerup', 900, plot.element)
    expect(interaction.value.get()).toBe(10)
  })

  test('reports the dragged value once per animation frame with onDrag', async () => {
    const changed = vi.fn()
    const dragged = vi.fn()
    const interaction = crossSectionSelect(5, changed, { x: 't', draggable: true, onDrag: dragged })
    const { plot } = await setup(interaction)
    const handle = plot.element.querySelector('[data-cross-section-handle]')!
    pointer(plot, 'pointerdown', plot.scales.t.project(5), handle)
    pointer(plot, 'pointermove', plot.scales.t.project(6), plot.element)
    pointer(plot, 'pointermove', plot.scales.t.project(7), plot.element)
    expect(dragged).not.toHaveBeenCalled()
    await new Promise(requestAnimationFrame)
    expect(dragged).toHaveBeenCalledTimes(1)
    expect(dragged).toHaveBeenLastCalledWith(expect.closeTo(7))
    expect(changed).not.toHaveBeenCalled()

    // A pending frame is flushed on release, before the release callback.
    pointer(plot, 'pointermove', plot.scales.t.project(8), plot.element)
    pointer(plot, 'pointerup', plot.scales.t.project(8), plot.element)
    expect(dragged).toHaveBeenCalledTimes(2)
    expect(dragged).toHaveBeenLastCalledWith(expect.closeTo(8))
    expect(changed).toHaveBeenCalledTimes(1)
    expect(dragged.mock.invocationCallOrder[1]).toBeLessThan(changed.mock.invocationCallOrder[0])
    await frame()
    expect(dragged).toHaveBeenCalledTimes(2)

    // setValue does not report a drag; onDrag must be a function.
    interaction.setValue(3)
    await frame()
    expect(dragged).toHaveBeenCalledTimes(2)
    expect(() => interaction.update({ onDrag: 1 as never })).toThrow(/onDrag must be a function/)
  })

  test('drags from the guide line and from the handle below the plot area', async () => {
    const interaction = crossSectionSelect(5, undefined, { x: 't', draggable: true })
    const { plot } = await setup(interaction)
    const hitLine = plot.element.querySelector('[data-cross-section-hitline]')!
    expect(hitLine.getAttribute('pointer-events')).toBe('stroke')
    pointer(plot, 'pointerdown', plot.scales.t.project(5), hitLine)
    pointer(plot, 'pointermove', plot.scales.t.project(7), plot.element)
    pointer(plot, 'pointerup', plot.scales.t.project(7), plot.element)
    expect(interaction.value.get()).toBeCloseTo(7)

    const callout = plot.element.querySelector('[data-cross-section-hitbox]')!
    expect(callout.getAttribute('pointer-events')).toBe('all')
    callout.dispatchEvent(
      new PointerEvent('pointerdown', {
        clientX: plot.scales.t.project(7),
        clientY: 299,
        pointerId: 1,
        button: 0,
        isPrimary: true,
        bubbles: true,
        cancelable: true,
      }),
    )
    pointer(plot, 'pointermove', plot.scales.t.project(3), plot.element)
    pointer(plot, 'pointerup', plot.scales.t.project(3), plot.element)
    expect(interaction.value.get()).toBeCloseTo(3)

    interaction.update({ draggable: false })
    await frame()
    expect(hitLine.getAttribute('pointer-events')).toBe('none')
  })

  test('keeps labels of many lines clear of each other and of highlighted points', async () => {
    const marks = Array.from({ length: 6 }, (_, k) =>
      line({
        id: `line-${k}`,
        x: 't',
        y: 'q',
        xValues: [0, 5, 10],
        yValues: [10, 20 + k * 0.8, 10],
      }),
    )
    const interaction = crossSectionSelect(5, undefined, { x: 't' })
    const { plot } = await setup(interaction, { marks })
    const labels = [...plot.element.querySelectorAll('[data-cross-section-entry] rect')].map(
      (node) => node.getBoundingClientRect(),
    )
    const points = [...plot.element.querySelectorAll('[data-cross-section-point]')].map((node) =>
      node.getBoundingClientRect(),
    )
    expect(labels).toHaveLength(6)
    const overlaps = (a: DOMRect, b: DOMRect) =>
      a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
    for (const [index, label] of labels.entries()) {
      for (const other of labels.slice(index + 1)) expect(overlaps(label, other)).toBe(false)
      for (const point of points) expect(overlaps(label, point)).toBe(false)
    }
  })

  test.each([
    [12, 400],
    [30, 300],
    [30, 900],
  ])(
    'keeps the labels of %i lines in the order of their points (height %i)',
    async (count, height) => {
      // The last lines are close together near the top, the others far apart or equal.
      const values = Array.from({ length: count }, (_, k) =>
        k % 3 === 0 ? 38 - k * 0.1 : ((k * 7) % count) * (20 / count) + (k % 2),
      )
      values[4] = values[1]
      const interaction = crossSectionSelect(5, undefined, { x: 't' })
      const { plot } = await setup(interaction, {
        height,
        marks: values.map((value, k) =>
          line({ id: `line-${k}`, x: 't', y: 'q', xValues: [0, 5, 10], yValues: [10, value, 10] }),
        ),
      })
      const region = plot.regions.get().plot
      for (const selected of [5, 9.9]) {
        interaction.setValue(selected)
        await frame()
        const boxes = [...plot.element.querySelectorAll('[data-cross-section-entry]')]
          .map((entry) => ({
            id: entry.querySelector<SVGElement>('[data-cross-section-label]')!.dataset
              .crossSectionLabel,
            top: Number(/ ([\d.]+)\)/.exec(entry.getAttribute('transform')!)![1]),
            height: Number(entry.querySelector('rect')!.getAttribute('height')),
          }))
          .sort((a, b) => a.top - b.top)
        const expected = [...interaction.currentData.get()].sort((a, b) => a.y - b.y)
        expect(boxes.map(({ id }) => id)).toEqual(expected.map(({ id }) => id))
        expect(boxes[0].top).toBeGreaterThanOrEqual(region.y)
        const last = boxes.at(-1)!
        expect(last.top + last.height).toBeLessThanOrEqual(region.y + region.height + 0.01)
        if (count * (last.height + 4) > region.height) continue
        for (const [index, box] of boxes.slice(1).entries()) {
          expect(box.top - boxes[index].top).toBeGreaterThanOrEqual(box.height + 3.99)
        }
      }
    },
  )

  test('does not let selector dragging start pan or brush gestures', async () => {
    const interaction = crossSectionSelect(5, undefined, { x: 't', draggable: true })
    const brushSelection = brush({ mode: 'x', modifier: ModifierKey.None })
    const { plot } = await setup(interaction, {
      plugins: [pan({ mode: 'x' }), brushSelection, interaction],
    })
    const handle = plot.element.querySelector('[data-cross-section-handle]')!
    const initialDomain = plot.options.get().resolved.scales.t.domain.get()
    const x = plot.scales.t.project(5)
    pointer(plot, 'pointerdown', x, handle)
    pointer(plot, 'pointermove', plot.scales.t.project(8), plot.element)
    pointer(plot, 'pointerup', plot.scales.t.project(8), plot.element)

    expect(plot.options.get().resolved.scales.t.domain.get()).toBe(initialDomain)
    expect(brushSelection.selection.get()).toBeUndefined()
    expect(interaction.value.get()).toBeCloseTo(8)
  })

  test('supports explicit value changes, hides out-of-domain values and cleans up', async () => {
    const { plot, interaction } = await setup()
    interaction.setValue(20)
    await frame()
    expect(
      plot.element.querySelector('[data-layer="cross-section-select"]')?.getAttribute('display'),
    ).toBe('none')
    expect(interaction.currentData.get()).toEqual([])
    interaction.setValue(0)
    await frame()
    expect(
      plot.element.querySelector('[data-layer="cross-section-select"]')?.getAttribute('display'),
    ).toBeNull()

    plot.update({ plugins: [] })
    await frame()
    expect(plot.element.querySelector('[data-layer="cross-section-select"]')).toBeNull()
  })

  describe('interpolate', () => {
    const at = (interaction: ReturnType<typeof crossSectionSelect>) =>
      interaction.currentData.get().map(({ id, data, value }) => [id, data, value])

    test('samples each drawn line at the selection and places the marker on it', async () => {
      const { plot, interaction } = await setup(
        crossSectionSelect(2.5, undefined, { x: 't', interpolate: true }),
      )
      expect(at(interaction)).toEqual([
        ['first', { x: 2.5, y: 11 }, '11.0'],
        ['second', { x: 2.5, y: 21.75 }, '21.8'],
      ])
      const [first] = interaction.currentData.get()
      expect(first.index).toBe(0)
      expect(first.x).toBeCloseTo(plot.scales.t.project(2.5))
      expect(first.y).toBeCloseTo(plot.scales.q.project(11))
    })

    test('keeps the point itself when the selection is on one', async () => {
      const { interaction } = await setup(
        crossSectionSelect(5, undefined, { x: 't', interpolate: true }),
      )
      expect(at(interaction)).toEqual([
        ['first', { x: 5, y: 20 }, '20.0'],
        ['second', { x: 5, y: 26 }, '26.0'],
      ])
      expect(interaction.currentData.get()[0].index).toBe(1)
    })

    test('has no point outside a line or next to a missing value', async () => {
      const marks = [
        line({ id: 'late', x: 't', y: 'q', xValues: [4, 8], yValues: [1, 2] }),
        line({ id: 'early', x: 't', y: 'q', xValues: [0, 2], yValues: [1, 2] }),
        line({ id: 'gap', x: 't', y: 'q', xValues: [0, 2, 4, 6], yValues: [1, NaN, 3, 4] }),
        line({ id: 'after-gap', x: 't', y: 'q', xValues: [0, 2, 4, 6], yValues: [1, NaN, 3, 4] }),
      ]
      const { interaction } = await setup(
        crossSectionSelect(3, undefined, { x: 't', interpolate: true, marks: marks.slice(0, 3) }),
        { marks },
      )
      expect(at(interaction)).toEqual([])
      interaction.setValue(5)
      await frame()
      expect(at(interaction).map(([id]) => id)).toEqual(['late', 'gap'])
    })

    test('follows a log scale, where the drawn line is straight between the logarithms', async () => {
      const marks = [line({ id: 'log', x: 't', y: 'q', xValues: [0, 10], yValues: [1, 100] })]
      const { plot, interaction } = await setup(
        crossSectionSelect(5, undefined, { x: 't', interpolate: true }),
        {
          marks,
          scales: { t: linearScale({ domain: [0, 10] }), q: logScale({ domain: [1, 100] }) },
        },
      )
      const [point] = interaction.currentData.get()
      expect(point.data.y).toBeCloseTo(10)
      expect(point.y).toBeCloseTo(plot.scales.q.project(10))
    })

    test('is off by default, can change live and must be boolean', async () => {
      const { interaction } = await setup(crossSectionSelect(2.5, undefined, { x: 't' }))
      expect(at(interaction)[0]).toEqual(['first', { x: 5, y: 20 }, '20.0'])
      interaction.update({ interpolate: true })
      await frame()
      expect(at(interaction)[0]).toEqual(['first', { x: 2.5, y: 11 }, '11.0'])
      expect(() => interaction.update({ interpolate: 1 as unknown as boolean })).toThrow(
        'interpolate must be boolean',
      )
    })
  })

  describe('missing', () => {
    const entries = (plot: Plot) => [
      ...plot.element.querySelectorAll<SVGGElement>('[data-cross-section-entry]'),
    ]
    const markers = (plot: Plot) => [...plot.element.querySelectorAll('[data-cross-section-point]')]
    const ended = (plot: Plot) => plot.element.querySelectorAll('[data-cross-section-ended]')
    const hourly = (id: string, from: number, values: number[], x = 't') =>
      line({
        id,
        x,
        y: 'q',
        xValues: values.map((_, index) => from + index),
        yValues: values,
        digits: 1,
        stroke: { b: '#d55e00', middle: '#009e73', low: '#cc79a7' }[id] ?? '#1677a6',
      })
    const summary = (interaction: ReturnType<typeof crossSectionSelect>) =>
      interaction.currentData.get().map(({ id, data, ended }) => [id, data.x, data.y, !!ended])

    test('falls back to the last value by default, and marks a series as ended on request', async () => {
      const interaction = crossSectionSelect(7, undefined, { x: 't' })
      const marks = [hourly('a', 0, [10, 11, 12]), hourly('b', 5, [30, 31, 32, 33])]
      const { plot } = await setup(interaction, { marks })
      expect(summary(interaction)).toEqual([
        ['a', 2, 12, false],
        ['b', 7, 32, false],
      ])
      expect(ended(plot)).toHaveLength(0)

      const formatEndedAt = vi.fn((value: number) => `at ${value}`)
      interaction.update({ missing: 'ended', formatEndedAt })
      await frame()
      expect(summary(interaction)).toEqual([
        ['a', 2, 12, true],
        ['b', 7, 32, false],
      ])
      expect(formatEndedAt).toHaveBeenCalledWith(2, { mark: marks[0], defaultText: '2' })
      expect(entries(plot).map((entry) => entry.textContent)).toEqual(['32.0', '12.0 · at 2'])
      expect(ended(plot)).toHaveLength(1)
      expect(ended(plot)[0].getAttribute('stroke')).toBe('#1677a6')
      expect(ended(plot)[0].getAttribute('fill')).toContain('--fews-chart-background')
      const [current, old] = entries(plot).map((entry) => entry.querySelector('text')!)
      expect(current.getAttribute('fill')).toBe('#d55e00')
      expect(old.getAttribute('fill')).toBe(mutedTooltipColor(plot.theme.get()))
      expect(old.getAttribute('fill')).not.toBe(plot.theme.get().tooltipColor)

      interaction.update({ missing: 'hide' })
      await frame()
      expect(summary(interaction)).toEqual([['b', 7, 32, false]])
      expect(markers(plot)).toHaveLength(1)

      // Series b has not started yet.
      interaction.update({ missing: 'ended' })
      interaction.setValue(1)
      await frame()
      expect(summary(interaction)).toEqual([['a', 1, 11, false]])
    })

    test('shows nothing in a gap, and uses the tolerance when it is set', async () => {
      const interaction = crossSectionSelect(2, undefined, { x: 't', missing: 'ended' })
      const marks = [hourly('a', 0, [10, 11, NaN, NaN, 14, 15, NaN, NaN])]
      await setup(interaction, { marks })
      expect(summary(interaction)).toEqual([])
      interaction.setValue(7)
      await frame()
      expect(summary(interaction)).toEqual([['a', 5, 15, true]])
      interaction.update({ tolerance: 2 })
      await frame()
      expect(summary(interaction)).toEqual([['a', 5, 15, false]])
      interaction.setValue(2)
      await frame()
      expect(summary(interaction)).toEqual([['a', 1, 11, false]])
      interaction.setValue(3)
      await frame()
      expect(summary(interaction)).toEqual([['a', 4, 14, false]])
    })

    test('keeps interpolating between valid points only', async () => {
      const interaction = crossSectionSelect(0.5, undefined, {
        x: 't',
        missing: 'ended',
        interpolate: true,
      })
      const marks = [hourly('a', 0, [10, 12, NaN, 14, 16])]
      await setup(interaction, { marks })
      expect(summary(interaction)).toEqual([['a', 0.5, 11, false]])
      // Beside a missing value there is no line; the nearest value counts, like in the tooltip.
      interaction.setValue(1.4)
      await frame()
      expect(summary(interaction)).toEqual([['a', 1, 12, false]])
      interaction.setValue(1.8)
      await frame()
      expect(summary(interaction)).toEqual([])
      interaction.setValue(4)
      await frame()
      expect(summary(interaction)).toEqual([['a', 4, 16, false]])
      interaction.setValue(4.5)
      await frame()
      expect(summary(interaction)).toEqual([['a', 4, 16, true]])
    })

    test('merges equal values at the same place', async () => {
      const interaction = crossSectionSelect(8, undefined, {
        x: 't',
        missing: 'ended',
        labelColor: 'neutral',
      })
      const { plot } = await setup(interaction, {
        marks: [hourly('a', 0, [1, 2, 20, 20]), hourly('b', 0, [3, 4, 20, 20])],
      })
      expect(entries(plot)).toHaveLength(1)
      expect(entries(plot)[0].textContent).toBe('20.0 · 3')
      expect(entries(plot)[0].querySelectorAll('[data-cross-section-swatch]')).toHaveLength(2)
      expect(ended(plot)).toHaveLength(2)
      expect(plot.element.querySelectorAll('[data-cross-section-stem]')).toHaveLength(1)
    })

    test.each(['neutral', 'series'] as const)(
      'puts series that ended together in one box with the time once (%s)',
      async (labelColor) => {
        const interaction = crossSectionSelect(8, undefined, {
          x: 't',
          missing: 'ended',
          labelColor,
          formatEndedAt: (value) => `at ${value}`,
        })
        const { plot } = await setup(interaction, {
          marks: [
            hourly('low', 0, [1, 2, 3, 8]),
            hourly('high', 0, [1, 2, 3, 30]),
            hourly('middle', 0, [1, 2, 3, 18]),
            hourly('later', 2, [35, 36, 37, 38]),
            hourly('current', 0, [1, 2, 3, 4, 5, 6, 7, 8, 9]),
          ],
        })
        const texts = entries(plot).map((entry) =>
          [...entry.querySelectorAll('text')].map((text) => text.textContent),
        )
        expect(texts).toEqual([['9.0'], ['38.0 · at 5'], ['30.0', '18.0', '8.0', 'at 3']])
        const box = entries(plot)[2]
        expect(box.querySelectorAll('[data-cross-section-time]')).toHaveLength(1)
        // Text of ended series is muted, so each row has a mark in the color of its own series.
        const colors = [...box.querySelectorAll('[data-cross-section-swatch]')].map((swatch) =>
          swatch.getAttribute('stroke'),
        )
        expect(colors).toEqual(['#1677a6', '#009e73', '#cc79a7'])
        const background = box.querySelector('rect')!.getBoundingClientRect()
        for (const text of box.querySelectorAll('text')) {
          const rect = text.getBoundingClientRect()
          expect(rect.left).toBeGreaterThanOrEqual(background.left)
          expect(rect.right).toBeLessThanOrEqual(background.right)
          expect(text.getAttribute('fill')).toBe(mutedTooltipColor(plot.theme.get()))
        }
        expect(plot.element.querySelectorAll('[data-cross-section-stem]')).toHaveLength(5)
      },
    )

    test('uses more columns when a box is too high, and keeps every marker', async () => {
      const interaction = crossSectionSelect(8, undefined, { x: 't', missing: 'ended' })
      const { plot } = await setup(interaction, {
        marks: Array.from({ length: 20 }, (_, k) => hourly(`s${k}`, 0, [1, 2, 3, 2 + k * 1.9])),
      })
      expect(ended(plot)).toHaveLength(20)
      expect(entries(plot)).toHaveLength(1)
      const rows = [...entries(plot)[0].querySelectorAll('[data-cross-section-label]')]
      expect(rows).toHaveLength(20)
      expect(new Set(rows.map((row) => row.getAttribute('y'))).size).toBe(10)
      const box = entries(plot)[0].getBoundingClientRect()
      const origin = plot.element.parentElement!.getBoundingClientRect()
      const region = plot.regions.get().plot
      expect(box.height).toBeLessThanOrEqual(region.height)
      expect(box.top - origin.top).toBeGreaterThanOrEqual(region.y - 1)
    })

    test('leaves out crowded labels, keeping every marker', async () => {
      const interaction = crossSectionSelect(9.5, undefined, { x: 't', missing: 'ended' })
      const { plot } = await setup(interaction, {
        marks: Array.from({ length: 30 }, (_, k) =>
          line({
            id: `s${k}`,
            x: 't',
            y: 'q',
            xValues: [3 + k * 0.1, 3.5 + k * 0.1],
            yValues: [1, 20 + (k % 3)],
          }),
        ),
      })
      expect(ended(plot)).toHaveLength(30)
      const boxes = entries(plot).map((entry) => entry.getBoundingClientRect())
      expect(boxes.length).toBeGreaterThan(1)
      expect(boxes.length).toBeLessThan(30)
      expect(plot.element.querySelectorAll('[data-cross-section-stem]')).toHaveLength(boxes.length)
      for (const [index, box] of boxes.entries()) {
        for (const other of boxes.slice(index + 1)) {
          expect(
            box.left < other.right &&
              other.left < box.right &&
              box.top < other.bottom &&
              other.top < box.bottom,
          ).toBe(false)
        }
      }
    })

    test('shows no ended marker outside a zoomed domain', async () => {
      const interaction = crossSectionSelect(8, undefined, { x: 't', missing: 'ended' })
      const { plot } = await setup(interaction, {
        marks: [hourly('a', 0, [10, 11, 12])],
        scales: { t: linearScale({ domain: [5, 10] }), q: linearScale({ domain: [0, 40] }) },
      })
      expect(markers(plot)).toHaveLength(0)
      expect(interaction.currentData.get()).toEqual([])
    })
  })

  test('shows values in neutral text with a mark in the series color', async () => {
    const interaction = crossSectionSelect(5, undefined, { x: 't', labelColor: 'neutral' })
    const { plot } = await setup(interaction)
    const labels = [...plot.element.querySelectorAll('[data-cross-section-entry]')]
    expect(labels).toHaveLength(2)
    const colors = labels.map((label) => {
      expect(label.querySelector('text')!.getAttribute('fill')).toBe(plot.theme.get().tooltipColor)
      return label.querySelector('[data-cross-section-swatch]')!.getAttribute('fill')
    })
    expect(new Set(colors)).toEqual(new Set(['#1677a6', '#d55e00']))
    interaction.update({ labelColor: 'series' })
    await frame()
    expect(plot.element.querySelector('[data-cross-section-swatch]')).toBeNull()
  })

  test('draws no value labels with showLabels: false, and keeps the rest', async () => {
    const interaction = crossSectionSelect(5, undefined, { x: 't', showLabels: false })
    const { plot } = await setup(interaction)
    const count = (name: string) => plot.element.querySelectorAll(`[data-cross-section-${name}]`)
    expect(count('entry')).toHaveLength(0)
    expect(count('stem')).toHaveLength(0)
    expect(count('point')).toHaveLength(2)
    expect(count('callout')).toHaveLength(1)
    expect(interaction.currentData.get().map(({ value }) => value)).toEqual(['20.0', '6.0'])
    interaction.update({ showLabels: true })
    await frame()
    expect(count('entry')).toHaveLength(2)
    interaction.update({ showLabels: false })
    await frame()
    expect(count('entry')).toHaveLength(0)
    expect(() => interaction.update({ showLabels: 'no' as never })).toThrow('showLabels')
  })

  test('rejects unknown modes, tolerances and label colors', () => {
    const create = (options: object) => () => crossSectionSelect(5, undefined, options)
    expect(create({ missing: 'other' })).toThrow('crossSectionSelect.missing')
    expect(create({ tolerance: -1 })).toThrow('crossSectionSelect.tolerance')
    expect(create({ tolerance: Infinity })).toThrow('crossSectionSelect.tolerance')
    expect(create({ labelColor: 'red' })).toThrow('crossSectionSelect.labelColor')
    expect(create({ formatEndedAt: 'x' })).toThrow('crossSectionSelect.formatEndedAt')
  })

  test('rejects invalid options and incompatible plot targets atomically', async () => {
    const interaction = crossSectionSelect(5, undefined, { x: 't' })
    const { first } = await setup(interaction)
    expect(() => interaction.setValue(Number.NaN)).toThrow('finite number')
    expect(() => interaction.update({ x: 'missing' })).toThrow('continuous x-direction scale')
    expect(() =>
      interaction.update({ marks: [line({ x: 't', y: 'q', xValues: [], yValues: [] })] }),
    ).toThrow('included in plot.marks')
    expect(interaction.value.get()).toBe(5)
    expect(interaction.options.get().resolved.x).toBe('t')
    expect(() => interaction.update({ marks: [first] })).not.toThrow()
  })
})
