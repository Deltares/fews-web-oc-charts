import { rgb } from 'd3-color'
import { afterEach, describe, expect, test, vi } from 'vite-plus/test'
import {
  axis,
  createPlot,
  currentTime,
  linearScale,
  plotToPng,
  plotToSvg,
  sharedClock,
  timeMarkers,
  timeScale,
  type CurrentTimeOptions,
  type Plot,
  type PlotConfig,
  type TimeMarker,
} from '../../src/index.js'

const start = Date.UTC(2026, 0, 1)
const hour = 3_600_000
const domain: [number, number] = [start, start + 100 * hour]
/** The plot area is 600 px wide, so an hour is 6 px. */
const margins = { top: 20, right: 50, bottom: 10, left: 50 }

const plots: Plot[] = []
const hosts: HTMLElement[] = []

afterEach(() => {
  for (const plot of plots.splice(0)) plot.destroy()
  for (const element of hosts.splice(0)) element.remove()
})

async function frame() {
  for (let i = 0; i < 4; i += 1) await new Promise(requestAnimationFrame)
}

function host() {
  const element = document.createElement('div')
  // Overlapping hosts, because a plot outside the viewport is not drawn.
  element.style.cssText = 'position: fixed; top: 0; left: 0'
  document.body.append(element)
  hosts.push(element)
  return element
}

interface Case {
  /** Hours of now since the start; none without the plugin. */
  readonly now?: number
  readonly current?: Partial<CurrentTimeOptions>
  /** Hours of the runs since the start, the most important first. */
  readonly runs?: readonly number[]
  readonly config?: PlotConfig
}

const toMarkers = (runs: readonly number[]): TimeMarker[] =>
  runs.map((hours, index) => ({
    id: `run-${index + 1}`,
    time: start + hours * hour,
    label: runs.length > 1 ? `T0 [${index + 1}]` : 'T0',
  }))

async function setup({ now, current, runs = [], config }: Case) {
  const element = host()
  const clock = sharedClock({ initial: start + (now ?? 0) * hour })
  const nowPlugin = currentTime({
    clock,
    text: 'Now',
    label: 'none',
    style: 'plain',
    futureTint: true,
    ...current,
  })
  const markers = timeMarkers({ markers: toMarkers(runs), style: 'plain' })
  const t = timeScale({ domain, timeZone: 'UTC' })
  const plot = createPlot(element, {
    theme: 'light',
    width: 700,
    height: 200,
    axisLayout: 'inset',
    autoMargins: false,
    margins,
    scales: { t, q: linearScale({ domain: [0, 10] }) },
    axes: [
      axis('t', { position: 'bottom', style: 'classic' }),
      axis('q', { position: 'left', style: 'classic' }),
    ],
    plugins: now === undefined ? [markers] : [nowPlugin, markers],
    ...config,
  })
  plots.push(plot)
  await vi.waitFor(() =>
    expect(plot.element.querySelector('[data-layer="time-markers"]')).not.toBeNull(),
  )
  await frame()
  return { element, plot, clock, nowPlugin, markers, t }
}

interface Mark {
  readonly x: number
  readonly top: number
  readonly bottom: number
  readonly label: DOMRect | undefined
}

const nowText = (plot: Plot) =>
  plot.element.querySelector<SVGTextElement>('[data-current-time-label] text')!
const runText = (plot: Plot, index: number) =>
  plot.element.querySelector<SVGTextElement>(`[data-time-marker-label="run-${index}"]`)

function mark(line: Element, label: Element | null): Mark {
  const at = (name: string) => Number(line.getAttribute(name))
  return { x: at('x1'), top: at('y1'), bottom: at('y2'), label: label?.getBoundingClientRect() }
}

