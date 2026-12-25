import { afterEach, describe, expect, test, vi } from 'vite-plus/test'
import {
  createPlot,
  line,
  linearScale,
  timeScale,
  tooltip,
  type Plot,
  type TooltipSortContext,
} from '../../src/index.js'

const hour = 3_600_000
const start = Date.UTC(2030, 0, 1)
const plots: Plot[] = []

async function frame() {
  await new Promise(requestAnimationFrame)
  await new Promise(requestAnimationFrame)
}

afterEach(() => {
  for (const plot of plots.splice(0)) {
    const host = plot.element.parentElement
    plot.destroy()
    host?.remove()
  }
  document.body.style.margin = ''
  document.body.style.zoom = ''
  vi.restoreAllMocks()
})

const longName = (index: number) => `Water level at a gauge with a very long name, number ${index}`

/** Pretends that the window has another size than the browser of the test. */
function viewport(width: number, height: number, offsetLeft = 0, offsetTop = 0) {
  vi.spyOn(window, 'visualViewport', 'get').mockReturnValue({
    width,
    height,
    offsetLeft,
    offsetTop,
  } as VisualViewport)
  return { left: offsetLeft, top: offsetTop, right: offsetLeft + width, bottom: offsetTop + height }
}

async function setup(
  count: number,
  options: Parameters<typeof tooltip>[0] = {},
  name: (index: number) => string = longName,
  ends: (index: number) => number = () => 10,
) {
  const host = document.createElement('div')
  document.body.style.margin = '0'
  document.body.append(host)
  const interaction = tooltip({ formatUnit: () => 'm³/s', ...options })
  const plot = createPlot(host, {
    width: 300,
    height: 250,
    directions: { t: 'x', q: 'y' },
    margins: { top: 0, right: 0, bottom: 0, left: 0 },
    scales: {
      t: timeScale({ domain: [start, start + 10 * hour], timeZone: 'UTC' }),
      q: linearScale({ domain: [0, 40] }),
    },
    marks: Array.from({ length: count }, (_, index) =>
      line({
        id: `s${index}`,
        label: name(index),
        x: 't',
        y: 'q',
        xValues: Array.from({ length: ends(index) + 1 }, (_, at) => start + at * hour),
        yValues: Array.from({ length: ends(index) + 1 }, () => index + 0.25),
      }),
    ),
    plugins: [interaction],
  })
  plots.push(plot)
  await frame()
  /** Puts the plot under a pointer at a place in the window, and moves the pointer there. */
  const point = async (clientX: number, clientY: number, x = 150) => {
    vi.spyOn(plot.element, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(clientX - x, clientY - 125, 300, 250),
    )
    plot.element.dispatchEvent(
      new PointerEvent('pointermove', { clientX, clientY, isPrimary: true }),
    )
    await frame()
  }
  return { plot, interaction, point }
}

const element = () => document.querySelector<HTMLElement>('[data-layer="tooltip"]')!
const rows = () => [...element().querySelectorAll<HTMLElement>('[data-tooltip-entry]')]
const more = () => element().querySelector<HTMLElement>('[data-tooltip-more]')
const names = () => rows().map((row) => row.querySelector('[data-tooltip-label]')!.textContent)

type Bounds = ReturnType<typeof viewport>
function expectInView(bounds: Bounds, x: number, y: number) {
  const box = element().getBoundingClientRect()
  expect(element().style.visibility).toBe('visible')
  expect(box.left).toBeGreaterThanOrEqual(bounds.left)
  expect(box.top).toBeGreaterThanOrEqual(bounds.top)
  expect(box.right).toBeLessThanOrEqual(bounds.right)
  expect(box.bottom).toBeLessThanOrEqual(bounds.bottom)
  expect(x > box.left && x < box.right && y > box.top && y < box.bottom).toBe(false)
  // Values are whole and inside, whatever happens to the names.
  for (const values of element().querySelectorAll<HTMLElement>('[data-tooltip-values]')) {
    const rect = values.getBoundingClientRect()
    expect(rect.right).toBeLessThanOrEqual(box.right)
    expect(rect.left).toBeGreaterThanOrEqual(box.left)
    expect(values.scrollWidth).toBeLessThanOrEqual(values.clientWidth + 1)
    expect(values.textContent).toMatch(/\.25 m³\/s$/)
  }
}

