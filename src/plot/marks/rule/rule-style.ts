import { contrastingColor, resolveMarkColor } from '../../../theme/color-contrast.js'
import type { ScaleBinding } from '../../../scales/scale.js'
import type { ThemeTokens } from '../../../theme/theme.js'
import { accent } from '../mark-definition.js'
import type { RuleMark } from './rule.js'

/**
 * The width of the line inside its outline. Both together are as wide as a line without one, so
 * that a level does not look heavier for having a light color.
 */
export const innerWidth = (strokeWidth: number) => strokeWidth / 3

/** The color of a rule, and that of its outline when the line needs one. */
export function ruleColors(mark: RuleMark, tokens: ThemeTokens) {
  const color = mark.stroke ?? accent(tokens)
  if (!mark.outline) return { stroke: resolveMarkColor(color, tokens), outline: undefined }
  const outline = contrastingColor(color, tokens)
  return { stroke: color, outline: outline === color ? undefined : outline }
}

/** Whether the axis shows the value of the rule; a clamped line at its edge would be wrong. */
export function isInDomain(mark: RuleMark, { scale }: ScaleBinding) {
  const [start, end] = scale.domain.get().map(Number)
  return mark.value >= Math.min(start, end) && mark.value <= Math.max(start, end)
}
