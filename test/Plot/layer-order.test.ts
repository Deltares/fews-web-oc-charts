import { afterEach, describe, expect, test } from 'vite-plus/test'
import {
  axis,
  bar,
  createPlot,
  createSeries,
  createTable,
  crosshair,
  crossSectionSelect,
  currentTime,
  highlight,
  legend,
  line,
  linearScale,
  rule,
  series,
  sharedClock,
  stackedArea,
  timeMarkers,
  timeScale,
  zoom,
  type Plot,
  type PlotConfig,
} from '../../src/index.js'

const plots: Plot[] = []

afterEach(() => {
  for (const plot of plots.splice(0)) {
    const host = plot.element.parentElement
    plot.destroy()
    host?.remove()
  }
})

async function frames(count = 3) {
  for (let index = 0; index < count; index += 1) await new Promise(requestAnimationFrame)
}

type Layout = 'inset' | 'outside'

async function draw(config: PlotConfig) {
  const host = document.createElement('div')
  document.body.append(host)
  const plot = createPlot(host, {
    width: 400,
    height: 160,
    scales: { x: timeScale({ domain: [0, 1000] }), y: linearScale({ domain: [0, 10] }) },
    directions: { x: 'x', y: 'y' },
    axes: [axis('x', { position: 'bottom' }), axis('y', { position: 'left' })],
    ...config,
  })
  plots.push(plot)
  await frames()
  return plot
}

/** What is drawn, from bottom to top: the layers of the plot and the marks in theirs. */
const order = (plot: Plot) =>
  [...plot.element.children].flatMap((node) => {
    const name = node.getAttribute('data-layer') ?? node.tagName
    if (name !== 'marks') return [name]
    return [
      name,
      ...[...node.children].map((mark) =>
        [
          mark.tagName,
          mark.getAttribute('data-mark'),
          mark.getAttribute('data-mark-id'),
          mark.hasAttribute('data-rule-outline'),
        ].join(' '),
      ),
    ]
  })

const xValues = [0, 500, 1000]
const curve = (id: string, options: object = {}) =>
  line({ id, x: 'x', y: 'y', xValues, yValues: [1, 5, 3], ...options })
const bars = () =>
  bar(createTable({ t: [200, 600], a: [3, 4] }), {
    id: 'bars',
    x: 't',
    y: 'a',
    scales: { x: 'x', y: 'y' },
    width: 20,
  })
const areas = () =>
  stackedArea(createTable({ t: xValues, a: [1, 2, 1] }), {
    id: 'areas',
    x: 't',
    layers: [{ id: 'a', y: 'a' }],
    scales: { x: 'x', y: 'y' },
  })
const level = (value: number, options: object = {}) =>
  rule({
    id: `level ${value}`,
    scale: 'y',
    value,
    stroke: '#ffa500',
    outline: true,
    text: `Level ${value}`,
    label: `Level ${value}`,
    ...options,
  })
const levels = () => [level(3), level(6)]

