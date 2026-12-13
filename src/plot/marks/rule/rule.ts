import { validateKeys } from '../../../core/validation.js'
import { registerSemantics, type RuleSemanticOptions } from '../../semantics.js'
import { registerMarkUnit, type MarkUnitInput } from '../../units.js'
import {
  registerStaticLegend,
  staticLegendKeys,
  type StaticLegendOptions,
} from '../static-legend.js'

export interface RuleOptions extends StaticLegendOptions, MarkUnitInput {
  /** Typed vocabulary (threshold or reference line) and opaque `meta`; never rendered. */
  semantics?: RuleSemanticOptions
  id?: string
  scale: string
  /** In the rule's source unit and source datum, like a series (`unit`). */
  value: number
  stroke?: string
  strokeWidth?: number
  /**
   * Drawn text next to the line, a template filled at display time so it follows unit changes
   * (#292, #293), e.g. `'LAT = {value} {unit}'`. Placeholders: `{label}` (the legend `label`),
   * `{value}` (in the scale's display unit, with its `digits`), `{unit}`, `{datum}`. Without
   * `text`, no text is drawn. The legend `label` may use the same placeholders.
   */
  text?: string
  /** End of the plot the text is anchored to. Default `'end'`. */
  textAnchor?: 'start' | 'end'
}

export interface RuleMark {
  readonly id: string | undefined
  readonly scale: string
  readonly value: number
  readonly stroke: string | undefined
  readonly strokeWidth: number
  /** The legend label, also the `{label}` of `text`. */
  readonly label: string | undefined
  readonly text: string | undefined
  readonly textAnchor: 'start' | 'end'
}

const ruleMarks = new WeakSet<object>()

export function isRuleMark(value: object): value is RuleMark {
  return ruleMarks.has(value)
}

export function rule(options: RuleOptions): RuleMark {
  if (!options || typeof options !== 'object') throw new Error('rule options must be an object.')
  validateKeys(
    options,
    [
      'id',
      'scale',
      'value',
      'stroke',
      'strokeWidth',
      'text',
      'textAnchor',
      ...staticLegendKeys,
      'semantics',
      'unit',
    ],
    'rule',
  )
  if (options.id !== undefined && (typeof options.id !== 'string' || options.id.length === 0)) {
    throw new Error('rule.id must be a non-empty string.')
  }
  if (typeof options.scale !== 'string' || options.scale.length === 0) {
    throw new Error('rule.scale must name a plot scale.')
  }
  if (!Number.isFinite(options.value)) throw new Error('rule.value must be a finite number.')
  if (options.stroke !== undefined && (typeof options.stroke !== 'string' || !options.stroke)) {
    throw new Error('rule.stroke must be a non-empty string.')
  }
  const strokeWidth = options.strokeWidth ?? 1.5
  if (!Number.isFinite(strokeWidth) || strokeWidth <= 0) {
    throw new Error('rule.strokeWidth must be a positive finite number.')
  }
  if (options.text !== undefined && typeof options.text !== 'string') {
    throw new TypeError('rule.text must be a string.')
  }
  const textAnchor = options.textAnchor ?? 'end'
  if (textAnchor !== 'start' && textAnchor !== 'end') {
    throw new Error('rule.textAnchor must be start or end.')
  }
  const mark = Object.freeze({
    id: options.id,
    scale: options.scale,
    value: options.value,
    stroke: options.stroke,
    strokeWidth,
    label: options.label,
    text: options.text || undefined,
    textAnchor,
  })
  ruleMarks.add(mark)
  registerStaticLegend(mark, options, 'rule')
  registerSemantics(mark, options.semantics, 'rule', 'rule')
  registerMarkUnit(mark, options.unit, 'rule')
  return mark
}
