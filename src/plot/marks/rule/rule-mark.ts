import { registerMark } from '../marks.js'
import type { ThemeTokens } from '../../../theme/theme.js'
import { innerWidth, isInDomain, ruleColors } from './rule-style.js'
import { isRuleMark, type RuleMark, rule as createRuleMark, type RuleOptions } from './rule.js'
import { svgElement } from '../../axes/render-axes.js'
import {
  createKeyCache,
  scaleKey,
  setMarkId,
  type MarkDefinition,
  type MarkRenderContext,
  type MarkRenderer,
} from '../mark-definition.js'
import { applyStaticVisibility, isStaticMarkVisible, staticLegend } from '../static-legend.js'

function createRuleRenderer(): MarkRenderer<RuleMark> {
  const line = svgElement('line', { 'vector-effect': 'non-scaling-stroke', 'data-mark': 'rule' })
  const outline = svgElement('line', {
    'vector-effect': 'non-scaling-stroke',
    'data-rule-outline': '',
  })
  const lines = [outline, line]
  const geometryKey = createKeyCache()
  const styleKey = createKeyCache()
  return {
    mount(layer, mark) {
      setMarkId(line, mark.id)
      if (mark.outline) layer.append(outline)
      else outline.remove()
      layer.append(line)
    },
    geometry(mark: RuleMark, context: MarkRenderContext) {
      if (!applyStaticVisibility(mark, ...lines)) return
      const scale = context.scales[mark.scale]
      if (!isInDomain(mark, scale)) {
        for (const node of lines) node.setAttribute('display', 'none')
        // Hidden without its geometry, which is thus not up to date when it returns.
        geometryKey.clear()
        return
      }
      const region = context.plot
      const key = [mark, ...scaleKey(scale), region.x, region.y, region.width, region.height]
      if (!geometryKey.changed(key)) return
      styleKey.clear()
      const position = scale.project(mark.value)
      const [x1, x2, y1, y2] =
        context.direction(mark.scale) === 'x'
          ? [position, position, region.y, region.y + region.height]
          : [region.x, region.x + region.width, position, position]
      for (const node of lines) {
        for (const [name, value] of Object.entries({ x1, x2, y1, y2 })) {
          node.setAttribute(name, String(value))
        }
      }
    },
    style(mark: RuleMark, tokens: ThemeTokens) {
      if (!styleKey.changed([mark, tokens])) return
      const colors = ruleColors(mark, tokens)
      line.setAttribute('stroke', colors.stroke)
      const width = colors.outline ? innerWidth(mark.strokeWidth) : mark.strokeWidth
      line.setAttribute('stroke-width', String(width))
      outline.setAttribute('stroke', colors.outline ?? 'none')
      outline.setAttribute('stroke-width', String(mark.strokeWidth))
    },
    destroy() {
      for (const node of lines) node.remove()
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
      ...ruleColors(mark, tokens),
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
