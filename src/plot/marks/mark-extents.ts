import type { ScaleHandle, ScaleValue } from '../../scales/scale.js'
import { markRefusal, markStateStep } from '../units.js'
import { markDefinition, type PlotMark } from './marks.js'

export function markExtents(
  marks: readonly PlotMark[],
  scales: Readonly<Record<string, ScaleHandle>>,
  name: string,
  mode: 'data' | 'visible',
): readonly ScaleValue[] | undefined {
  const categories = new Set<string>()
  let low = Infinity
  let high = -Infinity
  const add = (value: ScaleValue) => {
    if (typeof value === 'string') categories.add(value)
    else {
      low = Math.min(low, value)
      high = Math.max(high, value)
    }
  }
  for (const mark of marks) {
    // A refused mark (#292) is not drawn, so it does not stretch the domain either. A mark with
    // conversion steps contributes its values in the scale's state.
    if (markRefusal(mark, scales)) continue
    const step = markStateStep(mark, name)
    const context = {
      scale: name,
      scales,
      mode,
      add: step
        ? (value: ScaleValue) =>
            add(typeof value === 'number' ? value * step.scale + step.offset : value)
        : add,
      stepOn: (scale: string) => markStateStep(mark, scale),
    }
    markDefinition(mark).extents(mark, context)
  }
  if (scales[name].kind === 'band') {
    return categories.size ? Object.freeze([...categories]) : undefined
  }
  return low <= high ? Object.freeze([low, high]) : undefined
}
