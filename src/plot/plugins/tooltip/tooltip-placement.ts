import { TooltipPosition } from '../../../Tooltip/tooltip.js'
import {
  calculateTooltipPlacement,
  type TooltipPlacement,
  type TooltipPlacementInput,
} from '../../../Utils/tooltipPlacement.js'

export interface Point {
  readonly x: number
  readonly y: number
}

/** Between the tooltip and what it points at, as `calculateTooltipPlacement` keeps it. */
export const TOOLTIP_GAP = 6
/** Between the tooltip and the edge of the viewport. */
export const VIEWPORT_PADDING = 8
/** A tooltip only returns to its preferred side when it fits there with this much to spare. */
const RETURN_MARGIN = 16

export type PlacementInput = Omit<TooltipPlacementInput, 'preferredPosition'>

/** The side that was used last, so that a tooltip does not jump between two sides. */
export interface PlacementMemory {
  readonly preferred: TooltipPosition
  readonly used: TooltipPosition
}

function coversPointer(
  { x, y, position }: TooltipPlacement,
  { tooltipWidth: width, tooltipHeight: height }: PlacementInput,
  pointer: Point,
) {
  let left = x - width / 2
  let top = y - height / 2
  if (position === TooltipPosition.Left) left = x - width - TOOLTIP_GAP
  else if (position === TooltipPosition.Right) left = x + TOOLTIP_GAP
  else if (position === TooltipPosition.Top) top = y - height - TOOLTIP_GAP
  else top = y + TOOLTIP_GAP
  return (
    pointer.x >= left && pointer.x <= left + width && pointer.y >= top && pointer.y <= top + height
  )
}

/** The side used last, while the preferred side has just enough room or none. */
function rememberedPlacement(
  input: PlacementInput,
  preferred: TooltipPosition,
  pointer: Point,
  memory: PlacementMemory | undefined,
) {
  if (memory?.preferred !== preferred || memory.used === preferred) return undefined
  const roomy = {
    ...input,
    tooltipWidth: input.tooltipWidth + RETURN_MARGIN,
    tooltipHeight: input.tooltipHeight + RETURN_MARGIN,
  }
  const back = calculateTooltipPlacement({ ...roomy, preferredPosition: preferred })
  if (back.position === preferred && !coversPointer(back, roomy, pointer)) return undefined
  const same = calculateTooltipPlacement({ ...input, preferredPosition: memory.used })
  return same.position === memory.used && !coversPointer(same, input, pointer) ? same : undefined
}

/**
 * Near an edge a large tooltip is moved back into view, and beside a snapped point it can reach
 * the pointer. The other sides are then tried, and at last the sides of the pointer itself, so
 * the pointer keeps what it points at in view.
 */
export function placeTooltip(
  input: PlacementInput,
  preferred: TooltipPosition,
  pointer: Point,
  memory?: PlacementMemory,
): { readonly placement: TooltipPlacement; readonly anchor: Point } {
  const remembered = rememberedPlacement(input, preferred, pointer, memory)
  if (remembered) return { placement: remembered, anchor: input }
  const sides = [
    preferred,
    TooltipPosition.Right,
    TooltipPosition.Left,
    TooltipPosition.Bottom,
    TooltipPosition.Top,
  ]
  const candidates = [input, pointer].flatMap((anchor) =>
    sides.map((preferredPosition) => ({
      anchor,
      placement: calculateTooltipPlacement({
        ...input,
        x: anchor.x,
        y: anchor.y,
        preferredPosition,
      }),
    })),
  )
  return (
    candidates.find(({ placement }) => !coversPointer(placement, input, pointer)) ?? candidates[0]
  )
}