describe('tooltip in the window', () => {
  test.each([
    [320, 568, 'columns'],
    [320, 568, 'inline'],
    [568, 320, 'columns'],
    [1000, 500, 'columns'],
    [1000, 500, 'inline'],
  ] as const)(
    'stays in a window of %d by %d with 30 series, without covering the pointer (%s)',
    async (width, height, layout) => {
      const bounds = viewport(width, height)
      const { point } = await setup(30, { layout, formatHeader: ({ defaultText }) => defaultText })
      const sizes = new Set<string>()
      for (const x of [2, width / 4, width / 2, width / 2 + 1, width - 2]) {
        for (const y of [2, height / 3, height / 2, height / 2 + 1, height - 2]) {
          await point(x, y)
          expectInView(bounds, x, y)
          const shown = rows().length
          expect(shown).toBeGreaterThan(3)
          expect(names()).toEqual(Array.from({ length: shown }, (_, index) => longName(index)))
          expect(more()?.textContent).toBe(`+${30 - shown}`)
          const box = element().getBoundingClientRect()
          sizes.add(`${Math.round(box.width)}x${Math.round(box.height)}, ${shown}`)
        }
      }
      // The size does not depend on the pointer, so nothing jumps while it moves.
      expect([...sizes]).toHaveLength(1)
      // The accessible text still has every row.
      expect(element().getAttribute('aria-label')).toContain(longName(29))
    },
  )

  test('wraps long names when all rows then still fit', async () => {
    const bounds = viewport(320, 568)
    const { point } = await setup(3, { layout: 'columns' })
    await point(160, 284)
    expectInView(bounds, 160, 284)
    expect(rows()).toHaveLength(3)
    expect(more()).toBeNull()
    const [name] = rows()[0].querySelectorAll<HTMLElement>('[data-tooltip-label]')
    expect(name.scrollWidth).toBeLessThanOrEqual(name.clientWidth)
    expect(name.scrollHeight).toBeLessThanOrEqual(name.clientHeight + 1)
    expect(name.clientHeight).toBeGreaterThan(20)
  })

  test('leaves a tooltip that fits as it is', async () => {
    viewport(1000, 800)
    const { point } = await setup(3, { layout: 'columns' })
    await point(300, 300)
    expect(element().style.maxWidth).toBe('')
    const name = rows()[0].querySelector<HTMLElement>('[data-tooltip-label]')!
    expect(name.getAttribute('style')).toBeNull()
    expect(element().getBoundingClientRect().left).toBeCloseTo(306, 0)
  })

  test('wraps values that are wider than the window', async () => {
    const bounds = viewport(240, 600)
    const { point } = await setup(2, {
      layout: 'columns',
      formatValue: () => 'a value with a lot of explanation behind it, and a time',
      formatUnit: undefined,
    })
    await point(120, 200)
    const box = element().getBoundingClientRect()
    expect(box.right).toBeLessThanOrEqual(bounds.right)
    for (const values of element().querySelectorAll<HTMLElement>('[data-tooltip-values]')) {
      expect(values.getBoundingClientRect().right).toBeLessThanOrEqual(box.right)
      expect(values.scrollWidth).toBeLessThanOrEqual(values.clientWidth + 1)
    }
  })

  test.each(['columns', 'inline'] as const)(
    'cuts off a single row that is higher than the window, without counting it as left out (%s)',
    async (layout) => {
      const bounds = viewport(240, 200)
      const formatValue = () => 'a value with a lot of explanation behind it, and a time '.repeat(9)
      const { point, interaction } = await setup(1, { layout, formatValue })
      const inside = () => {
        const box = element().getBoundingClientRect()
        expect(rows()).toHaveLength(1)
        expect(box.top).toBeGreaterThanOrEqual(bounds.top)
        expect(box.bottom).toBeLessThanOrEqual(bounds.bottom)
        expect(box.right).toBeLessThanOrEqual(bounds.right)
      }
      for (const y of [20, 100, 190]) {
        await point(120, y)
        inside()
        expect(more()).toBeNull()
      }
      interaction.update({ formatHeader: () => 'A header with a lot of words '.repeat(20) })
      await point(120, 100)
      inside()
    },
  )

  test('counts only the other rows when the first one is higher than the window', async () => {
    const bounds = viewport(240, 200)
    const formatValue = () => 'a value with a lot of explanation behind it, and a time '.repeat(9)
    for (const options of [{}, { maxRows: 1 }]) {
      const { point, plot } = await setup(3, { layout: 'columns', formatValue, ...options })
      await point(120, 100)
      expect(rows()).toHaveLength(1)
      expect(more()?.textContent).toBe('+2')
      expect(more()!.getBoundingClientRect().bottom).toBeLessThanOrEqual(bounds.bottom)
      plot.destroy()
    }
  })

  test('stays in the part of the page that a pinch zoom shows, and with a zoomed body', async () => {
    const bounds = viewport(300, 400, 60, 50)
    const { point } = await setup(30, { layout: 'columns' })
    for (const [x, y] of [
      [62, 60],
      [200, 250],
      [355, 445],
    ]) {
      await point(x, y)
      expectInView(bounds, x, y)
    }
    document.body.style.zoom = '1.5'
    const zoomed = viewport(400, 600)
    await point(200, 299)
    expectInView(zoomed, 200, 299)
  })

  test('keeps its side while there is just enough room again', async () => {
    viewport(600, 600)
    const { point } = await setup(2, {}, (index) => `s${index}`)
    const side = (x: number) => (element().getBoundingClientRect().left > x ? 'right' : 'left')
    await point(300, 300)
    expect(side(300)).toBe('right')
    const edge = Math.floor(600 - element().getBoundingClientRect().width - 14)
    await point(edge - 2, 300)
    expect(side(edge - 2)).toBe('right')
    await point(edge + 2, 300)
    expect(side(edge + 2)).toBe('left')
    await point(edge - 2, 300)
    expect(side(edge - 2)).toBe('left')
    await point(edge - 20, 300)
    expect(side(edge - 20)).toBe('right')
  })
})

