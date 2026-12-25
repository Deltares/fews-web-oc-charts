import { describe, expect, test } from 'vite-plus/test'
import { rgb } from 'd3-color'
import {
  improveColorContrast,
  mutedTooltipColor,
  readableTextColor,
  resolveMarkColor,
} from '../../src/theme/color-contrast.js'
import { resolveTheme, roleFonts, type ThemeTokens } from '../../src/theme/theme.js'
import { resolveLineStyles, resolveCompositeStyle } from '../../src/plot/marks/mark-styles.js'

const theme: ThemeTokens = {
  colorContrast: 'auto',
  background: '#182026',
  foreground: '#edf2f4',
  grid: '#45545e',
  accent: '#66c2ff',
  tooltipBackground: '#000',
  tooltipColor: '#edf2f4',
  fontFamily: 'sans-serif',
  fontSize: 12,
  fonts: roleFonts({ family: 'sans-serif', size: 12, weight: 'normal', variantNumeric: 'normal' }),
}

function contrast(color: string, background: string) {
  const foreground = rgb(color)
  const back = rgb(background)
  const luminance = (channels: number[]) => {
    const values = channels.map((channel) => {
      const value = channel / 255
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
    })
    return values[0] * 0.2126 + values[1] * 0.7152 + values[2] * 0.0722
  }
  const first = luminance(
    [foreground.r, foreground.g, foreground.b].map(
      (channel, i) =>
        channel * foreground.opacity + [back.r, back.g, back.b][i] * (1 - foreground.opacity),
    ),
  )
  const second = luminance([back.r, back.g, back.b])
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05)
}

