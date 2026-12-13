import { registerMark } from '../marks.js'
import { applyFont, type ThemeTokens } from '../../../theme/theme.js'
import { fillTemplate } from '../../../scales/units.js'
import { ruleTemplateFields } from '../../units.js'
import { resolveMarkColor } from '../../../theme/color-contrast.js'
import { isRuleMark, type RuleMark, rule as createRuleMark, type RuleOptions } from './rule.js'
import { svgElement } from '../../axes/render-axes.js'
import {
  accent,
  createKeyCache,
  scaleKey,
  setMarkId,
  type MarkDefinition,
  type MarkRenderContext,
  type MarkRenderer,
} from '../mark-definition.js'
import { applyStaticVisibility, isStaticMarkVisible, staticLegend } from '../static-legend.js'

/** The rule's drawn text with its template filled (#292), or `undefined` without `text`. */
export function ruleText(mark: RuleMark, context: Pick<MarkRenderContext, 'scales'>) {
  if (!mark.text) return undefined
  const fields = ruleTemplateFields(mark, context.scales[mark.scale]?.scale, mark.label ?? '')
  return fillTemplate(mark.text, fields)
}

function placeText(
  label: SVGTextElement,
  mark: RuleMark,
  position: number,
  vertical: boolean,
  region: MarkRenderContext['plot'],
) {
  const start = mark.textAnchor === 'start'
  label.setAttribute('text-anchor', mark.textAnchor)
  if (vertical) {
    // Along a vertical line, read bottom to top: `end` sits at the top of the plot.
    const x = position - 4
    const y = start ? region.y + region.height - 4 : region.y + 4
    label.setAttribute('x', String(x))
    label.setAttribute('y', String(y))
    label.setAttribute('transform', `rotate(-90 ${x} ${y})`)
  } else {
    label.setAttribute('x', String(start ? region.x + 4 : region.x + region.width - 4))
    label.setAttribute('y', String(position - 4))
    label.removeAttribute('transform')
  }
}

function createRuleRenderer(): MarkRenderer<RuleMark> {
  const line = svgElement('line', { 'vector-effect': 'non-scaling-stroke', 'data-mark': 'rule' })
  const label = svgElement('text', { 'data-mark': 'rule-text', 'pointer-events': 'none' })
  const geometryKey = createKeyCache()
  const styleKey = createKeyCache()
  return {
    mount(layer, mark) {
      setMarkId(line, mark.id)
      layer.append(line)
      // Only rules with drawn text add a node, so other rules render exactly as before.
      if (mark.text) {
        setMarkId(label, mark.id)
        layer.append(label)
      } else label.remove()
    },
    geometry(mark: RuleMark, context: MarkRenderContext) {
      if (!applyStaticVisibility(mark, line, label)) return
      const scale = context.scales[mark.scale]
      const region = context.plot
      const key = [mark, ...scaleKey(scale), region.x, region.y, region.width, region.height]
      if (!geometryKey.changed(key)) return
      styleKey.clear()
      const position = scale.project(mark.value)
      const vertical = context.direction(mark.scale) === 'x'
      if (vertical) {
        line.setAttribute('x1', String(position))
        line.setAttribute('x2', String(position))
        line.setAttribute('y1', String(region.y))
        line.setAttribute('y2', String(region.y + region.height))
      } else {
        line.setAttribute('x1', String(region.x))
        line.setAttribute('x2', String(region.x + region.width))
        line.setAttribute('y1', String(position))
        line.setAttribute('y2', String(position))
      }
      const text = ruleText(mark, context)
      if (text === undefined) return
      label.textContent = text
      placeText(label, mark, position, vertical, region)
    },
    style(mark: RuleMark, tokens: ThemeTokens) {
      if (!styleKey.changed([mark, mark.stroke, mark.strokeWidth, tokens])) return
      const color = resolveMarkColor(mark.stroke ?? accent(tokens), tokens)
      line.setAttribute('stroke', color)
      line.setAttribute('stroke-width', String(mark.strokeWidth))
      if (mark.text) {
        applyFont(label, tokens.fonts.tick)
        label.setAttribute('fill', color)
      }
    },
    destroy() {
      line.remove()
      label.remove()
    },
  }
}

export const ruleDefinition: MarkDefinition<RuleMark> = {
  name: 'rule',
  is: isRuleMark,
  validate(mark, { scales, coordinateSystem, direction }) {
    if (coordinateSystem !== 'cartesian') throw new Error('rule() supports cartesian plots only.')
    const scale = scales[mark.scale]
    if (!scale) throw new Error(`rule "${mark.id ?? ''}" references a missing scale.`)
    if (scale.kind !== 'linear' && scale.kind !== 'time') {
      throw new Error(`rule "${mark.id ?? ''}" requires a continuous linear or time scale.`)
    }
    direction(mark.scale)
  },
  legend: (mark, tokens) =>
    staticLegend(mark, {
      type: 'rule',
      stroke: resolveMarkColor(mark.stroke ?? accent(tokens), tokens),
      strokeWidth: mark.strokeWidth,
    }),
  // Rules annotate a scale but never contribute to its autoscaled domain.
  extents() {},
  createRenderer: createRuleRenderer,
  track: (mark) => isStaticMarkVisible(mark),
}

export function rule(options: RuleOptions): RuleMark {
  return registerMark(createRuleMark(options), ruleDefinition)
}
