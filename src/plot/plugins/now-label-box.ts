import type { Signal } from '../../core/reactive.js'
import { reactive } from '../../core/runtime.js'
import type { Region } from '../../layout/layout.js'

export type LabelBox = Readonly<Region>

const boxes = new WeakMap<Element, Signal<LabelBox | undefined>>()

/**
 * Where the fixed `currentTime` label of a plot is drawn, in SVG coordinates. The
 * `crossSectionSelect` plugin of the same plot keeps its value labels clear of it.
 */
export function nowLabelBox(plot: Element): Signal<LabelBox | undefined> {
  let box = boxes.get(plot)
  if (!box) {
    box = reactive.signal<LabelBox | undefined>(
      undefined,
      (left, right) =>
        left === right ||
        (!!left &&
          !!right &&
          left.x === right.x &&
          left.y === right.y &&
          left.width === right.width &&
          left.height === right.height),
    )
    boxes.set(plot, box)
  }
  return box
}