function hue(color: string) {
  const value = rgb(color)
  const [r, g, b] = [value.r, value.g, value.b].map((channel) => {
    const v = channel / 255
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return Math.atan2(
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
  )
}

describe('automatic color contrast', () => {
  test.each(['#fff', '#000', '#182026', '#807060'])(
    'meets numeric thresholds on background %s without changing adequate colors',
    (background) => {
      for (const color of [
        '#000',
        '#fff',
        '#222',
        '#eee',
        '#800000',
        '#000080',
        '#008000',
        'red',
        'lime',
        'blue',
        'cyan',
        'magenta',
        'yellow',
        'rebeccapurple',
        'hsl(35, 100%, 80%)',
      ]) {
        for (const target of [3, 4.5]) {
          const adjusted = improveColorContrast(color, background, target)
          expect(
            contrast(adjusted, background),
            `${color} on ${background}`,
          ).toBeGreaterThanOrEqual(target)
          if (contrast(color, background) >= target) expect(adjusted).toBe(color)
          else {
            expect(adjusted).not.toBe(color)
            expect(contrast(adjusted, background)).toBeLessThan(target + 0.12)
          }
          const channels = rgb(adjusted)
          for (const channel of [channels.r, channels.g, channels.b]) {
            expect(channel).toBeGreaterThanOrEqual(0)
            expect(channel).toBeLessThanOrEqual(255)
          }
        }
      }
    },
  )

  test.each([
    ['#800000', '#182026'],
    ['#000080', '#182026'],
    ['#008000', '#000'],
    ['#ffff00', '#fff'],
    ['#00ffff', '#fff'],
    ['#ffaaaa', '#fff'],
  ])('preserves the hue of %s against %s', (color, background) => {
    const adjusted = improveColorContrast(color, background, 4.5)
    const delta = hue(adjusted) - hue(color)
    expect(Math.abs(Math.atan2(Math.sin(delta), Math.cos(delta)))).toBeLessThan(0.04)
    expect(contrast(adjusted, background)).toBeGreaterThanOrEqual(4.5)
  })

  test('meets targets across an sRGB sample grid and respects alpha-limited maxima', () => {
    for (const r of [0, 64, 128, 192, 255]) {
      for (const g of [0, 64, 128, 192, 255]) {
        for (const b of [0, 64, 128, 192, 255]) {
          for (const background of ['#fff', '#182026', '#777']) {
            for (const target of [3, 4.5]) {
              const color = rgb(r, g, b).formatRgb()
              expect(
                contrast(improveColorContrast(color, background, target), background),
              ).toBeGreaterThanOrEqual(target)
            }
          }
        }
      }
    }
    for (const background of ['#fff', '#182026', '#777']) {
      for (const alpha of [0.1, 0.5, 0.9]) {
        const maximum = Math.max(
          contrast(rgb(0, 0, 0, alpha).formatRgb(), background),
          contrast(rgb(255, 255, 255, alpha).formatRgb(), background),
        )
        const color = rgb(64, 32, 96, alpha).formatRgb()
        const adjusted = improveColorContrast(color, background, 4.5)
        expect(rgb(adjusted).opacity).toBe(alpha)
        expect(contrast(adjusted, background)).toBeGreaterThanOrEqual(Math.min(4.5, maximum))
      }
    }
  })

  test('retains transparency and chooses the best attainable contrast when alpha limits it', () => {
    const color = 'rgba(32, 16, 16, 0.7)'
    const adjusted = improveColorContrast(color, '#182026', 4.5)
    expect(rgb(adjusted).opacity).toBe(0.7)
    expect(contrast(adjusted, '#182026')).toBeGreaterThanOrEqual(4.5)
    const faint = improveColorContrast('rgba(200, 220, 255, 0.1)', '#fff', 4.5)
    expect(rgb(faint).opacity).toBe(0.1)
    expect(contrast(faint, '#fff')).toBeCloseTo(contrast('rgba(0, 0, 0, 0.1)', '#fff'))
    expect(improveColorContrast('transparent', '#fff', 4.5)).toBe('transparent')
  })

  test('is opt-in and preserves non-color SVG paints', () => {
    for (const color of ['#222', 'var(--series-color)', 'currentColor', 'url(#gradient)', 'none']) {
      expect(resolveMarkColor(color, { ...theme, colorContrast: 'none' })).toBe(color)
    }
    for (const color of ['none', 'context-fill', 'context-stroke', 'url(#gradient)']) {
      expect(resolveMarkColor(color, theme)).toBe(color)
    }
  })

  test('compares marks with the plot and the tooltip, and labels with the tooltip only', () => {
    const mark = resolveMarkColor('#222', theme)
    const label = resolveMarkColor('#222', theme, 'text')
    expect(contrast(mark, theme.tooltipBackground)).toBeGreaterThanOrEqual(3)
    expect(contrast(mark, theme.background)).toBeGreaterThanOrEqual(3)
    expect(contrast(mark, theme.background)).toBeLessThan(3.12)
    expect(contrast(label, theme.tooltipBackground)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(label, theme.tooltipBackground)).toBeLessThan(4.62)
    expect(resolveMarkColor('currentColor', theme)).toBe(theme.foreground)
    for (const background of ['#fff', '#000', '#383838', '#777']) {
      const tokens = { ...theme, background }
      const adjusted = resolveMarkColor('#222', tokens)
      expect(contrast(adjusted, background)).toBeGreaterThanOrEqual(3)
      expect(contrast(adjusted, theme.tooltipBackground)).toBeGreaterThanOrEqual(3)
      const plotText = resolveMarkColor('#222', tokens, 'plotText')
      expect(contrast(plotText, background)).toBeGreaterThanOrEqual(4.5)
      expect(resolveMarkColor('#222', tokens, 'text')).toBe(label)
    }
    // Nothing is known about what is behind a translucent plot.
    const transparent = resolveMarkColor('#222', { ...theme, background: 'transparent' })
    expect(contrast(transparent, theme.tooltipBackground)).toBeLessThan(3.12)
    const lightTooltip = { ...theme, background: '#fff', tooltipBackground: '#fff' }
    expect(resolveMarkColor('#222', lightTooltip)).toBe('#222')
    expect(resolveMarkColor('#222', lightTooltip, 'text')).toBe('#222')
    expect(resolveMarkColor('#222', lightTooltip)).not.toBe(mark)
  })

  test('keeps a color that passes on both backgrounds, and prefers the plot if it cannot', () => {
    const dark = { ...theme, background: '#383838' }
    for (const color of ['orange', '#66c2ff', '#ff00ff']) {
      expect(contrast(color, dark.background)).toBeGreaterThanOrEqual(3)
      expect(resolveMarkColor(color, dark)).toBe(color)
    }
    // #808080 reaches 3:1 on the black tooltip, but not on the plot.
    expect(contrast('#808080', '#000')).toBeGreaterThanOrEqual(3)
    expect(resolveMarkColor('#808080', dark)).not.toBe('#808080')
    // No lightness reaches 3:1 on both of these.
    const conflicting = resolveMarkColor('#666', {
      ...theme,
      background: '#555',
      tooltipBackground: '#fff',
    })
    expect(contrast(conflicting, '#555')).toBeGreaterThanOrEqual(3)
  })

  test.each(['none', ' NONE ', 'url(#gradient)', 'transparent'])(
    'leaves out a plot background of "%s"',
    (background) => {
      const light = { ...theme, background, tooltipBackground: '#fff' }
      expect(resolveMarkColor('#111', light)).toBe('#111')
      expect(resolveMarkColor('#111', light, 'plotText')).toBe('#111')
    },
  )

  test('mutes tooltip text, but keeps it readable on the tooltip', () => {
    for (const [mode, prefersDark] of [
      ['light', false],
      ['dark', true],
    ] as const) {
      const tokens = resolveTheme(document.body, mode, prefersDark)
      const muted = mutedTooltipColor(tokens)
      expect(muted).not.toBe(tokens.tooltipColor)
      expect(contrast(muted, tokens.tooltipBackground)).toBeGreaterThanOrEqual(4.5)
    }
    // A dark tooltip on a light plot, without automatic contrast.
    const mixed: ThemeTokens = {
      ...theme,
      colorContrast: 'none',
      background: '#fff',
      foreground: '#333',
      tooltipBackground: '#222',
      tooltipColor: '#eee',
    }
    expect(contrast(mutedTooltipColor(mixed), '#222')).toBeGreaterThanOrEqual(4.5)
    // Softening this one would make it unreadable.
    expect(mutedTooltipColor({ ...mixed, tooltipColor: '#888' })).toBe('#888')
  })

  test('chooses readable text for a colored background', () => {
    expect(readableTextColor('#0077bb', theme)).toBe('#fff')
    expect(readableTextColor('#66c2ff', theme)).toBe('#000')
  })

  test('shares corrected styles across lines, markers and composite fills without mutating input', () => {
    const mark = {
      stroke: '#222',
      strokeWidth: 1,
      markers: {
        fill: '#111',
        stroke: '#333',
        strokeWidth: 1,
        size: 12,
        symbol: 'circle' as const,
        render: 'default' as const,
        skip: 1,
      },
      area: { fill: '#222', opacity: 0.2, to: 0 },
    }
    const original = structuredClone(mark)
    const styles = resolveLineStyles(mark, theme)
    expect(styles.line.stroke).toBe(resolveMarkColor('#222', theme))
    expect(styles.marker.fill).toBe(resolveMarkColor('#111', theme))
    expect(styles.marker.stroke).toBe(resolveMarkColor('#333', theme))
    expect(styles.area.fill).toBe(styles.line.stroke)
    expect(styles.area.opacity).toBe(0.2)
    expect(mark).toEqual(original)
    const unchanged = resolveLineStyles(mark, { ...theme, colorContrast: 'none' })
    expect(unchanged.line.stroke).toBe(mark.stroke)
    expect(unchanged.marker.fill).toBe(mark.markers.fill)
    expect(unchanged.marker.stroke).toBe(mark.markers.stroke)
    expect(unchanged.area.fill).toBe(mark.area.fill)
    const composite = resolveCompositeStyle(
      { fill: '#222', stroke: '#111', opacity: 0.25 },
      {},
      theme,
    )
    expect(composite.fill).toBe(styles.line.stroke)
    expect(composite.stroke).toBe(styles.marker.fill)
    expect(composite.opacity).toBe(0.25)
    expect(resolveCompositeStyle({}, {}, { ...theme, colorContrast: 'none' }).fill).toBe(
      'var(--fews-chart-accent, #66c2ff)',
    )
  })

  test('reports unsupported colors, translucent backgrounds and invalid thresholds', () => {
    expect(() => improveColorContrast('invalid', '#fff', 3)).toThrow('Cannot adjust contrast')
    expect(() => improveColorContrast('#000', 'invalid', 3)).toThrow('Cannot adjust contrast')
    expect(() => improveColorContrast('#000', 'transparent', 3)).toThrow('opaque theme background')
    for (const target of [0, 22, NaN, Infinity]) {
      expect(() => improveColorContrast('#000', '#fff', target)).toThrow('between 1 and 21')
    }
  })
})

describe('contrast on the tint of the future', () => {
  const background = 'rgb(54, 54, 54)'
  const tinted: ThemeTokens = {
    ...theme,
    background,
    futureTint: { color: '#66c2ff', opacity: 0.08 },
  }
  // #66c2ff at 8% over the background.
  const underTint = 'rgb(58, 66, 71)'

  test('keeps a line at 3:1 on both sides of now in a dark plot', () => {
    const plain = resolveMarkColor('navy', { ...tinted, futureTint: undefined })
    expect(contrast(plain, underTint)).toBeLessThan(3)
    const color = resolveMarkColor('navy', tinted)
    expect(contrast(color, underTint)).toBeGreaterThanOrEqual(3)
    expect(contrast(color, background)).toBeGreaterThanOrEqual(3)
  })

  test('gives up the tint before the tooltip when no color suits all three', () => {
    const tokens: ThemeTokens = {
      ...tinted,
      tooltipBackground: '#ffffff',
      futureTint: { color: '#66c2ff', opacity: 0.3 },
    }
    const color = resolveMarkColor('#8899aa', tokens)
    expect(contrast(color, '#ffffff')).toBeGreaterThanOrEqual(3)
    expect(contrast(color, background)).toBeGreaterThanOrEqual(3)
  })

  test('leaves a plot alone that the tint darkens', () => {
    for (const tokens of [
      { ...tinted, background: '#ffffff', tooltipBackground: '#fff' },
      { ...tinted, futureTint: { color: '#000', opacity: 0.2 } },
    ]) {
      const color = '#8899aa'
      expect(resolveMarkColor(color, tokens)).toBe(
        resolveMarkColor(color, { ...tokens, futureTint: undefined }),
      )
    }
  })
})