describe.each(['inset', 'outside'] as const)(
  'order of the layers with %s axes',
  (axisLayout: Layout) => {
    const config = (marks: PlotConfig['marks'], plugins: PlotConfig['plugins'] = []) => ({
      axisLayout,
      marks,
      plugins,
    })
    const clock = sharedClock({ initial: 500 })
    const guides = () => [
      zoom(),
      highlight(),
      crosshair(),
      crossSectionSelect(300, undefined, { x: 'x' }),
      currentTime({ clock }),
      timeMarkers({ markers: [{ id: 't0', time: 400, label: 'T0' }] }),
      legend({ position: 'top-right' }),
    ]

    test('is that of a first draw after hiding and showing rules', async () => {
      const plot = await draw(config([curve('a'), ...levels()], guides()))
      const first = order(plot)
      expect(first.indexOf('rule-labels')).toBeGreaterThan(first.indexOf('marks'))
      expect(first.indexOf('rule-labels')).toBeGreaterThan(first.indexOf('axes'))
      expect(first.indexOf('rule-labels')).toBeLessThan(first.indexOf('time-markers'))

      const entries = plot.legend.entries.get().filter(({ label }) => label?.startsWith('Level'))
      expect(entries).toHaveLength(2)
      for (const { id } of entries) plot.legend.setVisible(id, false)
      await frames()
      expect(plot.element.querySelector('[data-layer="rule-labels"]')).toBeNull()
      for (const { id } of entries) plot.legend.setVisible(id, true)
      await frames()
      expect(order(plot)).toEqual(first)

      // Hidden and shown with new marks, as an application does that keeps the state itself.
      plot.update({
        marks: [curve('a'), level(3, { visible: false }), level(6, { visible: false })],
      })
      await frames()
      plot.update({ marks: [curve('a'), ...levels()] })
      await frames()
      expect(order(plot)).toEqual(first)
      plot.update({ marks: [curve('a')] })
      await frames()
      plot.update({ marks: [curve('a'), ...levels()], theme: 'dark' })
      await frames()
      expect(order(plot)).toEqual(first)
    })

    test('is that of a first draw after adding rules to a plot without', async () => {
      const plot = await draw(config([curve('a')], guides()))
      plot.update({ marks: [curve('a'), ...levels()] })
      await frames()
      const expected = order(await draw(config([curve('a'), ...levels()], guides())))
      expect(order(plot)).toEqual(expected)
    })

    test('follows a change of the axis layout', async () => {
      const other = axisLayout === 'inset' ? 'outside' : 'inset'
      const plot = await draw({ ...config(levels()), axisLayout: other })
      plot.update({ axisLayout })
      await frames()
      expect(order(plot)).toEqual(order(await draw(config(levels()))))
    })

    test('is that of a first draw after replacing and restoring marks', async () => {
      const all = () => [
        bars(),
        areas(),
        curve('area', { area: { to: 0 }, markers: true }),
        ...levels(),
        curve('b'),
      ]
      const plot = await draw(config(all()))
      const first = order(plot)
      for (const marks of [
        all().slice(1),
        all().slice(2),
        [curve('area'), curve('b')],
        [all()[5], all()[0]],
        [],
      ]) {
        plot.update({ marks })
        await frames()
        plot.update({ marks: all() })
        await frames()
        expect(order(plot)).toEqual(first)
      }
    })

    test('does not change with the data or the theme', async () => {
      const data = createSeries({ x: xValues, y: [1, 2, 3] })
      const plot = await draw(
        config([series(data, { id: 'data', x: 'x', y: 'y', markers: {} }), ...levels()], guides()),
      )
      const first = order(plot)
      data.replace({ x: [0, 1000], y: [4, 5] })
      plot.update({ theme: 'dark' })
      await frames()
      expect(order(plot)).toEqual(first)
      data.replace({ x: [], y: [] })
      await frames()
      data.replace({ x: xValues, y: [1, 2, 3] })
      plot.update({ theme: 'light', title: 'Title' })
      await frames()
      expect(order(plot)).toEqual(first)
    })

    test('is that of a first draw after replacing any plugin', async () => {
      const plugins = guides()
      const plot = await draw(config(levels(), plugins))
      const first = order(plot)
      expect(first.at(-1)).toBe('legend')
      for (const [index] of plugins.entries()) {
        plugins[index] = guides()[index]
        plot.update({ plugins: [...plugins] })
        await frames()
        expect(order(plot)).toEqual(first)
        plot.update({ plugins: plugins.filter((_, other) => other !== index) })
        await frames()
        plot.update({ plugins: [...plugins] })
        await frames()
        expect(order(plot)).toEqual(first)
      }
    })

    test('moves no layer that is in place, which would end a drag in it', async () => {
      const plugins = guides()
      const plot = await draw(config(levels(), plugins))
      const moved: string[] = []
      const observer = new MutationObserver((records) => {
        for (const node of records.flatMap(({ addedNodes }) => [...addedNodes])) {
          moved.push((node as Element).getAttribute('data-layer') ?? '')
        }
      })
      observer.observe(plot.element, { childList: true })
      plugins[1] = highlight()
      plot.update({ plugins: [...plugins] })
      await frames()
      observer.disconnect()
      expect(new Set(moved)).toEqual(new Set(['highlight']))
    })
  },
)
