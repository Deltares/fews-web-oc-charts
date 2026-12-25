import type { Margins, Size } from '../../layout/layout.js'
import type { Plot } from '../create-plot.js'
import { elementBox } from '../plugins/label-boxes.js'

const MAX_ROUNDS = 6
const TOLERANCE = 0.5

const axisTexts = (plot: Plot, captions: boolean) =>
  Array.from(plot.element.querySelectorAll<SVGTextElement>('[data-layer="axes"] text')).filter(
    (text) => text.textContent && text.hasAttribute('data-axis-caption') === captions,
  )

/** How far the tick labels stick out of the drawing on every side. */
function tickOverflow(plot: Plot, size: Size): Margins {
  const box = elementBox(plot.element, size)
  const result: Margins = { top: 0, right: 0, bottom: 0, left: 0 }
  for (const { x, y, width, height } of axisTexts(plot, false).map(box)) {
    result.top = Math.max(result.top, -y)
    result.right = Math.max(result.right, x + width - size.width)
    result.bottom = Math.max(result.bottom, y + height - size.height)
    result.left = Math.max(result.left, -x)
  }
  return result
}

/** The part of `needed` on two opposite sides that leaves at least `minimum` of `available`. */
const usablePart = (needed: number, available: number, minimum: number) =>
  needed > 0 ? Math.min(1, Math.max(0, available - minimum) / needed) : 0

/**
 * Widens the margins until the tick labels fit in the drawing. The plot keeps half its size, so
 * labels can still be cut off in an image that is hardly larger than they are.
 */
export function fitTickLabels(plot: Plot, size: Size, draw: () => void) {
  const first = plot.regions.get().plot
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const over = tickOverflow(plot, size)
    if (Math.max(...Object.values(over)) <= TOLERANCE) return
    const { plot: region, margins: used } = plot.regions.get()
    const { axisLayout, margins } = plot.options.get().resolved
    // An inset layout has the room for its axes in the margins that it uses.
    const current = axisLayout === 'inset' ? used : margins
    const x = usablePart(over.left + over.right, region.width, first.width / 2)
    const y = usablePart(over.top + over.bottom, region.height, first.height / 2)
    if (x === 0 && y === 0) return
    plot.update({
      margins: {
        top: current.top + over.top * y,
        right: current.right + over.right * x,
        bottom: current.bottom + over.bottom * y,
        left: current.left + over.left * x,
      },
    })
    draw()
  }
}

/** The height that the captions beside the plot need. */
export function captionHeight(plot: Plot, size: Size) {
  const box = elementBox(plot.element, size)
  return Math.max(0, ...axisTexts(plot, true).map((text) => box(text).height))
}

const shiftInto = (start: number, length: number, available: number) =>
  Math.max(0, Math.min(start, available - length)) - start

/**
 * Moves captions that stick out back into the drawing. They are in the middle of their axis, which
 * is not the middle of the drawing.
 */
export function moveCaptionsInside(plot: Plot, size: Size) {
  const box = elementBox(plot.element, size)
  for (const text of axisTexts(plot, true)) {
    const { x, y, width, height } = box(text)
    const dx = shiftInto(x, width, size.width)
    const dy = shiftInto(y, height, size.height)
    if (!dx && !dy) continue
    const transform = text.getAttribute('transform') ?? ''
    text.setAttribute('transform', `translate(${dx} ${dy}) ${transform}`.trim())
  }
}
