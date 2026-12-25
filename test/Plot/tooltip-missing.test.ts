import { afterEach, describe, expect, test, vi } from 'vite-plus/test'
import {
  bar,
  createEnsemble,
  createPlot,
  createSeries,
  createTable,
  crosshair,
  ensemble,
  line,
  linearScale,
  logScale,
  series,
  stackedArea,
  timeScale,
  tooltip,
  type Plot,
  type TooltipMissingContext,
  type TooltipHandle,
} from '../../src/index.js'
import { mutedTooltipColor } from '../../src/theme/color-contrast.js'

const hour = 3_600_000
const start = Date.UTC(2030, 0, 1)
const at = (hours: number) => start + hours * hour
const plots: Plot[] = []

async function frame() {
  await new Promise(requestAnimationFrame)
  await new Promise(requestAnimationFrame)
}

function hourly(id: string, from: number, values: readonly (number | null)[]) {
  return line({
    id,
    x: 't',
    y: 'q',
    xValues: values.map((_, index) => at(from + index)),
    yValues: values,
  })
}

async function setup(
  interaction: TooltipHandle,
  config: Parameters<typeof createPlot>[1],
  size = { width: 500, height: 300 },
) {
  const host = document.createElement('div')
  document.body.append(host)
  const plot = createPlot(host, {
    ...size,
    directions: { t: 'x', q: 'y' },
    scales: {
      t: timeScale({ domain: [at(0), at(10)], timeZone: 'UTC', locale: 'en-GB' }),
      q: linearScale({ domain: [0, 10] }),
    },
    plugins: [interaction],
    ...config,
  })
  plots.push(plot)
  await frame()
  const move = async (hours: number, clientY = 150) => {
    const rect = plot.element.getBoundingClientRect()
    plot.element.dispatchEvent(
      new PointerEvent('pointermove', {
        clientX: rect.left + plot.scales.t.project(at(hours)),
        clientY,
        isPrimary: true,
      }),
    )
    await frame()
  }
  return { plot, move }
}

const element = () => document.querySelector<HTMLElement>('[data-layer="tooltip"]')!
const rows = () =>
  [...element().querySelectorAll<HTMLElement>('[data-tooltip-entry]')].map(
    (row) => `${row.dataset.tooltipState}: ${row.textContent}`,
  )

afterEach(() => {
  for (const plot of plots.splice(0)) {
    const host = plot.element.parentElement
    plot.destroy()
    host?.remove()
  }
  document.body.style.margin = ''
})

