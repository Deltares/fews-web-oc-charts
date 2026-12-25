import { afterEach, describe, expect, test, vi } from 'vite-plus/test'
import {
  angularScale,
  axis,
  bar,
  brush,
  colorScale,
  createEnsemble,
  createGrid,
  createPlot,
  createPolarPlot,
  createSeries,
  createSkewTPlot,
  createTable,
  crosshair,
  crossSectionSelect,
  currentTime,
  effect,
  ensemble,
  heatmap,
  legend,
  line,
  linearScale,
  logScale,
  plotToPng,
  plotToSvg,
  radialScale,
  rule,
  series,
  sharedClock,
  stackedArea,
  text,
  timeMarkers,
  timeScale,
  tooltip,
  zoom,
  type LegendEntry,
  type Plot,
  type PlotConfig,
  type PlotImageOptions,
} from '../../src/index.js'
import { wrapText } from '../../src/plot/image/wrap-text.js'
import solidBlocks from '../../scripts/fixtures/solid-blocks.ttf?url'

const hour = 3_600_000
const start = Date.UTC(2026, 0, 1)
const times = Array.from({ length: 11 }, (_, index) => start + index * hour)
const plots: Pick<Plot, 'destroy'>[] = []
const hosts: HTMLElement[] = []
const handles: { dispose(): void }[] = []

async function frames(count = 4) {
  for (let frame = 0; frame < count; frame += 1) await new Promise(requestAnimationFrame)
}

function host(variables: Record<string, string> = {}, size = { width: 500, height: 300 }) {
  const element = document.createElement('div')
  element.style.width = `${size.width}px`
  element.style.height = `${size.height}px`
  for (const [name, value] of Object.entries(variables)) element.style.setProperty(name, value)
  document.body.append(element)
  hosts.push(element)
  return element
}

const level = (id: string, options: Partial<Parameters<typeof series>[1]> = {}) =>
  series(createSeries({ x: times, y: times.map((_, index) => index) }), {
    id,
    label: id,
    x: 't',
    y: 'q',
    line: { stroke: '#1f77b4' },
    ...options,
  })

async function setup(config: PlotConfig = {}, variables?: Record<string, string>) {
  const plot = createPlot(host(variables), {
    theme: 'light',
    scales: {
      t: timeScale({ domain: [times[0], times[10]], timeZone: 'UTC' }),
      q: linearScale({ domain: [0, 10] }),
    },
    axes: [axis('t', { position: 'bottom' }), axis('q', { position: 'left', grid: true })],
    marks: [level('Level')],
    ...config,
  })
  plots.push(plot)
  await vi.waitFor(() => expect(plot.regions.get().plot.width).toBeGreaterThan(0))
  await frames()
  return plot
}

function parse(svg: string) {
  const document = new DOMParser().parseFromString(svg, 'image/svg+xml')
  expect(document.querySelector('parsererror')).toBeNull()
  const root = document.documentElement
  const [header, drawing] = [...root.querySelectorAll(':scope > svg')]
  const texts = (parent: Element) =>
    [...parent.querySelectorAll('text')].map((node) => node.textContent)
  return { root, header, drawing, headerTexts: texts(header), plotTexts: texts(drawing) }
}
const image = async (plot: Parameters<typeof plotToSvg>[0], options?: PlotImageOptions) =>
  parse(await plotToSvg(plot, options))

async function pixels(blob: Blob) {
  const bitmap = await createImageBitmap(blob)
  const { width, height } = bitmap
  const context = new OffscreenCanvas(width, height).getContext('2d')!
  context.drawImage(bitmap, 0, 0)
  const { data } = context.getImageData(0, 0, width, height)
  const colors = new Set<string>()
  for (let index = 0; index < data.length; index += 4) {
    colors.add(data.slice(index, index + 4).join())
  }
  return { width, height, colors, first: data.slice(0, 4).join() }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  while (handles.length) handles.pop()?.dispose()
  while (plots.length) plots.pop()?.destroy()
  while (hosts.length) hosts.pop()?.remove()
})

