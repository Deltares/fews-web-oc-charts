import type { Signal } from '../../core/reactive.js'
import { reactive } from '../../core/runtime.js'
import type { Region, Size } from '../../layout/layout.js'

/** A rectangle in SVG coordinates. */
export type LabelBox = Readonly<Region>

export interface NowLabel {
  readonly box: LabelBox
  /** Whether it is the fixed `text` badge, and not only the time at the bottom of the line. */
  readonly fixed: boolean
  /** Position of the line. */
  readonly x: number
  /** Top of the line, which is above the plot next to a plain label. */
  readonly lineTop: number
  /** The axis labels and title that the badge was placed against. */
  readonly texts: readonly LabelBox[]
}

/**
 * Where the plugins of one plot draw their labels. They are placed in a fixed order, and each
 * plugin reads only those before it: `currentTime`, `timeMarkers`, then `crossSectionSelect`. The
 * texts of `rule()` marks come last and give way to all of them. Only the lines of the markers are
 * known before: a plain label of now stands on the side where no marker is close.
 */
export interface PlotLabelBoxes {
  readonly now: Signal<NowLabel | undefined>
  /** Position of the line of now while it is shown, also without a label. */
  readonly nowLine: Signal<number | undefined>
  /** Positions of the lines of the time markers, in the order of the list. */
  readonly markerLines: Signal<readonly number[]>
  /** Labels and triangles of the time markers. */
  readonly markers: Signal<readonly LabelBox[]>
  /** The value labels and points of the selected time. */
  readonly values: Signal<readonly LabelBox[]>
  /** The label of the selected time, and that of the pointer; both cover the axis labels. */
  readonly selectedTime: Signal<LabelBox | undefined>
  readonly pointerTime: Signal<LabelBox | undefined>
}

/** Space kept between labels. */
const LABEL_GAP = 4

const plots = new WeakMap<Element, PlotLabelBoxes>()

/** A position to half a pixel: smaller moves, such as those of each clock tick, don't show. */
export const visiblePosition = (value: number) => Math.round(value * 2) / 2

const sameBox = (left: LabelBox, right: LabelBox) =>
  visiblePosition(left.x) === visiblePosition(right.x) &&
  visiblePosition(left.y) === visiblePosition(right.y) &&
  visiblePosition(left.width) === visiblePosition(right.width) &&
  visiblePosition(left.height) === visiblePosition(right.height)

const sameBoxes = (left: readonly LabelBox[], right: readonly LabelBox[]) =>
  left.length === right.length && left.every((box, index) => sameBox(box, right[index]))

const sameOptionalBox = (left: LabelBox | undefined, right: LabelBox | undefined) =>
  left === right || (!!left && !!right && sameBox(left, right))

export function plotLabelBoxes(plot: Element): PlotLabelBoxes {
  let boxes = plots.get(plot)
  if (!boxes) {
    boxes = {
      now: reactive.signal<NowLabel | undefined>(
        undefined,
        (left, right) =>
          left === right ||
          (!!left &&
            !!right &&
            left.fixed === right.fixed &&
            visiblePosition(left.x) === visiblePosition(right.x) &&
            left.lineTop === right.lineTop &&
            sameBox(left.box, right.box) &&
            sameBoxes(left.texts, right.texts)),
      ),
      nowLine: reactive.signal<number | undefined>(
        undefined,
        (left, right) =>
          left === right ||
          (left !== undefined &&
            right !== undefined &&
            visiblePosition(left) === visiblePosition(right)),
      ),
      markerLines: reactive.signal<readonly number[]>(
        [],
        (left, right) =>
          left.length === right.length &&
          left.every((x, index) => visiblePosition(x) === visiblePosition(right[index])),
      ),
      markers: reactive.signal<readonly LabelBox[]>([], sameBoxes),
      values: reactive.signal<readonly LabelBox[]>([], sameBoxes),
      selectedTime: reactive.signal<LabelBox | undefined>(undefined, sameOptionalBox),
      pointerTime: reactive.signal<LabelBox | undefined>(undefined, sameOptionalBox),
    }
    plots.set(plot, boxes)
  }
  return boxes
}

export function overlaps(left: LabelBox, right: LabelBox, gap = 0) {
  return (
    left.x < right.x + right.width + gap &&
    right.x < left.x + left.width + gap &&
    left.y < right.y + right.height + gap &&
    right.y < left.y + left.height + gap
  )
}

/** Whether `box` keeps the usual distance to all `obstacles`. */
function isClear(box: LabelBox, obstacles: readonly LabelBox[]) {
  return !obstacles.some((obstacle) => overlaps(box, obstacle, LABEL_GAP))
}

/**
 * Moves `box` sideways to the nearest place clear of `obstacles`, at most `maxShift` away and
 * between 0 and `width`, that `accept` allows. Returns undefined when there is none.
 */
export function moveAside(
  box: LabelBox,
  obstacles: readonly LabelBox[],
  width: number,
  maxShift: number,
  accept: (box: LabelBox) => boolean = () => true,
): LabelBox | undefined {
  const shift = (x: number) => Math.abs(x - box.x)
  const reach = { ...box, x: box.x - maxShift, width: box.width + 2 * maxShift }
  const nearby = obstacles.filter((obstacle) => overlaps(reach, obstacle, LABEL_GAP))
  return (
    [
      box.x,
      ...nearby.flatMap((obstacle) => [
        obstacle.x - box.width - LABEL_GAP,
        obstacle.x + obstacle.width + LABEL_GAP,
      ]),
    ]
      .filter((x) => x >= 0 && x + box.width <= width && shift(x) <= maxShift)
      // At equal distances the order must not depend on rounding, or a label could jump while panning.
      .sort((a, b) => (Math.abs(shift(a) - shift(b)) < 0.01 ? a - b : shift(a) - shift(b)))
      .map((x) => ({ ...box, x }))
      .find((candidate) => isClear(candidate, nearby) && accept(candidate))
  )
}

/** Measures drawn elements of a plot in its SVG coordinates. */
export function elementBox(plot: SVGSVGElement, size: Readonly<Size>) {
  const origin = plot.getBoundingClientRect()
  // A CSS transform or zoom on the host scales client coordinates.
  const scale = origin.width > 0 && size.width > 0 ? size.width / origin.width : 1
  return (node: Element): LabelBox => {
    const rect = node.getBoundingClientRect()
    return {
      x: (rect.x - origin.x) * scale,
      y: (rect.y - origin.y) * scale,
      width: rect.width * scale,
      height: rect.height * scale,
    }
  }
}

/** The axis labels, tick labels and title of a plot, as drawn now. */
export function plotTextBoxes(plot: SVGSVGElement, size: Readonly<Size>): LabelBox[] {
  return [...plot.querySelectorAll(':scope > text, :scope > [data-layer="axes"] text')]
    .map(elementBox(plot, size))
    .filter((box) => box.width > 0)
}
