import { afterEach, describe, expect, test, vi } from 'vite-plus/test'
import {
  bar,
  createEnsemble,
  createPlot,
  createTable,
  crosshair,
  ensemble,
  linearScale,
  plotToSvg,
  stackedArea,
  tooltip,
  type EnsembleMark,
  type BarMark,
  type Plot,
} from '../../src/index.js'

const plots: Plot[] = []
const hosts: HTMLElement[] = []
const fixed = { width: 200, height: 100, margins: { top: 0, right: 0, bottom: 0, left: 0 } }

async function frame() {
  await new Promise(requestAnimationFrame)
  await new Promise(requestAnimationFrame)
}
afterEach(() => {
  plots.splice(0).forEach((current) => current.destroy())
  hosts.splice(0).forEach((host) => host.remove())
  vi.restoreAllMocks()
})

/** A plot with a tooltip, hovered in the middle. */
async function hovered(mark: BarMark | EnsembleMark) {
  const host = document.createElement('div')
  document.body.append(host)
  hosts.push(host)
  const guide = crosshair({ mode: 'x', labels: { x: 't' } })
  const current = createPlot(host, {
    ...fixed,
    scales: { t: linearScale({ domain: [0, 3] }), q: linearScale({ domain: [0, 10] }) },
    directions: { t: 'x' },
    marks: [mark],
    plugins: [guide, tooltip({ marks: [mark], crosshair: guide })],
  })
  plots.push(current)
  await frame()
  vi.spyOn(current.element, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, fixed.width, fixed.height),
  )
  current.element.dispatchEvent(
    new PointerEvent('pointermove', { clientX: 80, clientY: 50, isPrimary: true }),
  )
  await frame()
  return current
}

/** The elements of one kind in the legend of a saved image. */
async function imageSamples(current: Plot, selector: string) {
  const markup = await plotToSvg(current)
  const header = new DOMParser().parseFromString(markup, 'image/svg+xml').querySelector('svg svg')!
  return [...header.querySelectorAll(selector)]
}

const swatches = (selector: string) => [
  ...document.querySelectorAll(`[data-tooltip-symbol] ${selector}`),
]

const table = () => createTable({ t: [0, 1, 2], end: [1, 2, 3], a: [2, 3, 4], b: [1, 2, 3] })
const thinBars = {
  x: 't',
  scales: { x: 't', y: 'q' },
  interval: { start: 't', end: 'end' },
}

describe('bar symbol', () => {
  const layered = () =>
    bar(table(), {
      ...thinBars,
      label: 'Rain',
      layout: 'stacked',
      layers: [
        { id: 'a', y: 'a', label: 'A', fill: '#ff0000', symbol: { fill: '#00ff00' } },
        { id: 'b', y: 'b', label: 'B', fill: '#0000ff' },
      ],
      opacity: 0.2,
      stroke: '#111111',
      strokeWidth: 0.25,
      symbol: { opacity: 1, strokeWidth: 0 },
    })

  test('goes before the drawn style in the legend, and a layer before its mark', async () => {
    const mark = layered()
    const current = await hovered(mark)
    const [entry] = current.legend.entries.get()
    const stroke = '#111111'
    expect(entry.symbol).toEqual({
      type: 'bar',
      fill: '#00ff00',
      opacity: 1,
      stroke,
      strokeWidth: 0,
    })
    expect(entry.children.map(({ symbol }) => symbol)).toEqual([
      { type: 'bar', fill: '#00ff00', opacity: 1, stroke, strokeWidth: 0 },
      { type: 'bar', fill: '#0000ff', opacity: 1, stroke, strokeWidth: 0 },
    ])
    const segment = current.element.querySelector('[data-mark="bar-segment"]')!
    expect(segment.getAttribute('fill')).toBe('#ff0000')
    expect(segment.getAttribute('fill-opacity')).toBe('0.2')
    expect(segment.getAttribute('stroke-width')).toBe('0.25')

    mark.update({ symbol: { opacity: 0.8 } })
    await frame()
    expect(current.legend.entries.get()[0].children[1].symbol).toMatchObject({
      opacity: 0.8,
      strokeWidth: 0,
    })
    mark.update({ symbol: undefined })
    await frame()
    expect(current.legend.entries.get()[0].children[1].symbol).toMatchObject({
      opacity: 0.2,
      strokeWidth: 0.25,
    })
  })

  test('is used by the tooltip and the saved image', async () => {
    const mark = layered()
    mark.update({ symbol: { opacity: 0.8 } })
    const current = await hovered(mark)
    const paint = (nodes: Element[]) =>
      nodes.map((node) => [node.getAttribute('fill'), node.getAttribute('fill-opacity')])
    expect(paint(swatches('rect'))).toEqual([
      ['#00ff00', '0.8'],
      ['#0000ff', '0.8'],
    ])
    expect(paint(await imageSamples(current, 'rect'))).toEqual([
      ['rgb(0, 255, 0)', '0.8'],
      ['rgb(0, 0, 255)', '0.8'],
    ])
  })

  test('serves a single-valued bar mark', async () => {
    const current = await hovered(
      bar(table(), { ...thinBars, y: 'a', opacity: 0.1, symbol: { fill: '#123456', opacity: 1 } }),
    )
    expect(current.legend.entries.get()[0].symbol).toMatchObject({ fill: '#123456', opacity: 1 })
    expect(swatches('rect').map((node) => node.getAttribute('fill'))).toEqual(['#123456'])
    const segment = current.element.querySelector('[data-mark="bar-segment"]')!
    expect(segment.getAttribute('fill-opacity')).toBe('0.1')
  })

  test('is validated, and belongs to bars only', () => {
    const data = table()
    const options = { ...thinBars, y: 'a' }
    // @ts-expect-error unknown keys are rejected at run time too
    expect(() => bar(data, { ...options, symbol: { width: 1 } })).toThrow('bar.symbol.width')
    // @ts-expect-error a symbol is an object
    expect(() => bar(data, { ...options, symbol: 1 })).toThrow('bar.symbol must be an object')
    expect(() => bar(data, { ...options, symbol: { opacity: 2 } })).toThrow('bar.symbol.opacity')
    expect(() =>
      bar(data, {
        ...thinBars,
        layout: 'grouped',
        layers: [{ id: 'a', y: 'a', symbol: { strokeWidth: -1 } }],
      }),
    ).toThrow('bar.layers.symbol.strokeWidth')
    const layers = [{ id: 'a', y: 'a', symbol: {} }]
    expect(() => stackedArea(data, { x: 't', scales: { x: 't', y: 'q' }, layers })).toThrow(
      'stackedArea.layers.symbol',
    )
  })
})