describe('plotToSvg', () => {
  test('does not depend on the page', async () => {
    const plot = await setup(
      {
        title: 'Discharge',
        plugins: [currentTime({ clock: sharedClock({ initial: times[5] }), futureTint: true })],
      },
      { '--app-color': 'rgb(1, 2, 3)', '--fews-chart-foreground': 'var(--app-color)' },
    )
    const svg = await plotToSvg(plot)

    expect(svg).not.toMatch(/var\(|currentcolor|\sstyle=|class=|data-|<style|foreignObject/i)
    const { root, headerTexts, plotTexts } = parse(svg)
    expect(root.getAttribute('viewBox')).toMatch(/^0 0 524 /)
    expect(root.getAttribute('aria-label')).toBe('Discharge')
    expect(headerTexts).toContain('Discharge')
    expect(plotTexts).not.toContain('Discharge')
    expect(svg).toContain('rgb(1, 2, 3)')
    // Lines keep their width relative to the drawing when it is scaled.
    expect(svg).not.toContain('vector-effect')
  })

  test('shows the current domain, visible marks and persistent guides only', async () => {
    const t = timeScale({ domain: [times[0], times[10]], timeZone: 'UTC' })
    const hidden = level('Hidden')
    const guides = crosshair()
    const plot = await setup({
      scales: { t, q: linearScale() },
      marks: [level('Level'), hidden],
      plugins: [
        zoom(),
        brush(),
        guides,
        tooltip({ crosshair: guides }),
        legend(),
        currentTime({ clock: sharedClock({ initial: times[6] }), text: 'Now' }),
        timeMarkers({ markers: [{ id: 't0', time: times[4], label: 'T0' }] }),
        crossSectionSelect(times[5], undefined, { x: 't', formatValue: (value) => `<${value}>` }),
      ],
    })
    plot.legend.setVisible('Hidden', false)
    t.update({ domain: [times[3], times[7]] })
    const { headerTexts, plotTexts, drawing } = await image(plot)

    expect(headerTexts).toEqual(['Level'])
    expect(plotTexts).toEqual(expect.arrayContaining(['Now', 'T0', '<5>', '03:00', '07:00']))
    expect(plotTexts).not.toContain('08:00')
    expect(plotTexts.filter((label) => label === '<5>')).toHaveLength(1)
    // The y domain follows the page: the data of the visible series.
    expect(plotTexts).toContain('10')
    const right = drawing.querySelectorAll('svg svg')
    expect(right).toHaveLength(0)

    const without = await image(plot, { crossSection: false })
    expect(without.plotTexts).not.toContain('<5>')
    expect(without.plotTexts).toContain('Now')
  })

  test('has light colors on a dark page, with the contrast for a light background', async () => {
    const plot = await setup(
      {
        theme: 'dark',
        colorContrast: 'auto',
        marks: [level('Yellow', { line: { stroke: '#ffff00' } })],
      },
      { '--fews-chart-background': '#101010', '--fews-chart-foreground': '#dddddd' },
    )
    const onPage = plot.element.querySelector('[data-mark="line"]')!.getAttribute('stroke')
    expect(onPage).toBe('#ffff00')

    const light = await image(plot)
    expect(light.root.querySelector('rect')!.getAttribute('fill')).toBe('rgb(255, 255, 255)')
    const markup = light.root.outerHTML
    expect(markup).not.toMatch(/rgb\(255, 255, 0\)|rgb\(16, 16, 16\)|rgb\(221, 221, 221\)/)
    const [sample] = light.header.querySelectorAll('line')
    const stroke = sample.getAttribute('stroke')
    expect(light.drawing.querySelector(`path[stroke="${stroke}"]`)).not.toBeNull()

    const dark = await image(plot, { theme: 'dark' })
    expect(dark.root.outerHTML).toMatch(/rgb\(255, 255, 0\)/)
    expect(dark.root.outerHTML).toMatch(/rgb\(16, 16, 16\)/)

    const custom = await image(plot, {
      background: 'rgb(9, 8, 7)',
      variables: { '--fews-chart-foreground': 'rgb(201, 202, 203)' },
    })
    expect(custom.root.querySelector('rect')!.getAttribute('fill')).toBe('rgb(9, 8, 7)')
    expect(custom.header.querySelector('text')!.outerHTML).toContain('rgb(201, 202, 203)')
  })

  const rectFills = ({ root, drawing }: ReturnType<typeof parse>) => [
    root.querySelector('rect')!.getAttribute('fill'),
    drawing.querySelector('rect')?.getAttribute('fill'),
  ]

  test('has one background, which the colors stand out against', async () => {
    const config: PlotConfig = {
      theme: 'dark',
      colorContrast: 'auto',
      marks: [level('Dark', { line: { stroke: '#203040' } })],
    }
    const own = await setup(config, {
      '--app-dark': 'rgb(32, 40, 48)',
      '--fews-chart-background': 'var(--app-dark)',
    })
    const page = 'rgb(32, 40, 48)'
    expect(rectFills(await image(own, { theme: 'dark' }))).toEqual([page, page])
    // The color of the page does not count for an image with the other theme.
    const white = 'rgb(255, 255, 255)'
    expect(rectFills(await image(own))).toEqual([white, white])

    const navy = 'rgb(0, 0, 60)'
    const custom = await image(own, { background: navy, title: 'Title' })
    expect(rectFills(custom)).toEqual([navy, navy])
    // The default text of a light image is dark gray, and the line is dark as well.
    const light = (color: string) => Math.max(...color.match(/\d+/g)!.slice(0, 3).map(Number)) > 110
    const heading = custom.header.querySelector('text')!.closest('[fill]')!.getAttribute('fill')!
    expect(light(heading)).toBe(true)
    expect(light(custom.header.querySelector('line')!.getAttribute('stroke')!)).toBe(true)

    // Without a color behind the plot, the page can have anything there.
    const see = await setup(config, { '--fews-chart-background': 'transparent' })
    expect(rectFills(await image(see, { theme: 'dark' }))[0]).toBe('rgb(10, 10, 10)')
    const translucent = await image(see, { background: 'rgb(255 0 0 / 50%)' })
    expect(translucent.root.querySelector('rect')!.getAttribute('fill')).toMatch(/50%|0\.5/)
    expect(translucent.drawing.querySelector('rect')?.getAttribute('fill')).toBe('none')
  })

  test('outlines the value labels in the image only', async () => {
    const plot = await setup({ plugins: [crossSectionSelect(times[5], undefined, { x: 't' })] })
    expect(plot.element.querySelector('[data-cross-section-entry] > rect[stroke]')).toBeNull()
    const { drawing } = await image(plot)
    // The label of the selected time has corners of 3 pixels, and an outline on the page as well.
    const box = [...drawing.querySelectorAll('g > rect')].find(
      (node) => Number(node.getAttribute('rx')) > 3,
    )
    expect(box!.getAttribute('stroke')).toBe('rgb(82, 82, 82)')
    expect(Number(box!.getAttribute('stroke-opacity'))).toBeCloseTo(0.4)
  })

  test('keeps the colors of a page that is light already', async () => {
    const plot = await setup({}, { '--fews-chart-grid': 'rgb(4, 5, 6)' })
    expect((await image(plot)).root.outerHTML).toContain('rgb(4, 5, 6)')
  })

  test('does not change the plot or tell the application anything', async () => {
    const selection = crossSectionSelect(times[5], undefined, { x: 't' })
    const navigation = zoom()
    const t = timeScale({ timeZone: 'UTC' })
    const plot = await setup({
      scales: { t, q: linearScale() },
      plugins: [navigation, selection, currentTime({ clock: sharedClock({ initial: times[6] }) })],
    })
    const seen: string[] = []
    const element = plot.element.parentElement!
    for (const type of ['domainchange', 'layoutchange', 'legendchange', 'legendtoggle'] as const) {
      plot.on(type, () => seen.push(type))
      element.addEventListener(type, () => seen.push(type), { capture: true })
    }
    plot.subscribe(navigation.state, () => seen.push('zoom'))
    plot.subscribe(t.domain, () => seen.push('domain'))
    const sizes = vi.fn()
    const observer = new ResizeObserver(sizes)
    observer.observe(element)
    handles.push(
      effect(() => {
        selection.currentData.get()
        seen.push('selection')
      }),
    )
    await frames()
    seen.length = 0
    sizes.mockClear()
    const points = selection.currentData.get()
    const before = plot.element.outerHTML

    await plotToSvg(plot, { width: 1200, height: 900, title: 'Other' })
    expect(plot.element.outerHTML).toBe(before)
    expect(element.children).toHaveLength(1)
    await frames()
    observer.disconnect()

    expect(seen).toEqual([])
    expect(sizes).not.toHaveBeenCalled()
    expect(plot.element.outerHTML).toBe(before)
    expect(selection.currentData.get()).toBe(points)
    expect(document.querySelectorAll('.fews-chart')).toHaveLength(1)
  })

  test('draws marks with a canvas as shapes', async () => {
    const table = createTable({ x: times, a: times.map((_, index) => index / 2) })
    const members = createEnsemble({ x: times, members: [times.map(() => 3), times.map(() => 5)] })
    const grid = createGrid({
      xEdges: [times[0], times[5], times[10]],
      yEdges: [0, 5],
      values: [1, 2],
    })
    const plot = await setup({
      marks: [
        heatmap(grid, {
          scales: { x: 't', y: 'q' },
          color: colorScale({ domain: [0, 2], colors: ['#010101', '#020202'] }),
          renderer: 'canvas',
        }),
        stackedArea(table, {
          scales: { x: 't', y: 'q' },
          x: 'x',
          layers: [{ id: 'a', y: 'a', fill: '#030303' }],
          renderer: 'canvas',
        }),
        bar(table, {
          scales: { x: 't', y: 'q' },
          x: 'x',
          y: 'a',
          width: hour / 2,
          fill: '#040404',
          renderer: 'canvas',
        }),
        ensemble(members, {
          x: 't',
          y: 'q',
          members: { stroke: '#050505' },
          renderer: 'canvas',
        }),
      ],
    })
    expect(plot.element.querySelectorAll('canvas')).toHaveLength(4)
    const { drawing } = await image(plot)
    const markup = drawing.outerHTML
    expect(markup).not.toMatch(/foreignObject|canvas/)
    for (const shade of [2, 3, 4, 5]) expect(markup).toContain(`rgb(${shade}, ${shade}, ${shade})`)
    // The marks on the page still use their canvas.
    await frames()
    expect(plot.element.querySelectorAll('canvas')).toHaveLength(4)
  })

  test('supports polar and Skew-T plots', async () => {
    const polar = createPolarPlot(host(), {
      scales: { a: angularScale(), r: radialScale({ domain: [0, 10] }) },
      axes: [axis('a', { position: 'angular' }), axis('r', { position: 'radial' })],
      marks: [
        line({ x: 'a', y: 'r', xValues: [0, 90, 180], yValues: [1, 5, 9], stroke: '#010203' }),
      ],
    })
    const sounding = createSkewTPlot(host(), {
      scales: {
        t: linearScale({ domain: [-40, 40] }),
        p: logScale({ domain: [100, 1000], reverse: true }),
      },
      axes: [axis('t', { position: 'bottom' }), axis('p', { position: 'left' })],
      marks: [
        line({ x: 't', y: 'p', xValues: [20, -30], yValues: [1000, 200], stroke: '#010203' }),
      ],
    })
    plots.push(polar, sounding)
    for (const plot of [polar, sounding]) {
      const { drawing } = await image(plot)
      expect(drawing.querySelector('path[stroke="rgb(1, 2, 3)"]')?.getAttribute('d')).toMatch(/L/)
    }
  })

  test('keeps an axis without data blank', async () => {
    const plot = await setup({
      scales: { t: timeScale({ domain: [times[0], times[10]] }), q: linearScale() },
      axes: [axis('q', { position: 'left', label: 'Level', whenEmpty: 'blank' })],
      marks: [series(createSeries({ x: [], y: [] }), { x: 't', y: 'q' })],
    })
    expect((await image(plot)).plotTexts).toEqual(['Level'])
  })

  test('leaves out empty texts, but not the texts after them', async () => {
    const plot = await setup({
      axes: [],
      marks: [
        text({
          x: 't',
          y: 'q',
          xValues: times.slice(0, 3),
          yValues: [5, 5, 5],
          textValues: ['', 'one', 'two'],
        }),
      ],
    })
    expect((await image(plot)).plotTexts).toEqual(['one', 'two'])
  })

  test('works for a plot that was never shown', async () => {
    const element = host()
    element.style.display = 'none'
    const plot = createPlot(element, {
      scales: { t: timeScale({ domain: [times[0], times[10]] }), q: linearScale() },
      axes: [axis('q', { position: 'left' })],
      marks: [level('Level')],
    })
    plots.push(plot)
    const { root, plotTexts } = await image(plot)
    expect(root.getAttribute('width')).toBe('824')
    expect(plotTexts).toContain('10')
  })

  test('escapes texts and leaves out characters that XML does not allow', async () => {
    const plot = await setup({ title: 'a < b & "c"\u0000\uD800 😀' })
    const { headerTexts } = await image(plot, { lines: ['x\u0007y'] })
    expect(headerTexts).toEqual(expect.arrayContaining(['a < b & "c" 😀', 'xy']))
  })

  test('can be called while the application reacts to a change', async () => {
    const plot = await setup()
    const results: Promise<string>[] = []
    handles.push(effect(() => void results.push(plotToSvg(plot))))
    await vi.waitFor(() => expect(results).toHaveLength(1))
    expect(await results[0]).toContain('<svg')
    await frames()
    expect(results).toHaveLength(1)
  })
})

describe('texts above the plot', () => {
  const long = 'A long name with several words that does not fit in the width of a small image'

  function boxes({ root }: ReturnType<typeof parse>) {
    const element = host()
    const copy = document.importNode(root, true)
    element.append(copy)
    const origin = copy.getBoundingClientRect()
    const [header, drawing] = [...copy.querySelectorAll(':scope > svg')]
    const relative = (node: Element) => {
      const box = node.getBoundingClientRect()
      return {
        left: box.left - origin.left,
        right: box.right - origin.left,
        top: box.top - origin.top,
        bottom: box.bottom - origin.top,
      }
    }
    return {
      width: origin.width,
      height: origin.height,
      header: [...header.querySelectorAll('text')].map(relative),
      plotTop: Number(drawing.getAttribute('y')),
      plotHeight: Number(drawing.getAttribute('height')),
    }
  }

  test.each([
    { width: 400, height: 300, names: 14 },
    { width: 960, height: 540, names: 30 },
    { width: 60, height: 40, names: 3 },
    { width: 4000, height: 3000, names: 14 },
  ])('wrap and stay clear of the plot at $width × $height', async ({ width, height, names }) => {
    const plot = await setup({
      marks: Array.from({ length: names }, (_, index) => level(`${long} ${index}`)),
    })
    const result = boxes(
      await image(plot, { width, height, title: `${long}. ${long}`, lines: [long], unit: 'm³/s' }),
    )
    expect(result.width).toBeCloseTo(width)
    expect(result.height).toBeGreaterThanOrEqual(height)
    expect(result.plotHeight).toBeGreaterThanOrEqual(Math.min(120, height * 0.8))
    for (const box of result.header) {
      expect(box.left).toBeGreaterThanOrEqual(0)
      expect(box.right).toBeLessThanOrEqual(width + 1)
      expect(box.bottom).toBeLessThanOrEqual(result.plotTop + 1)
    }
    // Rows do not cover each other.
    for (const [index, box] of result.header.entries()) {
      for (const other of result.header.slice(index + 1)) {
        const overlap =
          Math.min(box.bottom, other.bottom) - Math.max(box.top, other.top) > 2 &&
          Math.min(box.right, other.right) - Math.max(box.left, other.left) > 0.5
        expect(overlap).toBe(false)
      }
    }
  })

  /** Boxes of the texts in the plot part of an image, relative to that part. */
  function plotTextBoxes({ root }: ReturnType<typeof parse>) {
    const element = host()
    const copy = document.importNode(root, true)
    element.append(copy)
    const drawing = copy.querySelectorAll(':scope > svg')[1]
    const origin = drawing.getBoundingClientRect()
    const size = [drawing.getAttribute('width'), drawing.getAttribute('height')].map(Number)
    // The box of a nested SVG is that of its content in some browsers.
    const { x, y } = {
      x: copy.getBoundingClientRect().left + Number(drawing.getAttribute('x')),
      y: copy.getBoundingClientRect().top + Number(drawing.getAttribute('y')),
    }
    expect(origin.width).toBeGreaterThan(0)
    return [...drawing.querySelectorAll('text')].map((node) => {
      const box = node.getBoundingClientRect()
      return {
        text: node.textContent,
        inside:
          box.left >= x - 1 &&
          box.top >= y - 1 &&
          box.right <= x + size[0] + 1 &&
          box.bottom <= y + size[1] + 1,
      }
    })
  }

  const days = () => timeScale({ domain: [start, start + 72 * hour], timeZone: 'UTC' })
  test.each([
    ['without a right axis', 1200, 675, {}],
    ['without margins', 700, 400, { margins: { top: 0, right: 0, bottom: 0, left: 0 } }],
    ['in the inset layout', 700, 400, { axisLayout: 'inset' as const, autoMargins: true }],
  ])('labels at the ends of the time axis fit %s', async (_name, width, height, config) => {
    const plot = await setup({
      scales: { t: days(), q: linearScale({ domain: [0, 10] }) },
      ...config,
    })
    const onPage = plot.element.outerHTML
    const boxes = plotTextBoxes(await image(plot, { width, height }))
    expect(boxes.filter(({ inside }) => !inside)).toEqual([])
    expect(boxes.map(({ text }) => text).filter((label) => /4 Jan/.test(label))).toHaveLength(1)
    expect(plot.element.outerHTML).toBe(onPage)
  })

  test('the caption of an axis fits, and makes the image higher when it has to', async () => {
    const configure = (label: string) => ({
      scales: {
        t: days(),
        q: linearScale({ domain: [0, 10] }),
        r: linearScale({ domain: [0, 10] }),
      },
      axes: [
        axis('t', { position: 'bottom' }),
        axis('q', { position: 'left', label: 'Level', unit: 'm' }),
        axis('r', { position: 'right', label, unit: 'm³/s' }),
      ],
    })
    const plot = await setup(configure('Discharge'))
    const options = { width: 400, height: 200, lines: ['one', 'two', 'three'], unit: 'm' }
    const short = await image(plot, options)
    expect(plotTextBoxes(short).filter(({ inside }) => !inside)).toEqual([])
    const other = await setup(configure('Discharge at the upstream side of the lock'))
    const long = await image(other, options)
    expect(plotTextBoxes(long).filter(({ inside }) => !inside)).toEqual([])
    const heights = [short, long].map(({ root }) => Number(root.getAttribute('height')))
    expect(heights[1]).toBeGreaterThan(heights[0])
  })

  test('has the size that is asked for when it fits', async () => {
    const plot = await setup()
    const { root, drawing } = await image(plot, { width: 800, height: 450, title: 'Short' })
    expect([root.getAttribute('width'), root.getAttribute('height')]).toEqual(['800', '450'])
    const bottom = Number(drawing.getAttribute('y')) + Number(drawing.getAttribute('height'))
    expect(bottom).toBeCloseTo(438)
  })

  test('takes a legend from the application', async () => {
    const plot = await setup({ marks: [level('a'), level('b', { visible: false })] })
    const legends = {
      none: await image(plot, { legend: false }),
      list: await image(plot, { legend: [{ label: 'Only text' }] }),
      made: await image(plot, {
        legend: (entries: readonly LegendEntry[]) =>
          entries.map((entry) => ({ ...entry, label: `${entry.label}: ${entry.visibility}` })),
      }),
    }
    expect(legends.none.headerTexts).toEqual([])
    expect(legends.list.headerTexts).toEqual(['Only text'])
    expect(legends.made.headerTexts).toEqual(['a: visible', 'b: hidden'])
    expect(legends.made.header.querySelectorAll('line')).toHaveLength(2)
  })

  test('names layers after their mark', async () => {
    const table = createTable({ x: times, a: times.map(() => 1), b: times.map(() => 2) })
    const plot = await setup({
      marks: [
        stackedArea(table, {
          scales: { x: 't', y: 'q' },
          x: 'x',
          label: 'Rain',
          layers: [
            { id: 'a', y: 'a', label: 'Light' },
            { id: 'b', y: 'b', label: 'Heavy', visible: false },
          ],
        }),
        rule({ scale: 'q', value: 4, label: 'Warning' }),
      ],
    })
    expect((await image(plot)).headerTexts).toEqual(['Rain: Light', 'Warning'])
  })

  test('wrapText breaks between words, in long words and at line ends', () => {
    const measure = (value: string) => value.length
    expect(wrapText('aa bb cc', 5, measure)).toEqual(['aa bb', 'cc'])
    expect(wrapText('abcdefg h', 3, measure)).toEqual(['abc', 'def', 'g h'])
    expect(wrapText('a\nb', 9, measure)).toEqual(['a', 'b'])
    expect(wrapText('abc', 0, measure)).toEqual(['a', 'b', 'c'])
  })
})

describe('fonts in the image', () => {
  async function withWebFont() {
    const face = new FontFace('Solid Blocks', `url(${solidBlocks})`)
    document.fonts.add(await face.load())
    handles.push({ dispose: () => document.fonts.delete(face) })
    return setup({}, { '--fews-chart-font-family': '"Solid Blocks", monospace' })
  }

  test('leaves out a web font that is not embedded', async () => {
    const plot = await withWebFont()
    expect(plot.theme.get().fontFamily).toContain('Solid Blocks')
    const svg = await plotToSvg(plot)
    expect(svg).not.toContain('Solid Blocks')
    expect(svg).toContain('font-family="monospace"')
  })

  test('embeds a font from a URL or a file', async () => {
    const plot = await withWebFont()
    const file = await (await fetch(solidBlocks)).blob()
    for (const source of [solidBlocks, file]) {
      const svg = await plotToSvg(plot, {
        fonts: [{ family: 'Solid Blocks', source, weight: 700 }],
      })
      const { root } = parse(svg)
      expect(root.querySelector('style')!.textContent).toMatch(
        /^@font-face\{font-family:"Solid Blocks";font-weight:700;font-style:normal;src:url\("data:/,
      )
      expect(svg).toMatch(/font-family="[^"]*Solid Blocks/)
    }
  })

  test('rejects when a font cannot be loaded', async () => {
    const plot = await setup()
    const fonts = [{ family: 'Missing', source: '/no/such/font.woff2' }]
    vi.stubGlobal('fetch', () => Promise.resolve(new Response('', { status: 404 })))
    await expect(plotToSvg(plot, { fonts })).rejects.toThrow('Cannot load the font "Missing"')
  })
})

describe('plotToPng', () => {
  test('gives a PNG with the drawing at the scale', async () => {
    const plot = await setup()
    const blob = await plotToPng(plot, { width: 300, height: 200, scale: 1.5 })
    expect(blob.type).toBe('image/png')
    const result = await pixels(blob)
    expect([result.width, result.height]).toEqual([450, 300])
    expect(result.first).toBe('255,255,255,255')
    expect(result.colors.size).toBeGreaterThan(20)
    expect(result.colors).toContain('31,119,180,255')
  })

  test('rejects an image that the browser cannot make', async () => {
    const plot = await setup()
    await expect(plotToPng(plot, { width: 1000, height: 1000, scale: 1000 })).rejects.toThrow(
      'cannot make a plot image of 1000000 × 1000000 pixels',
    )
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) => done(null))
    await expect(plotToPng(plot)).rejects.toThrow('cannot make a plot image')
  })

  test('rejects when the page does not allow the SVG as an image', async () => {
    const plot = await setup()
    vi.spyOn(HTMLImageElement.prototype, 'src', 'set').mockImplementation(function (
      this: HTMLImageElement,
    ) {
      queueMicrotask(() => this.dispatchEvent(new Event('error')))
    })
    await expect(plotToPng(plot)).rejects.toThrow('img-src')
  })
})

