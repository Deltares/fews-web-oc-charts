import type { ReadonlySignal } from '../../../core/reactive.js'
import type { PlotLayout, Region, Size } from '../../../layout/layout.js'
import type { ScaleBinding } from '../../../scales/scale.js'
import { applyFont, type ThemeTokens } from '../../../theme/theme.js'
import type { AxisSide } from '../../axes/axis.js'
import { plotLabelBoxes, plotTextBoxes, type LabelBox } from '../../plugins/label-boxes.js'
import { svgElement } from '../../rendering/svg.js'
import { createKeyCache, setMarkId, type Orientation } from '../mark-definition.js'
import { isStaticMarkVisible } from '../static-legend.js'
import { placeText, type TextPlace } from './rule-places.js'
import { isInDomain, ruleColors } from './rule-style.js'
import { isRuleMark, type RuleMark } from './rule.js'

const PADDING = 5
const DOT_RADIUS = 3.5

export interface RuleLabelsContext {
  readonly element: SVGSVGElement
  /** What the labels are drawn directly below; it follows the axes and the marks, in any order. */
  readonly above: Element
  readonly marks: () => readonly object[]
  readonly size: ReadonlySignal<Readonly<Size>>
  readonly regions: ReadonlySignal<PlotLayout>
  readonly theme: ReadonlySignal<ThemeTokens>
  readonly suspended: ReadonlySignal<boolean>
  readonly scales: () => Readonly<Record<string, ScaleBinding>>
  direction(this: void, scale: string): Orientation
  /** Whether an axis has its tick labels on this side of the plot. */
  hasAxis(this: void, side: AxisSide): boolean
}

interface DrawnLabel {
  /** Draws the text and colors when they changed, and returns the size. */
  draw(mark: RuleMark, tokens: ThemeTokens): Size
  /** Where the label is; undefined when it is hidden. */
  readonly current: TextPlace | undefined
  /** Shows the label at a place; undefined hides it. */
  place(place: TextPlace | undefined): void
  remove(): void
}

function createLabel(layer: SVGGElement): DrawnLabel {
  const group = svgElement('g', { 'data-rule-label': '' })
  const background = svgElement('rect', { rx: 3, 'fill-opacity': 0.92 })
  const dot = svgElement('circle', { cx: PADDING + DOT_RADIUS, 'stroke-width': 1 })
  const text = svgElement('text', {
    x: 2 * PADDING + 2 * DOT_RADIUS,
    'dominant-baseline': 'central',
  })
  group.append(background, dot, text)
  layer.append(group)
  const key = createKeyCache()
  let size: Size = { width: 0, height: 0 }
  let current: TextPlace | undefined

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
      dot.setAttribute('r', String(outline ? DOT_RADIUS - 0.5 : DOT_RADIUS))
      const length = text.getComputedTextLength()
      const height = tokens.fonts.tooltip.size + 6
      size = { width: length && length + 3 * PADDING + 2 * DOT_RADIUS, height }
      background.setAttribute('width', String(size.width))
      background.setAttribute('height', String(height))
      dot.setAttribute('cy', String(height / 2))
      text.setAttribute('y', String(height / 2))
      return size
    },
    get current() {
      return current
    },
    place(place) {
      current = place
      if (place) group.setAttribute('transform', `translate(${place.box.x} ${place.box.y})`)
      else group.setAttribute('display', 'none')
    },
    remove: () => group.remove(),
  }
}

/**
 * Draws the `text` of the rules, on their line. They are the last labels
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

  let lastPlot: Readonly<Region> | undefined

  function visibleRules() {
    const scales = context.scales()
    return context
      .marks()
      .filter(isRuleMark)
      .filter((mark) => isStaticMarkVisible(mark) && isInDomain(mark, scales[mark.scale]))
      .map((mark) => ({
        mark,
        horizontal: context.direction(mark.scale) !== 'x',
        position: scales[mark.scale].project(mark.value),
        width: mark.strokeWidth,
      }))
  }

  /** The texts outside the plot, measured only when a text has to stick out of it. */
  function outsideTexts() {
    let texts: readonly LabelBox[] | undefined
    return (horizontal: boolean, side: 'before' | 'after') => {
      const sides = horizontal ? (['top', 'bottom'] as const) : (['left', 'right'] as const)
      const place = sides[side === 'before' ? 0 : 1]
      // Tick labels move with the plot, so a text between them would come and go.
      if (context.hasAxis(place)) return undefined
      texts ??= plotTextBoxes(context.element, context.size.get())
      return texts
    }
  }

  const isInside = ({ x, y, width, height }: LabelBox) => {
    const size = context.size.get()
    return x >= 0 && y >= 0 && x + width <= size.width && y + height <= size.height
  }

  /** The places of the labels from before; in another plot size they say nothing. */
  function keepsPlaces(plot: Readonly<Region>) {
    const same =
      !!lastPlot &&
      (['x', 'y', 'width', 'height'] as const).every((key) => lastPlot![key] === plot[key])
    lastPlot = plot
    return same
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
      // Most plots have no texts, and then nothing else is looked at.
      const texts = context.marks().some((mark) => isRuleMark(mark) && mark.text)
      const lines = texts ? visibleRules() : []
      const rules = lines
        .filter(({ mark }) => mark.text)
        .sort((a, b) => b.mark.textPriority - a.mark.textPriority)
      const keys = new Set(rules.map(({ mark }) => mark.id ?? mark))
      for (const [key, label] of labels) {
        if (keys.has(key)) continue
        label.remove()
        labels.delete(key)
      }
      if (!rules.length) {
        layer.remove()
        return
      }
      if (!layer.isConnected) context.above.before(layer)
      const { plot } = context.regions.get()
      const tokens = context.theme.get()
      const obstacles = occupiedBoxes()
      const keeps = keepsPlaces(plot)
      const outside = outsideTexts()
      for (const rule of rules) {
        const { mark, horizontal, position } = rule
        const key = mark.id ?? mark
        const label = labels.get(key) ?? createLabel(layer)
        labels.set(key, label)
        const place = placeText({
          size: label.draw(mark, tokens),
          horizontal,
          position,
          anchor: mark.textAnchor,
          flip: mark.textFlip,
          plot,
          obstacles,
          lines: lines.filter((line) => line !== rule && line.horizontal === horizontal),
          outside: (side) => outside(horizontal, side),
          previous: keeps ? label.current : undefined,
        })
        const drawn = place && isInside(place.box) ? place : undefined
        label.place(drawn)
        if (drawn) obstacles.push(drawn.box)
      }
    },
  }
}