/** Positions in the plot, which is in the corner of the page. */
function read(plot: Plot) {
  const line = plot.element.querySelector('[data-current-time-line]')
  const group = plot.element.querySelector('[data-current-time-label]')
  const shown = line?.closest('[display="none"]') === null
  return {
    now: shown ? mark(line, group?.hasAttribute('display') ? null : group) : undefined,
    runs: [...plot.element.querySelectorAll<SVGElement>('[data-time-marker]')].map((run) =>
      mark(
        run.querySelector('line')!,
        plot.element.querySelector(`[data-time-marker-label="${run.dataset.timeMarker}"]`),
      ),
    ),
  }
}

const side = ({ x, label }: Mark) => {
  if (!label) return 'none'
  const row = label.top < margins.top - 5 ? '' : 'inside '
  if (label.left >= x) return `${row}right`
  return label.right <= x ? `${row}left` : `${row}across`
}

function sides(plot: Plot) {
  const { now, runs } = read(plot)
  return [...(now ? [side(now)] : []), ...runs.map(side)]
}

const overlap = (a: DOMRect, b: DOMRect) =>
  a.left < b.right - 0.01 &&
  b.left < a.right - 0.01 &&
  a.top < b.bottom - 0.01 &&
  b.top < a.bottom - 0.01

/** What is wrong with the labels and lines, whatever the positions. */
function problems(plot: Plot, where: string) {
  const { now, runs } = read(plot)
  const all = [...(now ? [now] : []), ...runs]
  const top = plot.regions.get().plot.y
  const texts = [
    ...plot.element.querySelectorAll(':scope > text, :scope > [data-layer="axes"] text'),
  ].map((text) => text.getBoundingClientRect())
  const found: string[] = []
  for (const [index, own] of all.entries()) {
    const { label } = own
    const others = all.filter((other) => other !== own)
    const labels = others.flatMap((other) => (other.label ? [other.label] : []))
    if (own.top < top) {
      const stem = new DOMRect(own.x, own.top, 0.02, top - own.top)
      if ([...texts, ...labels].some((box) => overlap(stem, box))) {
        found.push(`${where}: line ${index} strikes through a text`)
      }
      if (!label || label.top >= top) found.push(`${where}: line ${index} extends for nothing`)
    }
    if (!label) continue
    // The row above is a little lower than the box of the font.
    const row = new DOMRect(label.x, label.y + 1, label.width, label.height - 2)
    if ([...labels, ...texts].some((box) => overlap(row, box))) {
      found.push(`${where}: label ${index} covers a text`)
    }
    for (const { x, top: from, bottom } of others) {
      if (overlap(new DOMRect(x, from, 0.02, bottom - from), row)) {
        found.push(`${where}: label ${index} has the line at ${x} through it`)
      }
    }
    if (own === now) continue
    const distance = ({ x }: Mark) => Math.max(0, label.left - x, x - label.right)
    if (runs.some((other) => distance(other) < distance(own) - 0.01)) {
      found.push(`${where}: label ${index} is nearer to another run`)
    }
    // Now only moves by at least half a pixel.
    if (now && distance(now) < distance(own) - 0.55) {
      found.push(`${where}: label ${index} is nearer to now`)
    }
  }
  return found
}

const linear = (channel: number) =>
  channel <= 10.31475 ? channel / 3294.6 : ((channel / 255 + 0.055) / 1.055) ** 2.4
const luminance = (color: string) => {
  const { r, g, b } = rgb(color)
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
}
function contrast(a: string, b: string) {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (high + 0.05) / (low + 0.05)
}
function blend(over: string, under: string, opacity: number) {
  const [a, b] = [rgb(over), rgb(under)]
  const mix = (x: number, y: number) => x * opacity + y * (1 - opacity)
  return rgb(mix(a.r, b.r), mix(a.g, b.g), mix(a.b, b.b)).toString()
}

/** What the default look drew before there was another one. */
const EXPECTED_MARKER =
  '<g data-time-marker="run-1"><line x1="230" x2="230" y1="20" y2="190" ' +
  'stroke="var(--fews-chart-time-marker-color, #525252)" stroke-opacity="0.7" ' +
  'stroke-dasharray="1.5 3" vector-effect="non-scaling-stroke"></line>' +
  '<polygon points="225,12 235,12 230,20" ' +
  'fill="var(--fews-chart-time-marker-color, #525252)"></polygon></g>'

