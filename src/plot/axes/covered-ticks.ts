import type { Size } from '../../layout/layout.js'
import { elementBox, overlaps, type LabelBox } from '../plugins/label-boxes.js'

/** Space kept between a time label and the axis labels beside it. */
const LABEL_GAP = 2

interface TickText {
  /** The label and, for a time axis, the date below it. */
  readonly nodes: readonly SVGTextElement[]
  readonly boxes: readonly LabelBox[]
}

/**
 * Hides the tick labels of horizontal time axes that lie under a time label, such as that of the
 * selected time. A label that is partly covered would be cut off and could be misread.
 */
export function createCoveredTicks(plot: SVGSVGElement, axesLayer: SVGGElement) {
  let ticks: readonly TickText[] | undefined
  let hidden: readonly TickText[] = []

  function measure(timeScales: ReadonlySet<string>, size: Readonly<Size>): TickText[] {
    const box = elementBox(plot, size)
    const found: SVGTextElement[][] = []
    for (const axis of axesLayer.children as Iterable<SVGGElement>) {
      const { position, scale } = axis.dataset
      if (position !== 'bottom' && position !== 'top') continue
      if (scale === undefined || !timeScales.has(scale)) continue
      const texts = axis.querySelectorAll<SVGTextElement>(
        ':scope > text:not([data-axis-caption]), [data-axis-ticks] text',
      )
      for (const text of texts) {
        if (text.dataset.tickContext === undefined) found.push([text])
        else found.at(-1)?.push(text)
      }
    }
    return found.map((nodes) => ({ nodes, boxes: nodes.map(box) }))
  }

  return {
    /** Forgets the measured labels, after the axes are drawn anew. */
    reset() {
      ticks = undefined
      hidden = []
    },
    hide(labels: readonly LabelBox[], timeScales: ReadonlySet<string>, size: Readonly<Size>) {
      if (!labels.length && !hidden.length) return
      ticks ??= measure(timeScales, size)
      const covered = ticks.filter(({ boxes }) =>
        boxes.some((box) => labels.some((label) => overlaps(box, label, LABEL_GAP))),
      )
      for (const { nodes } of hidden) {
        for (const node of nodes) node.removeAttribute('visibility')
      }
      for (const { nodes } of covered) {
        for (const node of nodes) node.setAttribute('visibility', 'hidden')
      }
      hidden = covered
    },
  }
}