describe('dashed ensemble members', () => {
  const members = (renderer: 'svg' | 'canvas') =>
    ensemble(createEnsemble({ x: [0, 3], members: [[5, 5]] }), {
      renderer,
      x: 't',
      y: 'q',
      label: 'Forecast',
      median: {},
      members: { stroke: '#ff0000', width: 4, opacity: 1, strokeDasharray: '10 10' },
    })
  const dashes = (nodes: Element[]) => nodes.map((node) => node.getAttribute('stroke-dasharray'))

  test('are dashed in SVG and solid again without the option', async () => {
    const mark = members('svg')
    const current = await hovered(mark)
    const path = () => current.element.querySelector('[data-part="member"]')!
    expect(path().getAttribute('stroke-dasharray')).toBe('10 10')
    mark.update({ members: { strokeDasharray: undefined } })
    await frame()
    expect(path().hasAttribute('stroke-dasharray')).toBe(false)
    expect(current.legend.entries.get()[0].children[0].symbol).not.toHaveProperty('strokeDasharray')
    expect(current.legend.entries.get()[0].children[0].symbol).not.toHaveProperty('strokeLinecap')
  })

  test('are dashed on canvas and solid again without the option', async () => {
    const mark = members('canvas')
    const current = await hovered(mark)
    const context = current.element.querySelector('canvas')!.getContext('2d')!
    const ratio = window.devicePixelRatio
    // The line lies halfway the height, and starts its pattern at the left edge.
    const alpha = (x: number) => context.getImageData(x * ratio, 50 * ratio, 1, 1).data[3]
    expect([alpha(5), alpha(15), alpha(25)]).toEqual([255, 0, 255])
    mark.update({ members: { strokeDasharray: '30, 5' } })
    await frame()
    expect([alpha(5), alpha(15), alpha(32)]).toEqual([255, 255, 0])
    mark.update({ members: { strokeDasharray: undefined } })
    await frame()
    expect([alpha(5), alpha(15), alpha(32)]).toEqual([255, 255, 255])
    mark.update({ renderer: 'svg', members: { strokeDasharray: '2 2' } })
    await frame()
    const path = current.element.querySelector('[data-part="member"]')!
    expect(path.getAttribute('stroke-dasharray')).toBe('2 2')
  })

  test('show the dash in the legend, the tooltip and the saved image', async () => {
    const current = await hovered(members('svg'))
    const [entry] = current.legend.entries.get()
    const symbol = { type: 'line', strokeDasharray: '10 10', strokeLinecap: 'butt' }
    expect(entry.symbol).toMatchObject({ type: 'composite', parts: [symbol, {}] })
    expect(entry.children[0].symbol).toMatchObject(symbol)
    expect(dashes(swatches('line'))).toContain('10 10')
    expect(dashes(await imageSamples(current, 'line'))).toContain('10px, 10px')
  })

  test('rejects an empty pattern', () => {
    const data = createEnsemble({ x: [0, 3], members: [[5, 5]] })
    expect(() => ensemble(data, { x: 't', y: 'q', members: { strokeDasharray: '' } })).toThrow(
      'ensemble.members.strokeDasharray',
    )
  })
})