describe('tooltip on a time axis', () => {
  const marks = () => [
    hourly('whole', 0, [1, 2, 3, 4, 5, 6, 7, 8, 9, 8, 7]),
    hourly('short', 2, [1, 2, null, null, null, 6]),
  ]

  test('leaves out a series that ended, has not started or has a gap', async () => {
    const { move } = await setup(tooltip(), { marks: marks() })
    await move(3)
    expect(rows()).toEqual(['value: whole · 4', 'value: short · 2'])
    await move(5)
    expect(rows()).toEqual(['value: whole · 6'])
    await move(7)
    expect(rows()).toEqual(['value: whole · 8', 'value: short · 6'])
    await move(7.3)
    expect(rows()).toEqual(['value: whole · 8'])
    await move(1)
    expect(rows()).toEqual(['value: whole · 2'])
  })

  test('is hidden when nothing has a value', async () => {
    const { move } = await setup(tooltip(), { marks: [marks()[1]] })
    await move(9)
    expect(element().style.visibility).toBe('hidden')
    await move(3)
    expect(element().style.visibility).toBe('visible')
  })

  test('shows muted rows with text from the application', async () => {
    const formatMissing = vi.fn(({ state, lastX }: TooltipMissingContext) =>
      state === 'ended' ? `until ${new Date(lastX!).toISOString().slice(11, 16)}` : null,
    )
    const formatHeader = vi.fn(({ defaultText }: { defaultText: string }) => defaultText)
    const interaction = tooltip({
      missing: 'show',
      formatMissing,
      formatHeader,
      layout: 'columns',
    })
    const all = marks()
    const { move, plot } = await setup(interaction, { marks: all })
    await move(9)
    expect(rows()).toEqual(['value: whole8', 'ended: shortuntil 07:00'])
    expect(formatMissing.mock.lastCall![0]).toMatchObject({
      state: 'ended',
      mark: all[1],
      markLabel: undefined,
      name: 'short',
      layer: undefined,
      scale: 't',
      lastX: at(7),
      nextX: undefined,
    })
    expect(formatMissing.mock.lastCall![0].x).toBeCloseTo(at(9), -6)
    expect(formatHeader.mock.lastCall![0]).toMatchObject({
      entries: [
        { name: 'whole', state: 'value' },
        { name: 'short', state: 'ended', details: [{ key: 'value', text: 'until 07:00' }] },
      ],
    })
    const missing = element().querySelector<HTMLElement>('[data-tooltip-state="ended"]')!
    const probe = document.createElement('span')
    probe.style.color = mutedTooltipColor(plot.theme.get())
    expect(missing.style.color).toBe(probe.style.color)
    expect(missing.querySelector('[data-tooltip-symbol] line')).not.toBeNull()
    expect(element().getAttribute('aria-label')).toContain('short · until 07:00')

    await move(5)
    expect(formatMissing.mock.lastCall![0]).toMatchObject({
      state: 'gap',
      lastX: at(3),
      nextX: at(7),
    })
    expect(rows()).toEqual(['value: whole6'])

    interaction.update({ formatMissing: undefined })
    await frame()
    expect(rows()).toEqual(['value: whole6', 'gap: short–'])
  })

  test('has a header with the time of the pointer, and the own time of other samples', async () => {
    const own = vi.fn()
    const interaction = tooltip({
      formatHeader: ({ defaultText }) => defaultText,
      formatEntry: (_entry, { ownX }) => {
        own(ownX)
        return undefined
      },
    })
    const { move } = await setup(
      interaction,
      { marks: [hourly('whole', 0, [1, 2, 3, 4, 5, 6])] },
      { width: 1200, height: 300 },
    )
    await move(3)
    own.mockClear()
    await move(3.4)
    expect(element().querySelector('[data-tooltip-header]')?.textContent).toMatch(/03:2[3-5]/)
    expect(own.mock.lastCall).toEqual([at(3)])
  })

  test('keeps the value on the markers at the ends, with its own time', async () => {
    const own = vi.fn()
    const interaction = tooltip({
      missing: 'show',
      formatMissing: ({ state }) => state,
      formatHeader: ({ defaultText }) => defaultText,
      formatEntry: (_entry, { ownX }) => {
        own(ownX)
        return undefined
      },
    })
    const { move, plot } = await setup(
      interaction,
      { marks: [hourly('short', 2, [1, 2, 3]), hourly('lone', 4, [9])] },
      { width: 1200, height: 300 },
    )
    const { project } = plot.scales.t
    const hoursPerPixel = 1 / (project(at(1)) - project(at(0)))
    await move(4 + 3 * hoursPerPixel)
    expect(rows()).toEqual(['value: short · 3', 'value: lone · 9'])
    expect(element().querySelector('[data-tooltip-header]')?.textContent).toMatch(/04:0[12]/)
    expect(own.mock.lastCall).toEqual([at(4)])
    await move(4 + 6 * hoursPerPixel)
    expect(rows()).toEqual(['ended: short · ended', 'ended: lone · ended'])
    await move(2 - 3 * hoursPerPixel)
    expect(rows()).toEqual(['value: short · 1', 'notStarted: lone · notStarted'])
    expect(own.mock.lastCall).toEqual([at(2)])
    await move(2 - 6 * hoursPerPixel)
    expect(rows()[0]).toBe('notStarted: short · notStarted')
  })

  test('shows the nearest value again with missing: nearest', async () => {
    const { move } = await setup(tooltip({ missing: 'nearest' }), { marks: marks() })
    await move(9)
    expect(rows()).toEqual(['value: whole · 8', 'value: short · 6'])
  })

  test('uses the crosshair time and keeps the sample it snaps to', async () => {
    const [whole, short] = marks()
    const guide = crosshair({
      mode: 'x',
      snap: { mark: short, axis: 'x' },
      labels: { x: 't' },
    })
    const interaction = tooltip({
      crosshair: guide,
      formatHeader: ({ defaultText }) => defaultText,
    })
    const { move } = await setup(interaction, {
      marks: [whole, short],
      plugins: [guide, interaction],
    })
    await move(9)
    expect(element().querySelector('[data-tooltip-header]')?.textContent).toContain('07:00')
    expect(rows()).toEqual(['value: whole · 8', 'value: short · 6'])
  })

  test('reads streaming series and static lines in any order', async () => {
    const data = createSeries({ x: [at(0), at(1), at(2)], y: [1, 2, 3] })
    const live = series(data, { id: 'live', x: 't', y: 'q' })
    const loose = line({
      id: 'loose',
      x: 't',
      y: 'q',
      xValues: [at(4), null, at(2), at(3)],
      yValues: [4, 9, 2, 3],
    })
    const { move } = await setup(tooltip(), { marks: [live, loose] })
    await move(4)
    expect(rows()).toEqual(['value: loose · 4'])
    data.append({ x: [at(3), at(4)], y: [4, 5] })
    await frame()
    expect(rows()).toEqual(['value: live · 5', 'value: loose · 4'])
    live.update({ visible: false })
    await frame()
    expect(rows()).toEqual(['value: loose · 4'])
  })

  test('shows a value that lies outside the visible value range', async () => {
    const { move } = await setup(tooltip(), { marks: [hourly('high', 0, [1, 50, 1])] })
    await move(1)
    expect(rows()).toEqual(['value: high · 50'])
  })

  test('has no value for zero on a logarithmic axis', async () => {
    const data = createSeries({ x: [at(0), at(1), at(2)], y: [1, 2, 3] })
    const mark = series(data, { id: 'log', x: 't', y: 'q' })
    const { move } = await setup(tooltip({ missing: 'show' }), {
      marks: [mark],
      scales: { t: timeScale({ domain: [at(0), at(3)] }), q: logScale({ domain: [1, 10] }) },
    })
    await move(1)
    expect(rows()).toEqual(['value: log · 2'])
  })

  test('keeps a bar current over its whole width and per layer', async () => {
    const data = createTable({
      from: [0, 1, 2, 3].map(at),
      t: [1, 2, 3, 4].map(at),
      a: [1, 2, 3, 4],
      b: [1, 2, NaN, NaN],
    })
    const mark = bar(data, {
      id: 'sums',
      x: 't',
      scales: { x: 't', y: 'q' },
      layout: 'grouped',
      interval: { start: 'from', end: 't' },
      layers: [
        { id: 'a', y: 'a' },
        { id: 'b', y: 'b' },
      ],
    })
    const { move } = await setup(tooltip({ missing: 'show' }), { marks: [mark] })
    await move(0.1)
    expect(rows()).toEqual(['value: a · 1', 'value: b · 1'])
    await move(3.1)
    expect(rows()).toEqual(['value: a · 4', 'ended: b · –'])
    await move(4.5)
    expect(rows()).toEqual(['ended: a · –', 'ended: b · –'])
  })

  test('covers bars with a pixel width and stacked areas', async () => {
    const data = createTable({ t: [1, 2, 3].map(at), a: [1, 2, 3] })
    const bars = bar(data, { id: 'bars', x: 't', y: 'a', scales: { x: 't', y: 'q' }, width: 30 })
    const area = stackedArea(data, {
      id: 'area',
      x: 't',
      scales: { x: 't', y: 'q' },
      layers: [{ id: 'a', y: 'a', label: 'Area' }],
    })
    const { move } = await setup(tooltip({ bounds: 'never' }), { marks: [bars, area] })
    await move(3)
    expect(rows()).toEqual(['value: bars · 3', 'value: Area · 3'])
    await move(3.2)
    expect(rows()).toEqual(['value: bars · 3'])
    await move(3.6)
    expect(rows()).toEqual([])
  })

  test('ends an ensemble after its last step', async () => {
    const data = createEnsemble({
      x: [0, 1, 2].map(at),
      members: [
        [1, 2, 3],
        [2, 3, 4],
      ],
    })
    const mark = ensemble(data, {
      id: 'plume',
      x: 't',
      y: 'q',
      curve: 'step-after',
    })
    const { move } = await setup(tooltip({ missing: 'show' }), { marks: [mark] })
    await move(2.8)
    expect(rows()[0]).toMatch(/^value: plume/)
    await move(3.4)
    expect(rows()).toEqual(['ended: plume · –'])
  })

  test('keeps the nearest sample on an axis that is not time', async () => {
    const mark = line({ id: 'profile', x: 't', y: 'q', xValues: [0, 1], yValues: [1, 2] })
    const host = document.createElement('div')
    document.body.append(host)
    const plot = createPlot(host, {
      width: 500,
      height: 300,
      directions: { t: 'x', q: 'y' },
      scales: { t: linearScale({ domain: [0, 10] }), q: linearScale({ domain: [0, 10] }) },
      marks: [mark],
      plugins: [tooltip()],
    })
    plots.push(plot)
    await frame()
    const rect = plot.element.getBoundingClientRect()
    plot.element.dispatchEvent(
      new PointerEvent('pointermove', {
        clientX: rect.left + plot.scales.t.project(9),
        clientY: rect.top + 100,
        isPrimary: true,
      }),
    )
    await frame()
    expect(rows()).toEqual(['value: profile · 2'])
  })

  test('never covers the pointer', async () => {
    const long = Array.from({ length: 12 }, (_, index) =>
      hourly(`A series with quite a long name, number ${index}`, 0, Array(11).fill(index)),
    )
    for (const position of ['right', 'left', 'top', 'bottom'] as const) {
      const interaction = tooltip({ position })
      const { move, plot } = await setup(
        interaction,
        { marks: long },
        {
          width: window.innerWidth - 20,
          height: Math.min(300, window.innerHeight - 20),
        },
      )
      const rect = plot.element.getBoundingClientRect()
      for (const hours of [0.2, 3, 5, 7, 9.8]) {
        for (const y of [rect.top + 5, rect.top + rect.height / 2, rect.bottom - 5]) {
          await move(hours, y)
          const x = rect.left + plot.scales.t.project(at(hours))
          const box = element().getBoundingClientRect()
          const covered = x > box.left && x < box.right && y > box.top && y < box.bottom
          // Only a tooltip that leaves no free side may cover it.
          const fits =
            box.height + 14 < Math.max(y, window.innerHeight - y) ||
            box.width + 14 < Math.max(x, window.innerWidth - x)
          expect(covered && fits).toBe(false)
        }
      }
      plot.destroy()
      plots.pop()
      plot.element.parentElement?.remove()
    }
  })

  test('rejects unknown options', () => {
    expect(() => tooltip({ missing: 'other' as never })).toThrow('tooltip.missing')
    expect(() => tooltip({ formatMissing: 'x' as never })).toThrow('tooltip.formatMissing')
  })
})
