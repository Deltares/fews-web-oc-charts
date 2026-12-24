import { afterEach, describe, expect, test, vi } from 'vite-plus/test'
import {
  axis,
  createPlot,
  crossSectionSelect,
  currentTime,
  line,
  linearScale,
  sharedClock,
  timeMarkers,
  timeScale,
  type Plot,
} from '../../src/index.js'

const hour = 3_600_000
const start = Date.UTC(2026, 11, 20)
const t0 = start + 97 * hour
const domain: [number, number] = [start, start + 186 * hour]

const plots: Plot[] = []
const hosts: HTMLElement[] = []

afterEach(() => {
  for (const plot of plots.splice(0)) plot.destroy()
  for (const element of hosts.splice(0)) element.remove()
})

async function frame() {
  for (let i = 0; i < 3; i += 1) await new Promise(requestAnimationFrame)
}

interface Case {
  readonly width: number
  /** Hours of the runs relative to the first one. */
  readonly runs: readonly number[]
  readonly top: number
}

const name = ({ width, runs, top }: Case) => `${width} px, runs ${runs.join('/')} h, top ${top}`

/** Overlapping hosts, because a plot outside the viewport is not drawn. */
async function setup(options: Case, clock = sharedClock({ initial: t0 }), values = false) {
  const host = document.createElement('div')
  host.style.cssText = 'position: fixed; top: 0; left: 0'
  document.body.append(host)
  hosts.push(host)
  const t = timeScale({ domain })
  const plot = createPlot(host, {
    width: options.width,
    height: 300,
    margins: { top: options.top, right: 10, bottom: 10, left: 10 },
    scales: { t, q: linearScale({ domain: [0, 10] }) },
    axes: [axis('t', { position: 'bottom' }), axis('q', { position: 'left' })],
    marks: [line({ x: 't', y: 'q', xValues: domain, yValues: [9.8, 9.8] })],
    plugins: [
      currentTime({ clock, text: 'Now', label: 'none' }),
      timeMarkers({
        markers: options.runs.map((hours, index) => ({
          id: `run-${index + 1}`,
          time: t0 + hours * hour,
          label: options.runs.length > 1 ? `T0 [${index + 1}]` : 'T0',
        })),
      }),
      ...(values ? [crossSectionSelect(t0, undefined, { x: 't', interpolate: true })] : []),
    ],
  })
  plots.push(plot)
  await vi.waitFor(() =>
    expect(plot.element.querySelector('[data-layer="time-markers"]')).not.toBeNull(),
  )
  await frame()
  return { plot, t, clock }
}

type Box = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>

function read({ element }: Plot) {
  const markers = [...element.querySelectorAll('[data-time-marker]')].map((group) => {
    const label = element.querySelector(
      `[data-time-marker-label="${group.getAttribute('data-time-marker')}"]`,
    )
    const triangle: Box = group.querySelector('polygon')!.getBoundingClientRect()
    const x = (triangle.left + triangle.right) / 2
    const bottom =
      element.getBoundingClientRect().top + Number(group.querySelector('line')!.getAttribute('y2'))
    return {
      x,
      triangle,
      line: { left: x, right: x, top: triangle.bottom, bottom },
      label: label?.getBoundingClientRect(),
    }
  })
  const values = [...element.querySelectorAll('[data-cross-section-entry] text')]
  return {
    markers,
    now: element.querySelector('[data-current-time-label]')!.getBoundingClientRect() as Box,
    values: values.map((value) => value.getBoundingClientRect() as Box),
  }
}

type Marker = ReturnType<typeof read>['markers'][number]

const distance = (a: Box, b: Box) =>
  Math.hypot(
    Math.max(0, a.left - b.right, b.left - a.right),
    Math.max(0, a.top - b.bottom, b.top - a.bottom),
  )
const toMarker = (box: Box, { triangle, line: guide }: Marker) =>
  Math.min(distance(box, triangle), distance(box, guide))
const toCenter = (box: Box, { x }: Marker) => Math.abs((box.left + box.right) / 2 - x)
const overlap = (a: Box, b: Box) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom

/** Everything that is wrong with the labels of a plot, so one failure shows all cases. */
function problems(plot: Plot, where: string) {
  const { markers, now, values } = read(plot)
  const found: string[] = []
  for (const [index, own] of markers.entries()) {
    if (overlap(own.triangle, now)) found.push(`${where}: triangle ${index + 1} under now`)
    const { label } = own
    if (!label) {
      if (index === 0) found.push(`${where}: no first label`)
      continue
    }
    const others = markers.filter((other) => other !== own)
    for (const other of others) {
      // Font boxes are a little taller than the space reserved for them.
      if (
        toCenter(label, own) > toCenter(label, other) + 0.5 ||
        toMarker(label, own) > toMarker(label, other) + 0.5
      ) {
        found.push(`${where}: label ${index + 1} is nearer to another marker`)
      }
    }
    const taken = [
      now,
      ...values,
      ...others.flatMap((other) => [other.triangle, ...(other.label ? [other.label] : [])]),
    ]
    if (taken.some((box) => overlap(label, box))) found.push(`${where}: label ${index + 1} covered`)
  }
  return found
}

const cases: Case[] = [780, 1240].flatMap((width) =>
  [40, 0].flatMap((top) =>
    [[0], [0, -6], [0, -12], [0, -6, -12], [0, -12, -24]].map((runs) => ({ width, runs, top })),
  ),
)

/** Which way the label of the first marker goes, relative to its line. */
function place(plot: Plot) {
  const { x, triangle, label } = read(plot).markers[0]
  if (!label) return 'none'
  const offset = (label.left + label.right) / 2 - x
  const row = label.top > triangle.top - 4 ? 'inside' : 'above'
  if (Math.abs(offset) < 1) return `${row} center`
  return `${row} ${offset < 0 ? 'left' : 'right'}`
}

describe('labels of time markers', () => {
  test('are never nearer to another marker while now passes', async () => {
    const clock = sharedClock({ initial: t0 })
    const all = []
    for (const options of cases) all.push({ options, ...(await setup(options, clock)) })
    const found: string[] = []
    for (let hours = -4; hours <= 14; hours += 0.5) {
      clock.set(t0 + hours * hour)
      await frame()
      for (const { options, plot } of all) {
        found.push(...problems(plot, `${name(options)}, now ${hours} h`))
      }
    }
    expect(found).toEqual([])
  })

  test('stay clear of the value labels of a cross-section', async () => {
    const found: string[] = []
    const clock = sharedClock({ initial: t0 })
    const all = []
    for (const options of cases) all.push({ options, ...(await setup(options, clock, true)) })
    for (const hours of [0, 1, 3, 6, 9]) {
      clock.set(t0 + hours * hour)
      await frame()
      for (const { options, plot } of all) {
        expect(read(plot).values.length).toBeGreaterThan(0)
        found.push(...problems(plot, `${name(options)}, now ${hours} h`))
      }
    }
    expect(found).toEqual([])
  })

  test('do not go back and forth while time passes', async () => {
    const clock = sharedClock({ initial: t0 })
    const all = []
    for (const options of cases) {
      all.push({ options, ...(await setup(options, clock)), seen: [] as string[] })
    }
    for (let hours = -14; hours <= 20; hours += 0.25) {
      clock.set(t0 + hours * hour)
      await frame()
      for (const { plot, seen } of all) {
        const current = place(plot)
        if (seen.at(-1) !== current) seen.push(current)
      }
    }
    for (const { options, seen } of all) {
      // Only the place without now nearby comes back, after now has passed.
      const between = seen.slice(1, -1)
      expect(new Set(between).size, `${name(options)}: ${seen.join(', ')}`).toBe(between.length)
      expect(seen, name(options)).not.toContain('none')
    }
  })

  test('stay in place while panning, and do not go back and forth while zooming', async () => {
    const { plot, t, clock } = await setup({ width: 780, runs: [0, -12], top: 40 })
    clock.set(t0 + 2 * hour)
    await frame()
    const offset = () => {
      const { x, label } = read(plot).markers[0]
      return Math.round(((label!.left + label!.right) / 2 - x) * 5) / 5
    }
    const before = offset()
    for (let shift = -40; shift <= 40; shift += 3.7) {
      t.domain.set([domain[0] + shift * hour, domain[1] + shift * hour])
      await frame()
      expect(offset(), `shift ${shift}`).toBeCloseTo(before, 0)
      expect(problems(plot, `shift ${shift}`)).toEqual([])
    }
    const seen: string[] = []
    for (let half = 200; half >= 10; half *= 0.95) {
      t.domain.set([t0 - half * hour, t0 + half * hour])
      await frame()
      expect(problems(plot, `half ${half}`)).toEqual([])
      const current = place(plot)
      if (seen.at(-1) !== current) seen.push(current)
    }
    expect(new Set(seen).size, seen.join(', ')).toBe(seen.length)
  })
})