describe('tooltip rows', () => {
  const short = (index: number) => `s${index}`

  test('shows at most maxRows, with a text for the others', async () => {
    viewport(1000, 800)
    const formatMore = vi.fn(({ hidden }: { hidden: number }) => `and ${hidden} more`)
    const { point, interaction } = await setup(6, { maxRows: 4, formatMore }, short)
    await point(300, 300)
    expect(names()).toEqual(['s0', 's1', 's2', 's3'])
    expect(more()?.textContent).toBe('and 2 more')
    expect(formatMore).toHaveBeenLastCalledWith({ hidden: 2 })
    interaction.update({ formatMore: () => '' })
    await frame()
    expect(more()).toBeNull()
    interaction.update({ formatMore: undefined })
    await frame()
    expect(more()?.textContent).toBe('+2')
    interaction.update({ maxRows: undefined })
    await frame()
    expect(names()).toHaveLength(6)
    expect(more()).toBeNull()
  })

  test('puts values first, and drops the last rows after sorting', async () => {
    viewport(1000, 800)
    const { point, interaction } = await setup(
      5,
      { missing: 'show', formatMissing: ({ state }) => state },
      short,
      (index) => (index % 2 ? 10 : 2),
    )
    await point(300, 300)
    expect(names()).toEqual(['s0', 's1', 's2', 's3', 's4'])
    interaction.update({ sortEntries: 'values-first' })
    await frame()
    expect(names()).toEqual(['s1', 's3', 's0', 's2', 's4'])
    expect(element().getAttribute('aria-label')).toMatch(/^s1 .*; s3 .*; s0 .*; s2 .*; s4/)
    interaction.update({ maxRows: 3 })
    await frame()
    expect(names()).toEqual(['s1', 's3', 's0'])
    expect(more()?.textContent).toBe('+2')
  })

  test('orders rows with a compare function', async () => {
    viewport(1000, 800)
    const value = ({ hit }: TooltipSortContext) =>
      hit && 'y' in hit ? Number(hit.y) : Number.NEGATIVE_INFINITY
    const sortEntries = vi.fn((a: TooltipSortContext, b: TooltipSortContext) =>
      value(a) === value(b) ? 0 : value(b) - value(a),
    )
    const formatHeader = vi.fn(() => 'header')
    const { point } = await setup(
      4,
      { missing: 'show', sortEntries, formatHeader },
      short,
      (index) => (index === 3 ? 2 : 10),
    )
    // The mouse of the browser can be over the new plot already, at another time.
    sortEntries.mockClear()
    await point(300, 300)
    expect(names()).toEqual(['s2', 's1', 's0', 's3'])
    expect(formatHeader).toHaveBeenLastCalledWith(
      expect.objectContaining({
        entries: ['s2', 's1', 's0', 's3'].map((name) => expect.objectContaining({ name })),
      }),
    )
    const contexts = sortEntries.mock.calls.flat()
    expect(contexts.find(({ name }) => name === 's0')).toMatchObject({
      state: 'value',
      kind: 'series',
      markLabel: 's0',
      hit: { y: 0.25 },
    })
    expect(contexts.find(({ name }) => name === 's3')).toMatchObject({
      state: 'ended',
      kind: undefined,
      hit: undefined,
    })
  })

  test('rejects invalid options atomically', () => {
    const handle = tooltip({ maxRows: 3 })
    for (const maxRows of [0, -1, 1.5, NaN, '3']) {
      expect(() => handle.update({ maxRows: maxRows as number })).toThrow('tooltip.maxRows')
    }
    expect(() => handle.update({ sortEntries: 'names' as never })).toThrow('tooltip.sortEntries')
    expect(() => handle.update({ formatMore: '+' as never })).toThrow('tooltip.formatMore')
    expect(handle.options.get().resolved.maxRows).toBe(3)
  })
})
