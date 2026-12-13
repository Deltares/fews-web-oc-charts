import type { MarkSemanticsInput } from '../../semantics.js'
import type { MarkUnitInput } from '../../units.js'
import { validatePlotUpdates } from '../../../core/plot-checks.js'
import { registerMark } from '../marks.js'
import type { TableStore } from '../../../data-store/table.js'
import type { OptionPatch } from '../../../core/options.js'
import { barDefinition, createBarRenderer } from '../bar/bar-mark.js'
import {
  histogramBar,
  isHistogramMark,
  validateHistogramUpdates,
  type HistogramMark,
  histogram as createHistogramMark,
  type HistogramOptions,
} from './histogram.js'
import type { MarkDefinition, MarkLegend } from '../mark-definition.js'
import { compositeHits } from '../../interaction/composite-hit-testing.js'
import { barHighlight } from '../highlight-shapes.js'
import { resolveMarkColor } from '../../../theme/color-contrast.js'

export const histogramDefinition: MarkDefinition<HistogramMark> = {
  name: 'histogram',
  is: isHistogramMark,
  hits: (mark, { scales, point, axis, plot }) =>
    compositeHits(histogramBar(mark), scales, point, axis, plot),
  highlight: (mark, hit, { scales, color }) => barHighlight(histogramBar(mark), hit, scales, color),
  legend(mark, tokens): MarkLegend {
    const options = () => mark.options.get().resolved
    return {
      label: options().label,
      group: options().legendGroup,
      symbol: {
        type: 'steps',
        fill: resolveMarkColor(options().fill ?? tokens.accent, tokens),
        opacity: options().opacity,
      },
      visible: () => options().visible,
      setVisible: (visible) => mark.update({ visible }),
    }
  },
  validate(mark, context) {
    if (context.coordinateSystem !== 'cartesian')
      throw new Error('histogram() supports cartesian plots only.')
    const sample = context.scales[mark.options.get().resolved.scales.x]
    if (!sample || (sample.kind !== 'linear' && sample.kind !== 'time'))
      throw new Error('histogram requires a linear or time sample scale.')
    barDefinition.validate(histogramBar(mark), context)
  },
  extents(mark, context) {
    barDefinition.extents(histogramBar(mark), context)
  },
  createRenderer() {
    const renderer = createBarRenderer('histogram')
    return {
      mount: (layer, mark) => renderer.mount(layer, histogramBar(mark)),
      geometry: (mark, context) => renderer.geometry(histogramBar(mark), context),
      style: (mark, tokens) => renderer.style(histogramBar(mark), tokens),
      destroy: () => renderer.destroy(),
    }
  },
  track(mark) {
    mark.options.get()
    const _version = mark.data.version
  },
  validateUpdates: (mark, context) =>
    validatePlotUpdates(
      validateHistogramUpdates,
      mark,
      (candidate) => barDefinition.validate(candidate, context()),
      () => histogramDefinition.validate(mark, context()),
    ),
}

export function histogram(
  data: TableStore,
  initial: OptionPatch<HistogramOptions> & MarkSemanticsInput & MarkUnitInput,
): HistogramMark {
  return registerMark(createHistogramMark(data, initial), histogramDefinition)
}
