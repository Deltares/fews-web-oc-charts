import type { ReadonlySignal } from '../../../core/reactive.js'
import type { PlotLayout, Region } from '../../../layout/layout.js'
import type { ScaleBinding } from '../../../scales/scale.js'
import { applyFont, type ThemeTokens } from '../../../theme/theme.js'
import { overlaps, plotLabelBoxes, type LabelBox } from '../../plugins/label-boxes.js'
import { svgElement } from '../../rendering/svg.js'
import { createKeyCache, setMarkId, type Orientation } from '../mark-definition.js'
import { isStaticMarkVisible } from '../static-legend.js'
import { isInDomain, OUTLINE_WIDTH, ruleColors } from './rule-style.js'
import { isRuleMark, type RuleMark } from './rule.js'

/** Distance to the edge of the plot. */
const EDGE_GAP = 4
const LABEL_GAP = 1
const PADDING = 5
const DOT_RADIUS = 3.5

export interface RuleLabelsContext {
  readonly element: SVGSVGElement
  /** The layer that the labels are drawn directly above. */
  readonly below: Element
  readonly marks: () => readonly object[]
  readonly regions: ReadonlySignal<PlotLayout>
  readonly theme: ReadonlySignal<ThemeTokens>
  readonly suspended: ReadonlySignal<boolean>
  readonly scales: () => Readonly<Record<string, ScaleBinding>>
  direction(this: void, scale: string): Orientation
}

interface Size {
  readonly width: number
  readonly height: number
}

interface DrawnLabel {
  /** Draws the text and colors when they changed, and returns the size. */
  draw(mark: RuleMark, tokens: ThemeTokens): Size
  /** Shows the label at a place; undefined hides it. */
  place(box: LabelBox | undefined): void
  remove(): void
}

function createLabel(layer: SVGGElement): DrawnLabel {
  const group = svgElement('g', { 'data-rule-label': '' })
  const background = svgElement('rect', { rx: 3, 'fill-opacity': 0.92 })
  const dot = svgElement('circle', { cx: PADDING + DOT_RADIUS, r: DOT_RADIUS })
  const text = svgElement('text', {
    x: 2 * PADDING + 2 * DOT_RADIUS,
    'dominant-baseline': 'central',
  })
  group.append(background, dot, text)
  layer.append(group)
  const key = createKeyCache()
  let size: Size = { width: 0, height: 0 }

  return {
    draw(mark, tokens) {
      group.removeAttribute('display')
      setMarkId(group, mark.id)
      const { stroke, outline } = ruleColors(mark, tokens)
      // A plot that was not displayed had no text width yet.
      if (!key.changed([mark.text, stroke, outline, tokens]) && size.width > 0) return size
      text.textContent = mark.text!
      applyFont(text, tokens.fonts.tooltip)
      text.setAttribute('fill', tokens.tooltipColor)
      background.setAttribute('fill', tokens.tooltipBackground)
      dot.setAttribute('fill', stroke)
      dot.setAttribute('stroke', outline ?? 'none')
      dot.setAttribute('stroke-width', String(OUTLINE_WIDTH))
      const length = text.getComputedTextLength()
      const height = tokens.fonts.tooltip.size + 6
      size = { width: length && length + 3 * PADDING + 2 * DOT_RADIUS, height }
      background.setAttribute('width', String(size.width))
      background.setAttribute('height', String(height))
      dot.setAttribute('cy', String(height / 2))
      text.setAttribute('y', String(height / 2))
      return size
    },
    place(box) {
      if (box) group.setAttribute('transform', `translate(${box.x} ${box.y})`)
      else group.setAttribute('display', 'none')
    },
    remove: () => group.remove(),
  }
}

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value))

/** The places of a label on its line, the one that was asked for first. */
function places(
  mark: RuleMark,
  position: number,
  horizontal: boolean,
  { width, height }: Size,
  plot: Readonly<Region>,
): readonly LabelBox[] {
  const right = plot.x + plot.width
  const bottom = plot.y + plot.height
  if (width > plot.width - 2 * EDGE_GAP || height > plot.height - 2 * EDGE_GAP) return []
  const at = (anchor: 'start' | 'end'): LabelBox =>
    horizontal
      ? {
          x: anchor === 'start' ? plot.x + EDGE_GAP : right - EDGE_GAP - width,
          y: clamp(position - height / 2, plot.y, bottom - height),
          width,
          height,
        }
      : {
          x: clamp(position - width / 2, plot.x, right - width),
          y: anchor === 'start' ? plot.y + EDGE_GAP : bottom - EDGE_GAP - height,
          width,
          height,
        }
  const other = mark.textAnchor === 'start' ? 'end' : 'start'
  return mark.textFlip ? [at(mark.textAnchor), at(other)] : [at(mark.textAnchor)]
}

/**
 * Draws the `text` of the rules, on their line at the edge of the plot. They are the last labels
 * to get a place, and nothing depends on them, so they cannot cause another layout.
 */
export function createRuleLabels(context: RuleLabelsContext) {
  const layer = svgElement('g', {
    'data-layer': 'rule-labels',
    'aria-hidden': 'true',
    'pointer-events': 'none',
  })
  const labels = new Map<string | RuleMark, DrawnLabel>()
  const boxes = plotLabelBoxes(context.element)

  function visibleRules() {
    const scales = context.scales()
    return context
      .marks()
      .filter(isRuleMark)
      .filter((mark) => mark.text && isStaticMarkVisible(mark))
      .filter((mark) => isInDomain(mark, scales[mark.scale]))
      .sort((a, b) => b.textPriority - a.textPriority)
  }

  function occupiedBoxes(): LabelBox[] {
    return [
      boxes.now.get()?.box,
      boxes.selectedTime.get(),
      ...boxes.markers.get(),
      ...boxes.values.get(),
    ].filter((box) => box !== undefined)
  }

  return {
    render() {
      if (context.suspended.get()) return
      const rules = visibleRules()
      const keys = new Set(rules.map((mark) => mark.id ?? mark))
      for (const [key, label] of labels) {
        if (keys.has(key)) continue
        label.remove()
        labels.delete(key)
      }
      if (!rules.length) {
        layer.remove()
        return
      }
      if (!layer.isConnected) context.below.after(layer)
      const { plot } = context.regions.get()
      const tokens = context.theme.get()
      const occupied = occupiedBoxes()
      for (const mark of rules) {
        const key = mark.id ?? mark
        const label = labels.get(key) ?? createLabel(layer)
        labels.set(key, label)
        const size = label.draw(mark, tokens)
        const position = context.scales()[mark.scale].project(mark.value)
        const horizontal = context.direction(mark.scale) !== 'x'
        const box = places(mark, position, horizontal, size, plot).find(
          (place) => !occupied.some((other) => overlaps(place, other, LABEL_GAP)),
        )
        label.place(box)
        if (box) occupied.push(box)
      }
    },
  }
}