describe('failures', () => {
  test('rejects for a destroyed plot, another object and a failing format function', async () => {
    const plot = await setup()
    plot.destroy()
    await expect(plotToSvg(plot)).rejects.toThrow('destroyed plot')
    await expect(plotToSvg({} as Plot)).rejects.toThrow()

    let fail = false
    const failing = await setup({
      axes: [
        axis('q', {
          position: 'left',
          format: (value) => {
            if (fail) throw new Error('No format')
            return String(value)
          },
        }),
      ],
    })
    fail = true
    await expect(plotToSvg(failing)).rejects.toThrow('Cannot draw the plot image.')
    expect(failing.element.parentElement!.children).toHaveLength(1)
    fail = false
    expect((await image(failing)).plotTexts).toContain('10')
  })

  test.each([
    [{ width: 0 }, 'plotImage.width'],
    [{ height: Number.NaN }, 'plotImage.height'],
    [{ theme: 'auto' }, 'plotImage.theme'],
    [{ title: 3 }, 'plotImage.title'],
    [{ lines: 'one' }, 'plotImage.lines'],
    [{ legend: [{}] }, 'plotImage.legend'],
    [{ background: 'no color' }, 'plotImage.background'],
    [{ variables: { color: 'red' } }, 'plotImage.variables'],
    [{ crossSection: 1 }, 'plotImage.crossSection'],
    [{ fonts: [{ family: 'A' }] }, 'plotImage.fonts'],
    [{ size: 3 }, 'plotImage.size'],
  ])('rejects %o', async (options, message) => {
    const plot = await setup()
    await expect(plotToSvg(plot, options as PlotImageOptions)).rejects.toThrow(message)
  })

  test('rejects a scale that is not positive', async () => {
    const plot = await setup()
    await expect(plotToPng(plot, { scale: 0 })).rejects.toThrow('plotImage.scale')
  })
})

test('text marks keep their own font', async () => {
  const plot = await setup({
    marks: [
      text({
        x: 't',
        y: 'q',
        xValues: [times[2]],
        yValues: [5],
        textValues: ['Peak'],
        fontFamily: 'serif',
      }),
    ],
  })
  const { drawing } = await image(plot)
  const label = [...drawing.querySelectorAll('text')].find((node) => node.textContent === 'Peak')!
  expect(label.getAttribute('font-family')).toBe('serif')
})
