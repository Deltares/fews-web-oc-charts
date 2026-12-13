import { afterEach, describe, expect, test, vi } from 'vite-plus/test'
import {
  alignGroup,
  axis,
  createPlot,
  createTable,
  histogram,
  line,
  linearScale,
  type Plot,
} from '../../src/index.js'

const plots: Plot[] = []
const hosts: HTMLElement[] = []
function host() {
  const element = document.createElement('div')
  document.body.append(element)
  hosts.push(element)
  return element
}
async function frame() {
  await new Promise(requestAnimationFrame)
  await new Promise(requestAnimationFrame)
}
afterEach(() => {
  plots.splice(0).forEach((current) => current.destroy())
  hosts.splice(0).forEach((element) => element.remove())
  vi.restoreAllMocks()
})

const positions = ['bottom', 'top', 'left', 'right'] as const

/** A bounding box in SVG coordinates. */
function box(element: Element) {
  const svg = element.closest('svg')!.getBoundingClientRect()
  const rect = element.getBoundingClientRect()
  return {
    top: rect.top - svg.top,
    bottom: rect.bottom - svg.top,
    left: rect.left - svg.left,
    right: rect.right - svg.left,
  }
}
/** The union of the tick label boxes of the axis at `position`. */
function tickLabels(element: HTMLElement, position: string) {
  const boxes = [
    ...element.querySelectorAll(`[data-position="${position}"] text:not([data-axis-caption])`),
  ]
    .filter((text) => text.textContent)
    .map(box)
  expect(boxes.length).toBeGreaterThan(0)
  return {
    top: Math.min(...boxes.map((b) => b.top)),
    bottom: Math.max(...boxes.map((b) => b.bottom)),
    left: Math.min(...boxes.map((b) => b.left)),
    right: Math.max(...boxes.map((b) => b.right)),
  }
}
function caption(element: HTMLElement, position: string) {
  return box(element.querySelector(`[data-position="${position}"] [data-axis-caption]`)!)
}
function insetPlot(options: Partial<Parameters<typeof createPlot>[1]>) {
  const element = host()
  const current = createPlot(element, {
    width: 300,
    height: 200,
    axisLayout: 'inset',
    directions: { x: 'x', y: 'y' },
    scales: { x: linearScale(), y: linearScale() },
    marks: [line({ x: 'x', y: 'y', xValues: [0, 1], yValues: [0, 1] })],
    ...options,
  })
  plots.push(current)
  return { element, current }
}

