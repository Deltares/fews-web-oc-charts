import { afterEach, describe, expect, test, vi } from 'vite-plus/test'
import {
  axis,
  createPlot,
  crossSectionSelect,
  currentTime,
  legendSymbolPrimitives,
  line,
  linearScale,
  plotToSvg,
  rule,
  sharedClock,
  timeMarkers,
  timeScale,
  type Plot,
  type PlotConfig,
} from '../../src/index.js'
import { rgb } from 'd3-color'

const plots: Plot[] = []

function luminance(color: string) {
  const { r, g, b } = rgb(color)
  const [red, green, blue] = [r, g, b].map((channel) => {
    const value = channel / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}

function contrastRatio(a: string, b: string) {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y)
  return (high + 0.05) / (low + 0.05)
}

async function frames(count = 3) {
  for (let index = 0; index < count; index += 1) await new Promise(requestAnimationFrame)
}

afterEach(() => {
  for (const plot of plots.splice(0)) {
    const host = plot.element.parentElement
    plot.destroy()
    host?.remove()
  }
  vi.restoreAllMocks()
})

const level = (id: string, value: number, options: Partial<Parameters<typeof rule>[0]> = {}) =>
  rule({ id, scale: 'y', value, stroke: '#ff0000', text: `Level ${id}`, ...options })

async function setup(marks: PlotConfig['marks'], config: PlotConfig = {}) {
  const host = document.createElement('div')
  document.body.append(host)
  const plot = createPlot(host, {
    width: 500,
    height: 300,
    scales: { x: timeScale({ domain: [0, 1000] }), y: linearScale({ domain: [0, 10] }) },
    directions: { x: 'x', y: 'y' },
    axes: [axis('x', { position: 'bottom' }), axis('y', { position: 'left' })],
    marks,
    ...config,
  })
  plots.push(plot)
  await frames()
  return plot
}

const labelNodes = (plot: Plot) => [
  ...plot.element.querySelectorAll<SVGGElement>('[data-rule-label]:not([display="none"])'),
]
const ids = (plot: Plot) => labelNodes(plot).map((node) => node.dataset.markId)
const label = (plot: Plot, id: string) =>
  labelNodes(plot).find((node) => node.dataset.markId === id)!
const lineOf = (plot: Plot, id: string) =>
  plot.element.querySelector<SVGLineElement>(`[data-mark="rule"][data-mark-id="${id}"]`)!
const outlineOf = (plot: Plot, id: string) =>
  lineOf(plot, id).previousElementSibling as SVGLineElement

function box(plot: Plot, node: Element) {
  const origin = plot.element.getBoundingClientRect()
  const rect = node.getBoundingClientRect()
  return new DOMRect(rect.x - origin.x, rect.y - origin.y, rect.width, rect.height)
}

describe('text of rules', () => {
  test('is off by default, and separate from the name in the legend', async () => {
    const plot = await setup([level('a', 5, { text: undefined, label: 'Name' })])
    expect(plot.element.querySelector('[data-layer="rule-labels"]')).toBeNull()
    plot.update({ marks: [level('a', 5, { label: 'Name', text: 'Drawn' })] })
    await frames()
    expect(label(plot, 'a').textContent).toBe('Drawn')
    expect(plot.legend.entries.get().map((entry) => entry.label)).toEqual(['Name'])
  })

  test('is on its line at the edge that was asked for, also after zoom and resize', async () => {
    const plot = await setup([
      level('right', 8),
      level('left', 5, { textAnchor: 'start' }),
      rule({ id: 'top', scale: 'x', value: 400, text: 'Top', textAnchor: 'start' }),
      rule({ id: 'bottom', scale: 'x', value: 700, text: 'Bottom' }),
    ])
    const check = () => {
      const region = plot.regions.get().plot
      const { x, y } = plot.scales
      const [right, left, top, bottom] = ['right', 'left', 'top', 'bottom'].map((id) =>
        box(plot, label(plot, id)),
      )
      expect(right.right).toBeCloseTo(region.x + region.width - 4, 0)
      expect(left.left).toBeCloseTo(region.x + 4, 0)
      expect(right.top + right.height / 2).toBeCloseTo(y.project(8), 0)
      expect(left.top + left.height / 2).toBeCloseTo(y.project(5), 0)
      expect(top.top).toBeCloseTo(region.y + 4, 0)
      expect(bottom.bottom).toBeCloseTo(region.y + region.height - 4, 0)
      expect(top.left + top.width / 2).toBeCloseTo(x.project(400), 0)
    }
    check()
    plot.scales.x.scale.domain.set([200, 900])
    plot.scales.y.scale.domain.set([3, 9])
    await frames()
    check()
    plot.update({ width: 420, height: 260 })
    await frames()
    check()
  })

  test('has the text color of the tooltip and a dot in the color of the line', async () => {
    for (const theme of ['light', 'dark'] as const) {
      const plot = await setup([level('a', 5, { stroke: '#ffff00' })], { theme })
      const tokens = plot.theme.get()
      const node = label(plot, 'a')
      expect(node.querySelector('text')!.getAttribute('fill')).toBe(tokens.tooltipColor)
      expect(node.querySelector('rect')!.getAttribute('fill')).toBe(tokens.tooltipBackground)
      expect(node.querySelector('circle')!.getAttribute('fill')).toBe('#ffff00')
      plot.destroy()
    }
  })

  test('moves on its line, or is left out, for one with a higher priority', async () => {
    const plot = await setup([level('4.0', 4), level('4.1', 4.1), level('8', 8)])
    const left = (id: string) => box(plot, label(plot, id)).left
    const center = (id: string) =>
      box(plot, label(plot, id)).y + box(plot, label(plot, id)).height / 2
    expect(ids(plot)).toHaveLength(3)
    expect(left('4.1')).toBeGreaterThan(box(plot, label(plot, '4.0')).right)
    expect(center('4.0')).toBeCloseTo(plot.scales.y.project(4), 0)

    plot.update({ marks: [level('4.0', 4, { textPriority: 9 }), level('4.1', 4.1)] })
    await frames()
    expect(left('4.0')).toBeGreaterThan(box(plot, label(plot, '4.1')).right)
    // With `textFlip` the other edge comes first.
    plot.update({ marks: [level('4.0', 4, { textFlip: true }), level('4.1', 4.1)] })
    await frames()
    expect(left('4.0')).toBeCloseTo(plot.regions.get().plot.x + 4, 0)

    const long = 'A long text '.repeat(4)
    plot.update({ marks: [level('4.0', 4, { text: long }), level('4.1', 4.1, { text: long })] })
    await frames()
    expect(ids(plot)).toEqual(['4.1'])
    expect(plot.element.querySelectorAll('[data-mark="rule"]:not([display])')).toHaveLength(2)
    // Zoomed in there is room for both.
    plot.scales.y.scale.domain.set([3.8, 4.3])
    await frames()
    expect(ids(plot)).toHaveLength(2)
  })

  test('gives way to the labels of the selected time, markers and the current time', async () => {
    const data = line({
      id: 'data',
      x: 'x',
      y: 'y',
      xValues: [0, 200, 970, 1000],
      yValues: [5, 5, 5, 5],
    })
    const selection = crossSectionSelect(970, undefined, { x: 'x' })
    const plot = await setup([data, level('a', 5), level('b', 9)], { plugins: [selection] })
    const values = () => [
      ...plot.element.querySelectorAll(
        '[data-cross-section-entry], [data-cross-section-point], [data-time-marker-label]',
      ),
    ]
    const atEdge = (id: string) => {
      const region = plot.regions.get().plot
      return Math.abs(box(plot, label(plot, id)).right - (region.x + region.width - 4)) < 1
    }
    const clear = () =>
      labelNodes(plot).every((node) => {
        const text = box(plot, node)
        return values().every((value) => {
          const other = box(plot, value)
          return (
            text.right <= other.left ||
            other.right <= text.left ||
            text.bottom <= other.top ||
            other.bottom <= text.top
          )
        })
      })
    expect(values()).toHaveLength(2)
    expect([atEdge('a'), atEdge('b'), clear()]).toEqual([false, true, true])
    selection.setValue(200)
    await frames()
    expect(atEdge('a')).toBe(true)
    selection.setValue(970)
    await frames()
    expect([atEdge('a'), clear()]).toEqual([false, true])
    selection.setValue(undefined)
    await frames()
    expect(atEdge('a')).toBe(true)

    // No margin above the plot, so these labels are inside it.
    const time = sharedClock({ initial: 960 })
    for (const plugin of [
      timeMarkers({ markers: [{ id: 't0', time: 960, label: 'T0' }] }),
      currentTime({ clock: time, text: 'Now' }),
    ]) {
      plot.update({
        marks: [level('top', 9.8), level('b', 6)],
        plugins: [plugin],
        margins: { top: 0 },
      })
      await frames()
      expect([atEdge('top'), atEdge('b'), clear()]).toEqual([false, true, true])
      plot.update({ plugins: [] })
      await frames()
      expect(atEdge('top')).toBe(true)
    }
    time.destroy()
  })

  test('is not drawn for a rule that is hidden or outside the domain', async () => {
    const plot = await setup([level('a', 5, { label: 'A' }), level('high', 12), level('low', -1)], {
      clipMarks: false,
    })
    expect(ids(plot)).toEqual(['a'])
    expect(lineOf(plot, 'high').getAttribute('display')).toBe('none')
    expect(lineOf(plot, 'low').getAttribute('display')).toBe('none')
    plot.scales.y.scale.domain.set([0, 12])
    await frames()
    expect(ids(plot)).toEqual(expect.arrayContaining(['a', 'high']))
    expect(lineOf(plot, 'high').getAttribute('display')).toBeNull()
    expect(Number(lineOf(plot, 'high').getAttribute('y1'))).toBe(plot.scales.y.project(12))

    const [entry] = plot.legend.entries.get()
    plot.legend.setVisible(entry.id, false)
    await frames()
    expect(ids(plot)).toEqual(['high'])
    expect(lineOf(plot, 'a').getAttribute('display')).toBe('none')
  })

  test('is left out when the plot is narrower, and does not count for the domain', async () => {
    const y = linearScale()
    const data = line({ x: 'x', y: 'y', xValues: [0, 1000], yValues: [0, 4] })
    const plot = await setup([data, level('a', 3, { text: 'A long text '.repeat(20) })], {
      scales: { x: timeScale({ domain: [0, 1000] }), y },
    })
    expect(ids(plot)).toEqual([])
    const before = y.domain.get()
    plot.update({ marks: [data, level('a', 3), level('b', 80)] })
    await frames()
    expect(y.domain.get()).toEqual(before)
    expect(ids(plot)).toEqual(['a'])
  })

  test('keeps its nodes on updates, and measures only new texts', async () => {
    const marks = () => Array.from({ length: 20 }, (_, index) => level(`r${index}`, index / 2))
    const selection = crossSectionSelect(500, undefined, { x: 'x' })
    const plot = await setup(marks(), { plugins: [selection] })
    const nodes = [...plot.element.querySelectorAll('[data-rule-label]')]
    const lines = [...plot.element.querySelectorAll('[data-mark="rule"]')]
    expect(nodes).toHaveLength(20)
    const measure = vi.spyOn(SVGTextContentElement.prototype, 'getComputedTextLength')
    plot.update({ marks: marks() })
    await frames()
    expect(new Set(plot.element.querySelectorAll('[data-rule-label]'))).toEqual(new Set(nodes))
    expect([...plot.element.querySelectorAll('[data-mark="rule"]')]).toEqual(lines)
    expect(
      measure.mock.contexts.filter((text) => nodes.some((node) => node.contains(text as Node))),
    ).toHaveLength(0)
    const layout = vi.fn()
    plot.on('layoutchange', layout)
    selection.setValue(600)
    await frames()
    expect(layout).not.toHaveBeenCalled()
  })

  test('is in an image, with the colors of the image', async () => {
    const plot = await setup([level('a', 5, { stroke: '#ffff00', outline: true })], {
      theme: 'dark',
    })
    expect(outlineOf(plot, 'a').getAttribute('stroke')).toBe('none')
    const svg = await plotToSvg(plot, { theme: 'light' })
    const image = new DOMParser().parseFromString(svg, 'image/svg+xml')
    const text = [...image.querySelectorAll('text')].find((node) => node.textContent === 'Level a')!
    expect(rgb(text.getAttribute('fill')!).formatHex()).toBe('#222222')
    const strokes = [...image.querySelectorAll('line')].map((node) => node.getAttribute('stroke'))
    const line = strokes.indexOf('rgb(255, 255, 0)')
    expect(line).toBeGreaterThan(0)
    expect(contrastRatio(strokes[line - 1]!, '#ffffff')).toBeGreaterThanOrEqual(3)
  })

  test('rejects invalid options', () => {
    const make = (options: object) => () => rule({ scale: 'y', value: 1, ...options })
    expect(make({ text: '' })).toThrow('rule.text')
    expect(make({ text: 4 })).toThrow('rule.text')
    expect(make({ textAnchor: 'left' })).toThrow('rule.textAnchor')
    expect(make({ textFlip: 1 })).toThrow('rule.textFlip')
    expect(make({ textPriority: NaN })).toThrow('rule.textPriority')
    expect(make({ outline: 'red' })).toThrow('rule.outline')
  })
})

describe('outline of rules', () => {
  test.each(['light', 'dark'] as const)(
    'keeps the exact color and has 3:1 contrast where that is needed (%s)',
    async (theme) => {
      const colors = ['#00ff00', '#ffff00', '#ffa500', '#ff0000', '#000080']
      const plot = await setup(
        colors.map((stroke, index) =>
          level(stroke, index + 1, { stroke, outline: true, label: stroke }),
        ),
        { theme, colorContrast: 'auto' },
      )
      const { background } = plot.theme.get()
      for (const [index, stroke] of colors.entries()) {
        expect(lineOf(plot, stroke).getAttribute('stroke')).toBe(stroke)
        const outline = outlineOf(plot, stroke).getAttribute('stroke')!
        const { symbol } = plot.legend.entries.get()[index]
        if (contrastRatio(stroke, background) >= 3) {
          expect(outline).toBe('none')
          expect(legendSymbolPrimitives(symbol)).toHaveLength(1)
        } else {
          expect(contrastRatio(outline, background)).toBeGreaterThanOrEqual(3)
          expect(legendSymbolPrimitives(symbol).map(({ attributes }) => attributes.stroke)).toEqual(
            [outline, stroke],
          )
        }
      }
    },
  )
})
