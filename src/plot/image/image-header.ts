import type { Measure } from './wrap-text.js'
import { wrapText } from './wrap-text.js'
import type { FontTokens, ThemeTokens } from '../../theme/theme.js'
import { applyFont, canvasFont } from '../../theme/theme.js'
import type { TextMeasurer } from '../../layout/layout.js'
import { svgElement } from '../rendering/svg.js'
import type { SymbolSpec } from '../plugins/legend/legend.js'
import { legendSymbolNode, legendSymbolPrimitives } from '../plugins/legend/legend-swatch.js'

/** An entry of the legend in an image. A `LegendEntry` of the plot can be used as it is. */
export interface PlotImageLegendItem {
  readonly label: string
  /** The sample before the label, such as a line in the color of the series. */
  readonly symbol?: SymbolSpec
}

export interface HeaderContent {
  readonly title: string
  readonly lines: readonly string[]
  readonly legend: readonly PlotImageLegendItem[]
  readonly unit: string
}

export interface HeaderBox {
  readonly x: number
  readonly y: number
  readonly width: number
}

const LINE_HEIGHT = 1.35
const SWATCH = { width: 20, height: 16 }
const SWATCH_GAP = 6
const ENTRY_GAP = 16
const ROW_GAP = 2
const SECTION_GAP = 6

/** Draws title, lines, legend and unit below each other, and returns the y position after them. */
export function renderHeader(
  target: SVGElement,
  content: HeaderContent,
  box: HeaderBox,
  theme: ThemeTokens,
  measurer: TextMeasurer,
): number {
  let y = box.y
  const measureIn =
    (font: FontTokens): Measure =>
    (text) =>
      measurer.measure(text, canvasFont(font), font.variantNumeric)

  /** Adds lines of text with their top at `top`, and returns their height. */
  function appendLines(lines: readonly string[], x: number, top: number, font: FontTokens) {
    const height = font.size * LINE_HEIGHT
    lines.forEach((line, index) => {
      const node = svgElement('text', { x, y: top + height * (index + 0.75), fill: 'currentColor' })
      applyFont(node, font)
      node.textContent = line
      target.append(node)
    })
    return height * lines.length
  }

  function paragraph(text: string, font: FontTokens) {
    if (!text.trim()) return
    y += appendLines(wrapText(text, box.width, measureIn(font)), box.x, y, font)
  }

  function renderLegend() {
    const font = theme.fonts.legend
    const measure = measureIn(font)
    const lineHeight = font.size * LINE_HEIGHT
    let x = 0
    let rowHeight = 0
    for (const { label, symbol } of content.legend) {
      const offset = symbol ? SWATCH.width + SWATCH_GAP : 0
      const lines = wrapText(label, Math.max(1, box.width - offset), measure)
      const width = offset + Math.max(...lines.map(measure))
      if (x > 0 && x + width > box.width) {
        y += rowHeight
        x = 0
        rowHeight = 0
      }
      const left = box.x + x
      if (symbol) {
        const top = y + (Math.max(lineHeight, SWATCH.height) - SWATCH.height) / 2
        const swatch = svgElement('g', { transform: `translate(${left} ${top})` })
        swatch.append(...legendSymbolPrimitives(symbol, SWATCH).map(legendSymbolNode))
        target.append(swatch)
      }
      const top = y + Math.max(0, SWATCH.height - lineHeight) / 2
      const height = appendLines(lines, left + offset, top, font)
      rowHeight = Math.max(rowHeight, height + ROW_GAP, SWATCH.height + ROW_GAP)
      x += width + ENTRY_GAP
    }
    y += rowHeight
  }

  const { title, axisLabel } = theme.fonts
  paragraph(content.title, {
    ...title,
    size: title.size * 1.25,
    weight: title.weight === 'normal' ? '600' : title.weight,
  })
  for (const line of content.lines) paragraph(line, theme.fonts.legend)
  if (content.legend.length) {
    if (y > box.y) y += SECTION_GAP
    renderLegend()
  }
  if (content.unit.trim()) {
    if (y > box.y) y += SECTION_GAP
    paragraph(content.unit, axisLabel)
  }
  return y > box.y ? y + SECTION_GAP : y
}