describe('inset default-style axes (#316)', () => {
  test.each(
    positions.flatMap((position) => [true, false].map((auto) => [position, auto] as const)),
  )('renders a %s axis with autoMargins %s', async (position, autoMargins) => {
    const errors = vi.spyOn(console, 'error')
    const horizontal = position === 'bottom' || position === 'top'
    const element = host()
    const current = createPlot(element, {
      width: 220,
      height: 300,
      axisLayout: 'inset',
      autoMargins,
      directions: { x: 'x', y: 'y' },
      scales: { x: linearScale(), y: linearScale() },
      axes: [axis(horizontal ? 'x' : 'y', { position, tickCount: 3, label: 'Value' })],
      marks: [line({ x: 'x', y: 'y', xValues: [0, 1], yValues: [0, 1] })],
    })
    plots.push(current)
    await frame()
    await frame()
    expect(errors).not.toHaveBeenCalled()
    expect(element.querySelectorAll('[data-mark]').length).toBeGreaterThan(0)
    const group = element.querySelector(`[data-position="${position}"]`)!
    const labels = [...group.querySelectorAll('text:not([data-axis-caption])')]
    expect(labels.length).toBeGreaterThan(0)
    expect(group.querySelector('[data-axis-caption]')?.textContent).toBe('Value')
    const { plot, margins } = current.regions.get()
    // Inset axes reserve no bands: the plot fills the size minus the margins.
    expect(plot.width).toBe(220 - margins.left - margins.right)
    expect(plot.height).toBe(300 - margins.top - margins.bottom)
    // Ticks sit in the margin beside the plot edge, like classic inset axes.
    const svg = element.querySelector('svg')!.getBoundingClientRect()
    for (const label of labels) {
      const box = label.getBoundingClientRect()
      if (position === 'bottom')
        expect(box.top - svg.top).toBeGreaterThanOrEqual(plot.y + plot.height)
      if (position === 'top') expect(box.bottom - svg.top).toBeLessThanOrEqual(plot.y)
      if (position === 'left') expect(box.right - svg.left).toBeLessThanOrEqual(plot.x)
      if (position === 'right')
        expect(box.left - svg.left).toBeGreaterThanOrEqual(plot.x + plot.width)
    }
    if (autoMargins) {
      expect(margins[position]).toBeGreaterThan(8)
      // The automatic margin holds the ticks, labels and caption.
      const box = group.getBoundingClientRect()
      if (position === 'top') expect(box.top).toBeGreaterThanOrEqual(svg.top)
      if (position === 'bottom') expect(box.bottom).toBeLessThanOrEqual(svg.bottom)
      if (position === 'left') expect(box.left).toBeGreaterThanOrEqual(svg.left)
      if (position === 'right') expect(box.right).toBeLessThanOrEqual(svg.right)
    } else expect(margins[position]).toBe(8)
  })

  test.each([true, false])(
    'fits a 220x56 histogram with an inset bottom axis (autoMargins %s)',
    async (autoMargins) => {
      const errors = vi.spyOn(console, 'error')
      const element = host()
      const current = createPlot(element, {
        width: 220,
        height: 56,
        axisLayout: 'inset',
        autoMargins,
        ...(autoMargins ? {} : { margins: { top: 4, right: 8, bottom: 24, left: 8 } }),
        scales: { x: linearScale(), y: linearScale() },
        axes: [axis('x', { position: 'bottom', tickCount: 3 })],
        marks: [
          histogram(createTable({ sample: [0.2, 0.4, 1.1, 1.5, 1.6, 2.7] }), {
            x: 'sample',
            scales: { x: 'x', y: 'y' },
            bins: [0, 1, 2, 3],
          }),
        ],
      })
      plots.push(current)
      await frame()
      await frame()
      expect(errors).not.toHaveBeenCalled()
      const bars = element.querySelectorAll('[data-mark] rect, [data-mark] path')
      expect(bars.length).toBeGreaterThan(0)
      const { plot, margins } = current.regions.get()
      expect(plot.height).toBe(56 - margins.top - margins.bottom)
      // An outside axis with default margins leaves 16 px; inset leaves 24 px (28 px with
      // explicit 4/24 margins).
      expect(plot.height).toBe(autoMargins ? 24 : 28)
      const svg = element.querySelector('svg')!.getBoundingClientRect()
      for (const label of element.querySelectorAll('[data-position="bottom"] text')) {
        const box = label.getBoundingClientRect()
        expect(box.top - svg.top).toBeGreaterThanOrEqual(plot.y + plot.height)
        expect(box.bottom - svg.top).toBeLessThanOrEqual(56)
      }
    },
  )

  test.each(['default', 'classic'] as const)(
    'puts the title above a top %s axis, clear of its ticks and the plot',
    async (style) => {
      const { element, current } = insetPlot({
        title: 'Title',
        autoMargins: true,
        axes: [axis('x', { position: 'top', tickCount: 3, style })],
      })
      for (let i = 0; i < 3; i += 1) await frame()
      const { plot, title } = current.regions.get()
      const titleBox = box(
        [...element.querySelectorAll('text')].find((text) => text.textContent === 'Title')!,
      )
      const labels = tickLabels(element, 'top')
      expect(titleBox.bottom).toBeLessThanOrEqual(labels.top)
      expect(labels.bottom).toBeLessThanOrEqual(plot.y)
      expect(title.y + title.height).toBeLessThanOrEqual(labels.top)
      expect(titleBox.top).toBeGreaterThanOrEqual(0)
    },
  )

  test('places captions just outside the tick labels when the margins are small', async () => {
    const { element } = insetPlot({
      autoMargins: false,
      axes: [
        axis('x', { position: 'bottom', tickCount: 3, label: 'Distance' }),
        axis('y', { position: 'left', tickCount: 3, label: 'Depth' }),
      ],
    })
    await frame()
    const left = tickLabels(element, 'left')
    const depth = caption(element, 'left')
    expect(depth.right).toBeLessThanOrEqual(left.left)
    expect(left.left - depth.right).toBeLessThan(10)
    const bottom = tickLabels(element, 'bottom')
    const distance = caption(element, 'bottom')
    expect(distance.top).toBeGreaterThanOrEqual(bottom.bottom)
    expect(distance.top - bottom.bottom).toBeLessThan(10)
  })

  test('keeps the caption clear of the tick labels in a margin narrower than the axis', async () => {
    const { element } = insetPlot({
      autoMargins: false,
      margins: { top: 8, right: 8, bottom: 24, left: 8 },
      axes: [axis('x', { position: 'bottom', tickCount: 3, label: 'Distance' })],
    })
    await frame()
    const labels = tickLabels(element, 'bottom')
    expect(caption(element, 'bottom').top).toBeGreaterThanOrEqual(labels.bottom)
  })

  test('keeps the caption beside the tick labels in a margin widened by alignment', async () => {
    const alignment = alignGroup()
    const { element, current } = insetPlot({
      align: alignment,
      autoMargins: true,
      axes: [axis('y', { position: 'left', tickCount: 3, label: 'Depth' })],
    })
    const wide = host()
    plots.push(
      createPlot(wide, {
        align: alignment,
        width: 300,
        height: 200,
        scales: { y: linearScale() },
        axes: [axis('y', { position: 'left', format: () => 'a long label to widen the group' })],
      }),
    )
    for (let i = 0; i < 4; i += 1) await frame()
    expect(current.regions.get().plot.x).toBeGreaterThan(100)
    const labels = tickLabels(element, 'left')
    const depth = caption(element, 'left')
    expect(depth.right).toBeLessThanOrEqual(labels.left)
    expect(labels.left - depth.right).toBeLessThan(10)
  })

  test('does not grow the margin for an axis that crosses the plot', async () => {
    const { current } = insetPlot({
      autoMargins: true,
      axes: [
        axis('y', {
          position: 'left',
          crossAt: { scale: 'x', value: 0.5 },
          format: () => 'a long crossing label',
        }),
      ],
    })
    await frame()
    const { plot } = current.regions.get()
    expect(plot.x).toBe(8)
    expect(plot.width).toBe(284)
  })
})
