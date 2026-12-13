import { autoscaleWindow, type ScaleHandle } from '../../scales/scale.js'
import { isLineMark } from '../marks/line/line.js'
import type { PlotMark } from '../marks/marks.js'
import { isStaticMarkVisible } from '../marks/static-legend.js'
import { markRefusal, markStateStep } from '../units.js'
import { skewTTemperature } from './skew-t-geometry.js'

export function skewTMarkExtents(
  marks: readonly PlotMark[],
  scales: Readonly<Record<string, ScaleHandle>>,
  name: string,
  mode: 'data' | 'visible',
  skew: number,
): readonly number[] | undefined {
  const temperature = Object.values(scales).find((scale) => scale.kind === 'linear')!
  const pressure = Object.values(scales).find((scale) => scale.kind === 'log')!
  const isTemperature = scales[name] === temperature
  // Raw pressure extents must not depend on temperature or their own resolved domain.
  const pressureWindow =
    isTemperature || mode === 'visible' ? autoscaleWindow(pressure).map(Number) : undefined
  const bottomPressure = pressureWindow?.[pressure.options.get().resolved.reverse ? 1 : 0]
  const temperatureWindow =
    !isTemperature && mode === 'visible' ? autoscaleWindow(temperature).map(Number) : undefined
  let low = Infinity
  let high = -Infinity
  for (const mark of marks) {
    if (!isLineMark(mark)) throw new Error('Skew-T extents require line() marks.')
    if ((!mark.line && !mark.markers) || !isStaticMarkVisible(mark)) continue
    // As in `markExtents` (#292): a refused mark is not drawn, so it doesn't stretch the domain,
    // and a mark with conversion steps contributes its values in the scales' state.
    if (markRefusal(mark, scales)) continue
    const tStep = markStateStep(mark, mark.x)
    const pStep = markStateStep(mark, mark.y)
    for (let index = 0; index < mark.xValues.length; index += 1) {
      const storedT = mark.xValues[index]
      const storedP = mark.yValues[index]
      if (
        typeof storedT !== 'number' ||
        typeof storedP !== 'number' ||
        !Number.isFinite(storedT) ||
        !Number.isFinite(storedP)
      ) {
        continue
      }
      const t = tStep ? storedT * tStep.scale + tStep.offset : storedT
      const p = pStep ? storedP * pStep.scale + pStep.offset : storedP
      const projected =
        bottomPressure === undefined ? t : skewTTemperature(t, p, bottomPressure, skew)
      if (
        mode === 'visible' &&
        (isTemperature
          ? p < pressureWindow![0] || p > pressureWindow![1]
          : projected < temperatureWindow![0] || projected > temperatureWindow![1])
      ) {
        continue
      }
      const value = isTemperature ? projected : p
      low = Math.min(low, value)
      high = Math.max(high, value)
    }
  }
  return low <= high ? Object.freeze([low, high]) : undefined
}
