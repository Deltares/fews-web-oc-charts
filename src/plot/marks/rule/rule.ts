import { validateKeys } from '../../../core/validation.js'
import { registerSemantics, type RuleSemanticOptions } from '../../semantics.js'
import {
  registerStaticLegend,
  staticLegendKeys,
  type StaticLegendOptions,
} from '../static-legend.js'

export interface RuleOptions extends StaticLegendOptions {
  /** Typed vocabulary (threshold or reference line) and opaque `meta`; never rendered. */
  semantics?: RuleSemanticOptions
  id?: string
  scale: string
  value: number
  stroke?: string
  strokeWidth?: number
  /**
   * Keeps the exact `stroke`, also with `colorContrast: 'auto'`, and gives a line that has less
   * than 3:1 contrast with the background a thin outline in a darker or lighter shade that has.
   * The outline is part of `strokeWidth`.
   * Default: false.
   */
  outline?: boolean
  /** Text drawn on the line, at the edge of the plot if it has room there. Not the name in the legend: see `label`. */
  text?: string
  /**
   * The edge at which the text is drawn: `start` is the left of a horizontal line and the top of
   * a vertical one. Default: `end`.
   */
  textAnchor?: 'start' | 'end'
  /**
   * Whether the text may go to the other edge when its own has no room. Without it the text only
   * moves within its own half of the line. Default: false.
   */
  textFlip?: boolean
  /** Of texts that would overlap, the one with the highest priority goes first. Default: `value`. */
  textPriority?: number
}

export interface RuleMark {
  readonly id: string | undefined
  readonly scale: string
  readonly value: number
  readonly stroke: string | undefined
  readonly strokeWidth: number
  readonly outline: boolean
  readonly text: string | undefined
  readonly textAnchor: 'start' | 'end'
  readonly textFlip: boolean
  readonly textPriority: number
}

const ruleMarks = new WeakSet<object>()

export function isRuleMark(value: object): value is RuleMark {
  return ruleMarks.has(value)
}

function validateText(options: RuleOptions) {
  if (options.text !== undefined && (typeof options.text !== 'string' || !options.text)) {
    throw new Error('rule.text must be a non-empty string.')
  }
  if (options.textAnchor !== undefined && !['start', 'end'].includes(options.textAnchor)) {
    throw new Error('rule.textAnchor must be start or end.')
  }
  if (options.textPriority !== undefined && !Number.isFinite(options.textPriority)) {
    throw new Error('rule.textPriority must be a finite number.')
  }
  for (const key of ['outline', 'textFlip'] as const) {
    if (options[key] !== undefined && typeof options[key] !== 'boolean') {
      throw new Error(`rule.${key} must be boolean.`)
    }
  }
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
      'outline',
      'text',
      'textAnchor',
      'textFlip',
      'textPriority',
      ...staticLegendKeys,
      'semantics',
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
  validateText(options)
  const mark = Object.freeze({
    id: options.id,
    scale: options.scale,
    value: options.value,
    stroke: options.stroke,
    strokeWidth,
    outline: options.outline ?? false,
    text: options.text,
    textAnchor: options.textAnchor ?? 'end',
    textFlip: options.textFlip ?? false,
    textPriority: options.textPriority ?? options.value,
  })
  ruleMarks.add(mark)
  registerStaticLegend(mark, options, 'rule')
  registerSemantics(mark, options.semantics, 'rule', 'rule')
  return mark
}