describe('the default look', () => {
  test('stays as it was, also after the plain look', async () => {
    const { plot, nowPlugin, markers } = await setup({
      now: 60,
      runs: [30],
      current: { style: 'default' },
    })
    markers.update({ style: undefined })
    await frame()
    const drawing = () =>
      ['future-tint', 'current-time', 'time-markers', 'time-marker-labels'].map(
        (name) => plot.element.querySelector(`[data-layer="${name}"]`)!.outerHTML,
      )
    const before = drawing()
    // As it was drawn before there was another style; only the widths depend on the font.
    const badgeWidth = nowText(plot).getComputedTextLength() + 12
    const attributes = (selector: string, ...names: string[]) =>
      names.map((name) => plot.element.querySelector(selector)!.getAttribute(name))
    expect(plot.element.querySelector('[data-layer="time-markers"]')!.innerHTML).toBe(
      EXPECTED_MARKER,
    )
    expect(
      attributes('[data-current-time-line]', 'x1', 'x2', 'y1', 'y2', 'stroke', 'stroke-width'),
    ).toEqual(['410', '410', '20', '190', '#0077bb', null])
    expect(
      attributes('[data-current-time-label] rect', 'width', 'height', 'rx', 'fill', 'display'),
    ).toEqual([String(badgeWidth), '22', '3', '#0077bb', null])
    expect(
      attributes('[data-current-time-label] text', 'x', 'y', 'fill', 'font-size', 'font-weight'),
    ).toEqual(['6', '11', '#fff', '12', '600'])
    expect(attributes('[data-current-time-label]', 'transform')).toEqual([
      `translate(${410 - badgeWidth / 2} 20)`,
    ])
    expect(attributes('[data-time-marker-label]', 'x', 'y', 'font-size', 'paint-order')).toEqual([
      '237',
      '27',
      '12',
      'stroke',
    ])
    // Without room above, so the plain text gets its outline.
    plot.update({ margins: { ...margins, top: 2 } })
    nowPlugin.update({ style: 'plain' })
    markers.update({ style: 'plain' })
    await frame()
    expect(nowText(plot).hasAttribute('paint-order')).toBe(true)
    plot.update({ margins })
    nowPlugin.update({ style: undefined })
    markers.update({ style: undefined })
    await frame()
    expect(drawing()).toEqual(before)
  })

  test('is the only other value', () => {
    expect(() => currentTime({ style: 'quiet' as never })).toThrow('currentTime.style')
    expect(() => timeMarkers({ style: 'quiet' as never })).toThrow('timeMarkers.style')
    expect(currentTime().options.get().resolved.style).toBe('default')
    expect(timeMarkers().options.get().resolved.style).toBe('default')
  })
})

