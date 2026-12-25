import { afterEach, describe, expect, test } from 'vite-plus/test'
import {
  axis,
  createPlot,
  crossSectionSelect,
  crosshair,
  linearScale,
  timeScale,
  type Plot,
} from '../../src/index.js'

const hour = 3_600_000
const start = Date.UTC(2030, 0, 1)
const plots: Plot[] = []

async function frame() {
  // The label is placed after the layout, and the axis follows the label.
  for (let count = 0; count < 4; count += 1) await new Promise(requestAnimationFrame)
}

afterEach(() => {
  for (const plot of plots.splice(0)) {
    const host = plot.element.parentElement
    plot.destroy()
    host?.remove()
  }
})

async function setup(
  plugins: NonNullable<Parameters<typeof createPlot>[1]>['plugins'],
  style: 'default' | 'classic' = 'default',
  kind: 'time' | 'linear' = 'time',
) {
  const host = document.createElement('div')
  document.body.append(host)
  const domain = [start, start + 48 * hour] as const
  const plot = createPlot(host, {
    width: 600,
    height: 200,
    margins: { top: 10, right: 20, bottom: 30, left: 30 },
    axisLayout: style === 'classic' ? 'inset' : 'outside',
    scales: {
      t: kind === 'time' ? timeScale({ domain, timeZone: 'UTC' }) : linearScale({ domain }),
      q: linearScale({ domain: [0, 10] }),
    },
    axes: [
      axis('t', { position: 'bottom', style, label: 'Time' }),
      axis('q', { position: 'left', style }),
    ],
    plugins,
  })
  plots.push(plot)
  await frame()
  return plot
}

function labels(plot: Plot) {
  const group = plot.element.querySelector('[data-layer="axes"] [data-position="bottom"]')!
  return [...group.querySelectorAll('text')]
}
const hidden = (plot: Plot) =>
  labels(plot).filter((text) => text.getAttribute('visibility') === 'hidden')

function expectClear(plot: Plot, callout: string) {
  const box = plot.element.querySelector(callout)!.getBoundingClientRect()
  for (const text of labels(plot)) {
    if (text.getAttribute('visibility') === 'hidden' || text.textContent === 'Time') continue
    const rect = text.getBoundingClientRect()
    const cut =
      rect.left < box.right &&
      box.left < rect.right &&
      rect.top < box.bottom &&
      box.top < rect.bottom
    expect(cut, text.textContent ?? '').toBe(false)
  }
}

describe('axis dates under a time label', () => {
  test.each(['default', 'classic'] as const)(
    'are hidden completely under the selected time (%s)',
    async (style) => {
      const interaction = crossSectionSelect(start + 24 * hour, undefined, { x: 't' })
      const plot = await setup([interaction], style)
      expect(hidden(plot).length).toBeGreaterThan(0)
      expect(hidden(plot).length).toBeLessThan(labels(plot).length)
      expectClear(plot, '[data-cross-section-callout]')

      const before = hidden(plot).map((text) => text.textContent)
      interaction.setValue(start + 3 * hour)
      await frame()
      expect(hidden(plot).map((text) => text.textContent)).not.toEqual(before)
      expectClear(plot, '[data-cross-section-callout]')

      // The axis is drawn anew after a pan or a new size.
      plot.scales.t.scale.update({ domain: [start - 7 * hour, start + 41 * hour] })
      await frame()
      expectClear(plot, '[data-cross-section-callout]')
      plot.update({ width: 420 })
      await frame()
      expectClear(plot, '[data-cross-section-callout]')

      plot.update({ plugins: [] })
      await frame()
      expect(hidden(plot)).toEqual([])
    },
  )

  test('hides a time together with the date below it', async () => {
    const interaction = crossSectionSelect(start + 24 * hour, undefined, { x: 't' })
    const plot = await setup([interaction])
    const texts = labels(plot)
    const contexts = texts.filter((text) => text.dataset.tickContext !== undefined)
    expect(contexts.length).toBeGreaterThan(0)
    for (const text of contexts) {
      const time = texts[texts.indexOf(text) - 1]
      expect(text.getAttribute('visibility')).toBe(time.getAttribute('visibility'))
    }
  })

  test('are hidden under the time of the pointer while it is shown', async () => {
    const plot = await setup([crosshair({ mode: 'x', labels: { x: 't' } })])
    expect(hidden(plot)).toEqual([])
    const rect = plot.element.getBoundingClientRect()
    const move = (type: string) =>
      plot.element.dispatchEvent(
        new PointerEvent(type, {
          clientX: rect.left + plot.scales.t.project(start + 24 * hour),
          clientY: rect.top + 50,
          isPrimary: true,
        }),
      )
    move('pointermove')
    await frame()
    expect(hidden(plot).length).toBeGreaterThan(0)
    expectClear(plot, '[data-crosshair-label="x"]')
    move('pointerleave')
    await frame()
    expect(hidden(plot)).toEqual([])
  })

  test('stay on an axis that is not time', async () => {
    const plot = await setup(
      [crossSectionSelect(start + 24 * hour, undefined, { x: 't' })],
      'default',
      'linear',
    )
    expect(hidden(plot)).toEqual([])
  })
})
