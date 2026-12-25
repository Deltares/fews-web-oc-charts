import { afterEach, describe, expect, test, vi } from 'vite-plus/test'
import {
  adjustMarkColor,
  createPlot,
  currentTime,
  line,
  linearScale,
  timeScale,
  type ColorContrast,
  type Plot,
} from '../../src/index.js'

const plots: Plot[] = []
const hosts: HTMLElement[] = []

afterEach(() => {
  for (const plot of plots.splice(0)) plot.destroy()
  for (const host of hosts.splice(0)) host.remove()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const colors = [
  '#111',
  'navy',
  'yellow',
  '#808080',
  'orange',
  'rgba(20, 20, 60, 0.8)',
  'oklch(25% 0.08 240)',
]

/** The strokes that line marks of these colors get in a real plot. */
async function plotStrokes(
  theme: 'light' | 'dark',
  colorContrast: ColorContrast,
  variables: Record<string, string>,
) {
  const host = document.createElement('div')
  for (const [name, value] of Object.entries(variables)) host.style.setProperty(name, value)
  document.body.append(host)
  hosts.push(host)
  const plot = createPlot(host, {
    width: 300,
    height: 200,
    theme,
    colorContrast,
    scales: { x: linearScale({ domain: [0, 1] }), y: linearScale({ domain: [0, 1] }) },
    directions: { x: 'x', y: 'y' },
    marks: colors.map((stroke) =>
      line({ x: 'x', y: 'y', xValues: [0, 1], yValues: [0, 1], stroke }),
    ),
  })
  plots.push(plot)
  const strokes = () =>
    [...plot.element.querySelectorAll('[data-mark="line"]')].map((node) =>
      node.getAttribute('stroke'),
    )
  await vi.waitFor(() => {
    expect(strokes()).toHaveLength(colors.length)
    expect(strokes()).not.toContain(null)
  })
  return strokes()
}

describe('adjustMarkColor', () => {
  test.each([
    { theme: 'light', background: '#fff', tooltipBackground: undefined },
    { theme: 'dark', background: '#383838', tooltipBackground: undefined },
    { theme: 'dark', background: '#383838', tooltipBackground: '#222' },
    { theme: 'dark', background: 'oklch(30% 0.02 240)', tooltipBackground: undefined },
    { theme: 'light', background: 'none', tooltipBackground: undefined },
    { theme: 'dark', background: 'transparent', tooltipBackground: undefined },
    { theme: 'dark', background: '', tooltipBackground: undefined },
  ] as const)(
    'gives the color of a line mark: $theme, plot "$background", tooltip $tooltipBackground',
    async ({ theme, background, tooltipBackground }) => {
      const strokes = await plotStrokes(theme, 'auto', {
        '--fews-chart-background': background,
        '--fews-chart-tooltip-background': tooltipBackground ?? '',
      })
      const adjusted = colors.map((color) =>
        adjustMarkColor(color, { theme, background, tooltipBackground }),
      )
      expect(adjusted).toEqual(strokes)
      expect(adjusted).not.toEqual(colors)
    },
  )

  test.each(['dark', 'light'] as const)(
    'gives the color of a line over the tint of the future: %s',
    async (theme) => {
      const background = theme === 'dark' ? 'rgb(54, 54, 54)' : '#fff'
      const host = document.createElement('div')
      host.style.setProperty('--fews-chart-background', background)
      document.body.append(host)
      hosts.push(host)
      const now = currentTime({ x: 'x', futureTint: false })
      const plot = createPlot(host, {
        width: 300,
        height: 200,
        theme,
        colorContrast: 'auto',
        scales: { x: timeScale({ domain: [0, 1000] }), y: linearScale({ domain: [0, 1] }) },
        directions: { x: 'x', y: 'y' },
        marks: [line({ x: 'x', y: 'y', xValues: [0, 1000], yValues: [0, 1], stroke: 'navy' })],
        plugins: [now],
      })
      plots.push(plot)
      const stroke = () => plot.element.querySelector('[data-mark="line"]')?.getAttribute('stroke')
      const plain = adjustMarkColor('navy', { theme, background })
      await vi.waitFor(() => expect(stroke()).toBe(plain))

      now.update({ futureTint: true })
      const color = plot.theme.get().accent
      const tinted = adjustMarkColor('navy', { theme, background, futureTint: { color } })
      // Only a tint that lightens a dark plot asks for another color.
      expect(tinted === plain).toBe(theme === 'light')
      expect(adjustMarkColor('navy', { theme, background, futureTint: {} })).toBe(tinted)
      await vi.waitFor(() => expect(stroke()).toBe(tinted))

      plot.update({ plugins: [] })
      await vi.waitFor(() => expect(stroke()).toBe(plain))
    },
  )

  test('returns the color unchanged with colorContrast none, as in the plot', async () => {
    const strokes = await plotStrokes('dark', 'none', { '--fews-chart-background': '#383838' })
    const context = { theme: 'dark', background: '#383838', colorContrast: 'none' } as const
    expect(colors.map((color) => adjustMarkColor(color, context))).toEqual(strokes)
    expect(strokes).toEqual(colors)
    expect(adjustMarkColor('var(--series)', context)).toBe('var(--series)')
  })

  test('rejects values that need an element, instead of guessing', () => {
    const context = { theme: 'dark', background: '#383838' } as const
    for (const color of ['var(--series)', 'currentColor', 'color-mix(in srgb, var(--a), red)']) {
      expect(() => adjustMarkColor(color, context)).toThrow('Pass its computed color')
    }
    expect(() => adjustMarkColor('red', { background: 'var(--canvas)' })).toThrow('background')
    expect(() =>
      adjustMarkColor('red', { background: '#fff', tooltipBackground: 'inherit' }),
    ).toThrow('tooltipBackground')
    expect(() => adjustMarkColor('no-color', context)).toThrow('Cannot adjust contrast')
  })

  test('rejects colors that follow the color scheme of an element', () => {
    const context = { theme: 'dark', background: '#383838' } as const
    for (const color of [
      'Canvas',
      'canvastext',
      ' Highlight ',
      'light-dark(#111, #eee)',
      'color-mix(in srgb, CanvasText, red)',
    ]) {
      expect(() => adjustMarkColor(color, context), color).toThrow('Pass its computed color')
      expect(() => adjustMarkColor('navy', { ...context, background: color }), color).toThrow(
        'background',
      )
    }
    // Not system colors: the id of a gradient, which is left as it is.
    expect(adjustMarkColor('url(#highlight)', context)).toBe('url(#highlight)')
  })

  test('works without matchMedia for an explicit theme', () => {
    vi.stubGlobal('matchMedia', undefined)
    expect(adjustMarkColor('navy', { theme: 'dark', background: '#373737' })).toMatch(/^rgb/)
    expect(adjustMarkColor('navy', { theme: 'light', background: '#fefefe' })).toBe('navy')
  })

  test('reuses results, while theme auto follows the system theme', () => {
    const fromOklch = 'oklch(26% 0.08 240)'
    const context = { theme: 'dark', background: '#363636' } as const
    const first = adjustMarkColor(fromOklch, context)
    const probe = vi.spyOn(document, 'createElementNS')
    expect(adjustMarkColor(fromOklch, { ...context })).toBe(first)
    expect(probe).not.toHaveBeenCalled()
    expect(adjustMarkColor(fromOklch, { ...context, background: '#777' })).not.toBe(first)

    let matches = false
    vi.stubGlobal('matchMedia', () => ({ matches }))
    const light = adjustMarkColor('navy', { background: '' })
    expect(light).toBe(adjustMarkColor('navy', { background: '', theme: 'light' }))
    matches = true
    const dark = adjustMarkColor('navy', { background: '' })
    expect(dark).toBe(adjustMarkColor('navy', { background: '', theme: 'dark' }))
    expect(dark).not.toBe(light)
    matches = false
    expect(adjustMarkColor('navy', { background: '' })).toBe(light)
  })

  test('rejects missing and unknown settings', () => {
    expect(() => adjustMarkColor('red', {} as never)).toThrow('background must be a string')
    expect(() => adjustMarkColor('red', { background: '#fff', minimum: 3 } as never)).toThrow()
    expect(() => adjustMarkColor('red', { background: '#fff', theme: 'x' as never })).toThrow(
      'theme must be',
    )
    expect(() =>
      adjustMarkColor('red', { background: '#fff', colorContrast: 'x' as never }),
    ).toThrow('colorContrast must be')
  })
})