describe('the plain look', () => {
  test('has texts beside lines that extend above the plot, in 20 pixels', async () => {
    const { plot } = await setup({ now: 60, runs: [30] })
    const { now, runs } = read(plot)
    const region = plot.regions.get().plot
    expect(region.y).toBe(20)
    expect(sides(plot)).toEqual(['right', 'right'])
    for (const { x, top, bottom, label } of [now!, runs[0]]) {
      expect(top).toBeGreaterThanOrEqual(0)
      expect(top).toBeLessThan(region.y - 10)
      expect(bottom).toBeCloseTo(region.y + region.height)
      expect(label!.left - x).toBeCloseTo(4, 0)
      expect(label!.top).toBeGreaterThanOrEqual(0)
      expect(label!.bottom).toBeLessThanOrEqual(region.y)
    }
    const nowLine = plot.element.querySelector('[data-current-time-line]')!
    expect(nowLine.getAttribute('stroke-width')).toBe('1.5')
    expect(nowLine.hasAttribute('stroke-dasharray')).toBe(false)
    const runLine = plot.element.querySelector('[data-time-marker] line')!
    expect(runLine.getAttribute('stroke-width')).toBe('1.5')
    expect(runLine.getAttribute('stroke-dasharray')).toBe('4 3')
    expect(plot.element.querySelector('[data-time-marker] polygon')).toBeNull()
    expect(
      plot.element.querySelector('[data-current-time-label] rect')!.getAttribute('display'),
    ).toBe('none')
    for (const text of [nowText(plot), runText(plot, 1)!]) {
      expect(getComputedStyle(text).fontWeight).toBe('600')
      expect(getComputedStyle(text).fontSize).toBe('12px')
      expect(text.hasAttribute('paint-order')).toBe(false)
    }
  })

  test.each([
    [16, false],
    [15, true],
  ])('with a margin of %i px has the labels inside the plot: %s', async (top, inside) => {
    const { plot } = await setup({ now: 60, runs: [30], config: { margins: { ...margins, top } } })
    for (const text of [nowText(plot), runText(plot, 1)!]) {
      expect(text.getAttribute('paint-order')).toBe(inside ? 'stroke' : null)
    }
    const { now, runs } = read(plot)
    for (const line of [now!, runs[0]]) expect(line.top < top).toBe(!inside)
    expect(problems(plot, `top ${top}`)).toEqual([])
  })

  // An hour is 6 px, and the first run is the most important one.
  test.each<[string, number, number[], string[]]>([
    ['a run close before now', 60, [57], ['right', 'left']],
    ['a run close after now', 60, [63], ['left', 'right']],
    ['a run at now', 60, [60], ['right', 'left']],
    ['two runs before now', 90, [60, 30], ['right', 'right', 'right']],
    ['two close runs', 90, [60, 57], ['right', 'right', 'left']],
    ['two close runs in the other order', 90, [57, 60], ['right', 'left', 'right']],
    ['two runs at the same time', 90, [60, 60], ['right', 'right', 'left']],
    ['two runs a few pixels apart', 90, [60, 59.5], ['right', 'right', 'left']],
    ['a run on either side of now', 60, [57, 63], ['right', 'left', 'inside right']],
    ['a run on either side, the later first', 60, [63, 57], ['left', 'right', 'inside left']],
    ['two runs at now', 60, [60, 60], ['right', 'left', 'inside right']],
    ['a run at the start', 90, [0], ['right', 'right']],
  ])('puts the labels of %s', async (_, now, runs, expected) => {
    const { plot } = await setup({ now, runs })
    expect(sides(plot)).toEqual(expected)
    expect(problems(plot, '')).toEqual([])
  })

  test.each<[string, number, number[], number, string[]]>([
    ['two runs close before now', 60, [59, 57], 20, ['right', 'none', 'left']],
    ['two runs close before now, inside', 60, [59, 57], 0, ['right', 'none', 'left']],
    ['a run on both sides without room above', 60, [57, 63], 0, ['right', 'left', 'right']],
    ['three runs around now', 60, [53, 63, 67], 20, ['left', 'left', 'none', 'right']],
    ['three runs around now, inside', 60, [53, 63, 67], 0, ['left', 'left', 'none', 'right']],
  ])('leaves out labels that have no place: %s', async (_, now, runs, top, expected) => {
    const { plot } = await setup({ now, runs, config: { margins: { ...margins, top } } })
    expect(problems(plot, '')).toEqual([])
    expect(sides(plot).map((place) => place.replace('inside ', ''))).toEqual(expected)
  })

  test('starts the line of a run below now when that has no other place', async () => {
    const title = 'A long title that is over the time marks'
    const { plot, clock, markers } = await setup({
      now: 0.5,
      runs: [1.5],
      config: {
        axes: [
          axis('t', { position: 'bottom', style: 'classic' }),
          axis('q', { position: 'left', style: 'classic', label: title }),
        ],
      },
    })
    const check = () => {
      const { now, runs } = read(plot)
      expect(side(now!)).toBe('inside right')
      expect(runs[0].top).toBeGreaterThan(margins.top + 10)
      expect(runs[0].top).toBeLessThan(margins.top + 20)
      expect(problems(plot, '')).toEqual([])
    }
    check()
    plot.update({ margins: { ...margins, top: 5 } })
    clock.set(start + 60 * hour)
    markers.update({ markers: toMarkers([57, 63]) })
    await frame()
    const { now, runs } = read(plot)
    expect(now!.label).toBeDefined()
    // Now stands over the later run here.
    expect(runs[0].top).toBe(5)
    expect(runs[1].top).toBeGreaterThan(15)
    expect(problems(plot, '')).toEqual([])
  })

  test('puts now left of its line rather than in the margin', async () => {
    const { plot } = await setup({ now: 98.5 })
    expect(sides(plot)).toEqual(['left'])
  })

  test('does not put a label above the plot when its line starts below now', async () => {
    const titled = (label: string) => ({
      axes: [
        axis('t', { position: 'bottom', style: 'classic' }),
        axis('q', { position: 'left', style: 'classic', label }),
      ],
    })
    const { plot, clock, markers } = await setup({
      now: 50,
      config: titled('A title that ends just after now'),
    })
    const title = [...plot.element.querySelectorAll('[data-layer="axes"] text')].find(
      ({ textContent }) => textContent?.startsWith('A title'),
    )!
    // Now 10 px before the end of the title, with runs 10 px before and 20 px after now.
    const now = (title.getBoundingClientRect().right - 10 - margins.left) / 6
    clock.set(start + now * hour)
    markers.update({ markers: toMarkers([now - 10 / 6, now + 20 / 6]) })
    await frame()
    expect(side(read(plot).now!)).toBe('inside right')
    expect(read(plot).runs[1].top).toBeGreaterThan(margins.top + 10)
    expect(problems(plot, '')).toEqual([])
  })

  test('keeps labels clear of the line of now when that has no label', async () => {
    const { plot, clock, nowPlugin } = await setup({
      now: 60,
      runs: [57],
      current: { text: undefined },
    })
    for (const top of [20, 0]) {
      plot.update({ margins: { ...margins, top } })
      for (const style of ['plain', 'default'] as const) {
        nowPlugin.update({ style })
        clock.set(start + 60 * hour)
        await frame()
        expect(read(plot).now!.label).toBeUndefined()
        expect(sides(plot)[1]).toMatch(/left$/)
        expect(problems(plot, `${style} ${top}`)).toEqual([])
        clock.set(start + 56 * hour)
        await frame()
        expect(sides(plot)[1]).toMatch(/right$/)
        // The line of the run is not shortened for a label that is not there.
        expect(read(plot).runs[0].top).toBeLessThanOrEqual(top)
      }
    }
    plot.update({ plugins: plot.options.get().resolved.plugins.slice(1), margins })
    await frame()
    expect(sides(plot)).toEqual(['right'])
  })

  test('flips the labels at the edge of the plot element', async () => {
    const config = { margins: { ...margins, right: 0 } }
    const { plot, clock, markers } = await setup({ now: 100, config })
    expect(sides(plot)).toEqual(['left'])
    clock.set(start + 40 * hour)
    markers.update({ markers: toMarkers([99]) })
    await frame()
    expect(sides(plot)).toEqual(['right', 'left'])
    // The margin is only for a label without a free place on the left.
    plot.update({ margins })
    await frame()
    expect(sides(plot)).toEqual(['right', 'left'])
    clock.set(start + 98 * hour)
    await frame()
    expect(sides(plot)).toEqual(['left', 'right'])
    clock.set(start + 99 * hour)
    markers.update({ markers: toMarkers([97]) })
    await frame()
    expect(sides(plot)).toEqual(['right', 'left'])
    expect(problems(plot, 'margin')).toEqual([])
  })

  test('keeps labels and lines clear of a long axis title', async () => {
    const title = 'Water level above the reference level of the country (m)'
    const { plot, clock, markers } = await setup({
      now: 10,
      runs: [20],
      config: {
        axes: [
          axis('t', { position: 'bottom', style: 'classic' }),
          axis('q', { position: 'left', style: 'classic', label: title }),
        ],
      },
    })
    const text = [...plot.element.querySelectorAll('[data-layer="axes"] text')].find(
      ({ textContent }) => textContent === title,
    )!
    const end = text.getBoundingClientRect().right
    const { now, runs } = read(plot)
    expect(now!.x).toBeLessThan(end)
    expect(sides(plot)).toEqual(['inside right', 'inside right'])
    for (const line of [now!, runs[0]]) expect(line.top).toBe(margins.top)
    for (let hours = 0; hours <= 100; hours += 1.3) {
      clock.set(start + hours * hour)
      markers.update({ markers: toMarkers([hours + 7, hours - 5]) })
      await frame()
      expect(problems(plot, `${hours} h`)).toEqual([])
    }
  })

  test('never covers anything while now passes the runs', async () => {
    const clock = sharedClock({ initial: start + 40 * hour })
    const all = []
    for (const runs of [[50], [50, 49.5], [50, 44], [44, 50], [50, 48, 46]]) {
      const { plot } = await setup({ now: 40, runs, current: { clock } })
      all.push({ plot, name: `runs ${runs.join('/')}`, seen: [] as string[] })
    }
    const found: string[] = []
    for (let hours = 40; hours <= 58; hours += 0.25) {
      clock.set(start + hours * hour)
      await frame()
      for (const { plot, name, seen } of all) {
        found.push(...problems(plot, `${name}, now ${hours}`))
        const [now, first] = sides(plot)
        // The first label is only left out between two lines: that of now and of another run.
        const { runs } = read(plot)
        const isNear = (gap: number) => gap > 0.4 && gap < 45
        const lines = [start + hours * hour]
          .map(plot.scales.t.project)
          .concat(runs.map(({ x }) => x))
        const gaps = lines.map((x) => x - runs[0].x)
        const between = gaps.some(isNear) && gaps.some((gap) => isNear(-gap))
        if (first === 'none' && !between) found.push(`${name}, now ${hours}: no first label`)
        if (seen.at(-1) !== now) seen.push(now)
      }
    }
    expect(found).toEqual([])
    // At most one change of sides and back for each run.
    for (const { name, seen } of all) {
      expect(seen.length, `${name}: ${seen.join()}`).toBeLessThanOrEqual(5)
    }
  })

  test('shows the time as well, always or on hover', async () => {
    const { plot, nowPlugin, markers } = await setup({
      now: 60,
      runs: [57],
      current: { label: 'always', format: () => '12:00' },
    })
    expect(nowText(plot).textContent).toBe('Now · 12:00')
    expect(sides(plot)).toEqual(['right', 'left'])

    nowPlugin.update({ label: 'hover' })
    markers.update({ markers: toMarkers([70]) })
    const indicator = plot.element.querySelector('[data-current-time-indicator]')!
    indicator.dispatchEvent(new PointerEvent('pointerleave'))
    await frame()
    expect(nowText(plot).textContent).toBe('Now')
    expect(sides(plot)).toEqual(['right', 'right'])
    indicator.dispatchEvent(new PointerEvent('pointerenter'))
    await frame()
    expect(nowText(plot).textContent).toBe('Now · 12:00')
    // The longer text would reach the run.
    expect(sides(plot)).toEqual(['left', 'right'])
    expect(problems(plot, 'hover')).toEqual([])

    // Without a text and without the time there is only a line.
    nowPlugin.update({ label: 'none', text: undefined })
    await frame()
    expect(read(plot).now!.label).toBeUndefined()
    expect(read(plot).now!.top).toBe(margins.top)
  })

  test('works on a reversed scale, and after zooming until a mark is out of view', async () => {
    const reversed = timeScale({ domain, timeZone: 'UTC', reverse: true })
    const { plot } = await setup({
      now: 60,
      runs: [57],
      config: { scales: { t: reversed, q: linearScale({ domain: [0, 10] }) } },
    })
    // The run is earlier, so on the right here.
    expect(sides(plot)).toEqual(['left', 'right'])
    reversed.domain.set([start + 50 * hour, start + 70 * hour])
    await frame()
    expect(sides(plot)).toEqual(['right', 'right'])
    reversed.domain.set([start + 50 * hour, start + 58 * hour])
    await frame()
    expect(read(plot).now).toBeUndefined()
    expect(sides(plot)).toEqual(['right'])
    reversed.domain.set([start + 58 * hour, start + 70 * hour])
    await frame()
    expect(sides(plot)).toEqual(['right'])
    expect(read(plot).runs).toEqual([])
  })

  test('keeps the labels in place while panning', async () => {
    const { plot, t } = await setup({ now: 60, runs: [57, 30] })
    for (let shift = 0; shift <= 25; shift += 2.3) {
      t.domain.set([domain[0] + shift * hour, domain[1] + shift * hour])
      await frame()
      expect(sides(plot), String(shift)).toEqual(['right', 'left', 'right'])
    }
  })

  test('works next to the default look of the other plugin', async () => {
    const { plot, nowPlugin, markers } = await setup({
      now: 60,
      runs: [57],
      config: { margins: { ...margins, top: 40 } },
    })
    for (const style of ['plain', 'default'] as const) {
      nowPlugin.update({ style })
      markers.update({ style: style === 'plain' ? 'default' : 'plain' })
      for (let hours = 50; hours <= 70; hours += 0.5) {
        markers.update({ markers: toMarkers([hours]) })
        await frame()
        const { now, runs } = read(plot)
        const { label } = runs[0]
        expect(label, `${style} ${hours}`).toBeDefined()
        expect(overlap(label!, now!.label!), `${style} ${hours}`).toBe(false)
        if (label!.bottom < 40) {
          const stem = new DOMRect(now!.x, now!.top, 0.02, 40 - now!.top)
          expect(overlap(label!, stem), `${style} ${hours}`).toBe(false)
        }
      }
    }
  })

  test('changes nothing in the plot until now has visibly moved', async () => {
    const { plot, clock } = await setup({ now: 60.02, runs: [57] })
    let mutations = 0
    const observer = new MutationObserver((records) => {
      mutations += records.length
    })
    observer.observe(plot.element, { subtree: true, childList: true, attributes: true })
    for (let second = 1; second <= 5; second += 1) {
      clock.set(start + 60.02 * hour + second * 1000)
      await frame()
    }
    expect(mutations).toBe(0)
    clock.set(start + 61 * hour)
    await frame()
    expect(mutations).toBeGreaterThan(0)
    observer.disconnect()
  })

  test('follows the font and color variables', async () => {
    const element = document.documentElement
    element.style.setProperty('--fews-chart-font-size', '14.4px')
    try {
      const { plot } = await setup({ now: 60, runs: [30], config: { themeElement: element } })
      expect(getComputedStyle(nowText(plot)).fontSize).toBe('14.4px')
      element.style.setProperty('--fews-chart-time-label-font-size', '10px')
      element.style.setProperty('--fews-chart-time-label-font-weight', '700')
      element.style.setProperty('--fews-chart-time-marker-color', 'rgb(1, 2, 3)')
      await vi.waitFor(() => expect(getComputedStyle(nowText(plot)).fontSize).toBe('10px'))
      await frame()
      const text = getComputedStyle(runText(plot, 1)!)
      expect([text.fontSize, text.fontWeight, text.fill]).toEqual(['10px', '700', 'rgb(1, 2, 3)'])
      const line = plot.element.querySelector('[data-time-marker] line')!
      expect(getComputedStyle(line).stroke).toBe('rgb(1, 2, 3)')
      // The default look keeps the tooltip font.
      expect(plot.theme.get().fonts.tooltip.size).toBe(14.4)
    } finally {
      for (const name of [
        'font-size',
        'time-label-font-size',
        'time-label-font-weight',
        'time-marker-color',
      ]) {
        element.style.removeProperty(`--fews-chart-${name}`)
      }
    }
  })

  test.each(['light', 'dark'] as const)(
    'has enough contrast in %s, also on the tint',
    async (theme) => {
      const { plot, clock } = await setup({ now: 60, runs: [30], config: { theme } })
      const { background, accent } = plot.theme.get()
      const tinted = blend(accent, background, 0.08)
      const color = (node: Element, name: 'fill' | 'stroke') => getComputedStyle(node)[name]
      expect(contrast(color(nowText(plot), 'fill'), background)).toBeGreaterThanOrEqual(4.5)
      expect(color(nowText(plot), 'fill')).toBe(rgb(accent).toString())

      plot.update({ margins: { ...margins, top: 0 } })
      clock.set(start + 20 * hour)
      await frame()
      for (const backdrop of [background, tinted]) {
        for (const text of [nowText(plot), runText(plot, 1)!]) {
          expect(contrast(color(text, 'fill'), backdrop)).toBeGreaterThanOrEqual(4.5)
        }
        for (const selector of ['[data-current-time-line]', '[data-time-marker] line']) {
          const line = plot.element.querySelector(selector)!
          expect(contrast(color(line, 'stroke'), backdrop)).toBeGreaterThanOrEqual(3)
        }
      }
    },
  )

  test('is in an exported PNG', async () => {
    const { plot, element } = await setup({ now: 60, runs: [30] })
    element.style.setProperty('--fews-chart-accent', 'rgb(0, 0, 255)')
    element.style.setProperty('--fews-chart-time-marker-color', 'rgb(255, 0, 0)')
    const bitmap = await createImageBitmap(await plotToPng(plot, { legend: false, scale: 2 }))
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
    const context = canvas.getContext('2d')!
    context.drawImage(bitmap, 0, 0)
    /** Pixels of one of the colors in a column of the plot, which has 12 px around it. */
    const count = (x: number, from: number, to: number, channel: number) => {
      const { data } = context.getImageData((x + 12) * 2 - 2, (from + 12) * 2, 4, (to - from) * 2)
      let rows = 0
      for (let row = 0; row < (to - from) * 2; row += 1) {
        const found = [0, 1, 2, 3].some((column) => {
          const at = (row * 4 + column) * 4
          const others = [0, 1, 2].filter((other) => other !== channel)
          return data[at + channel] > 200 && others.every((other) => data[at + other] < 60)
        })
        if (found) rows += 1
      }
      return rows / ((to - from) * 2)
    }
    // The row above the plot, and the plot itself: solid for now and dashed for the run.
    for (const [from, to] of [
      [8, 18],
      [30, 180],
    ]) {
      expect(count(410, from, to, 2)).toBeGreaterThan(0.95)
      const dashes = count(230, from, to, 0)
      expect(dashes).toBeGreaterThan(0.4)
      expect(dashes).toBeLessThan(0.8)
    }
  })

  test('is in an exported image, without the styles of the page', async () => {
    const { plot, element } = await setup({ now: 60, runs: [30] })
    element.style.setProperty('--marker', 'rgb(1, 2, 3)')
    element.style.setProperty('--fews-chart-time-marker-color', 'var(--marker)')
    element.style.setProperty('--fews-chart-time-label-font-size', '11px')
    const markup = await plotToSvg(plot, { width: 700 })
    const image = new DOMParser().parseFromString(markup, 'image/svg+xml')
    const text = (content: string) =>
      [...image.querySelectorAll('text')].find(({ textContent }) => textContent === content)!
    expect(text('T0').getAttribute('fill')).toBe('rgb(1, 2, 3)')
    expect(text('Now').getAttribute('fill')).toBe(rgb(plot.theme.get().accent).toString())
    for (const content of ['T0', 'Now']) {
      expect(text(content).getAttribute('font-size')).toBe('11px')
      expect(text(content).getAttribute('font-weight')).toBe('600')
    }
    const lines = [...image.querySelectorAll('line[stroke-width="1.5px"]')]
    expect(lines.map((line) => line.getAttribute('stroke-dasharray'))).toEqual(
      expect.arrayContaining(['4px, 3px']),
    )
    expect(lines).toHaveLength(2)
    expect(markup).not.toContain('var(')
  })
})
