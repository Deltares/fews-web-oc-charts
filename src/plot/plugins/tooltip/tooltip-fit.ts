import { TOOLTIP_GAP, VIEWPORT_PADDING } from './tooltip-placement.js'

/** The nodes of a tooltip that change when it has to become smaller. */
export interface TooltipParts {
  readonly element: HTMLDivElement
  readonly content: HTMLDivElement
  readonly header: HTMLDivElement | undefined
  readonly rows: readonly {
    readonly row: HTMLDivElement
    readonly name: HTMLSpanElement
    readonly values: HTMLSpanElement
  }[]
  readonly columns: boolean
}

/** Changes which rows the tooltip has, and the line for the others. */
export interface TooltipRowControl {
  /** Makes place for the widest text of that line. */
  reserve(this: void): void
  /** Leaves the first `count` rows, and the line for the others if there are any. */
  show(this: void, count: number): void
}

export interface Size {
  readonly width: number
  readonly height: number
}

/** A name is not made narrower than this next to the pointer, when there is more room elsewhere. */
const NAME_WIDTH = 120
/** Below this width of the names the values wrap, instead of running out of view. */
const MIN_NAME_WIDTH = 40
/** Room for a header, a row and the line for the other rows. */
const MIN_HEIGHT = 80

/** The visible part of the page: without scrollbars, and only what a pinch zoom shows. */
export function visibleViewport() {
  const { visualViewport: visual } = window
  return {
    x: visual?.offsetLeft ?? 0,
    y: visual?.offsetTop ?? 0,
    width: visual?.width || window.innerWidth,
    height: visual?.height || window.innerHeight,
  }
}

/** The size in the CSS pixels of the element, which a `zoom` of the page scales. */
export function tooltipSize(element: HTMLElement) {
  const rect = element.getBoundingClientRect()
  const style = getComputedStyle(element)
  const scaleX = rect.width / Number.parseFloat(style.width)
  const scaleY = rect.height / Number.parseFloat(style.height)
  return { width: rect.width / scaleX, height: rect.height / scaleY, scaleX, scaleY }
}

/**
 * The largest sizes for which there is always a free side, wherever the pointer is: beside it, or
 * above or below it. They do not depend on the pointer, so the size does not change while moving.
 */
function limits(viewport: Size) {
  const beside = {
    width: viewport.width / 2 - TOOLTIP_GAP - VIEWPORT_PADDING,
    height: viewport.height - 2 * VIEWPORT_PADDING,
  }
  const stacked = {
    width: viewport.width - 2 * VIEWPORT_PADDING,
    height: viewport.height / 2 - TOOLTIP_GAP - VIEWPORT_PADDING,
  }
  return { beside, stacked }
}

const fits = (size: Size, limit: Size) => size.width <= limit.width && size.height <= limit.height

function wrapNames({ rows, header, columns, content }: TooltipParts, wrapValues: boolean) {
  if (header) Object.assign(header.style, { whiteSpace: 'normal', overflowWrap: 'anywhere' })
  if (columns) {
    content.style.gridTemplateColumns = wrapValues
      ? `20px minmax(${MIN_NAME_WIDTH}px, auto) minmax(0, auto)`
      : '20px minmax(0, auto) auto'
  }
  for (const { name, values } of rows) {
    Object.assign(name.style, {
      display: '-webkit-box',
      webkitBoxOrient: 'vertical',
      webkitLineClamp: '2',
      minWidth: wrapValues && !columns ? `${MIN_NAME_WIDTH}px` : '0',
      overflow: 'hidden',
      overflowWrap: 'anywhere',
      whiteSpace: 'normal',
    })
    if (wrapValues) Object.assign(values.style, { minWidth: '0', whiteSpace: 'normal' })
    else values.style.flex = 'none'
  }
}

function shortenNames({ rows }: TooltipParts) {
  for (const { name } of rows) {
    Object.assign(name.style, {
      display: 'block',
      textOverflow: 'ellipsis',
      whiteSpace: 'nowrap',
    })
  }
}

/** The lower edge of each row; a row in columns has no box of its own. */
const rowBottoms = ({ rows }: TooltipParts) =>
  rows.map(({ row }) =>
    Math.max(...[...row.children].map((cell) => cell.getBoundingClientRect().bottom)),
  )

/** Cuts the text of a cell off after the lines that fit when it becomes `excess` lower. */
function cutText(cell: HTMLElement, excess: number, scaleY: number) {
  const lineHeight = Number.parseFloat(getComputedStyle(cell).lineHeight)
  const height = cell.getBoundingClientRect().height / scaleY
  Object.assign(cell.style, {
    display: '-webkit-box',
    webkitBoxOrient: 'vertical',
    webkitLineClamp: String(Math.max(1, Math.floor((height - excess) / lineHeight))),
    overflow: 'hidden',
  })
}

/** Limits the tooltip to a size, with at least one row. */
function constrain(
  parts: TooltipParts,
  limit: Size,
  required: number,
  { reserve, show }: TooltipRowControl,
) {
  const { element, rows, header } = parts
  element.style.maxWidth = `${limit.width}px`
  const tooHigh = () => tooltipSize(element).height > limit.height
  wrapNames(parts, required + MIN_NAME_WIDTH > limit.width)
  if (!tooHigh()) return
  shortenNames(parts)
  if (!tooHigh()) return
  reserve()
  const { height, scaleY } = tooltipSize(element)
  const bottoms = rowBottoms(parts)
  const last = bottoms.at(-1)!
  const count = bottoms.filter((bottom) => height - (last - bottom) / scaleY <= limit.height).length
  show(Math.max(1, count))
  // A single row, or the header, can be too high by itself.
  for (const cell of [rows[0].values, header]) {
    const size = tooltipSize(element)
    if (cell && size.height > limit.height) cutText(cell, size.height - limit.height, size.scaleY)
  }
}

/**
 * Makes a tooltip small enough to stay in view without covering the pointer. Names wrap or are
 * shortened first; then the last rows make place for a line that tells how many there are. A
 * tooltip that already fits everywhere is left as it is.
 */
export function fitTooltip(parts: TooltipParts, control: TooltipRowControl) {
  const size = tooltipSize(parts.element)
  const visible = visibleViewport()
  const viewport = { width: visible.width / size.scaleX, height: visible.height / size.scaleY }
  const { beside, stacked } = limits(viewport)
  if (fits(size, beside) || fits(size, stacked)) return

  const widths = parts.rows.map(({ row, name }) => {
    const cells = [...row.children].map((cell) => cell.getBoundingClientRect())
    const own = name.getBoundingClientRect().width
    const total = Math.max(...cells.map(({ right }) => right)) - cells[0].left
    return { name: own / size.scaleX, rest: (total - own) / size.scaleX }
  })
  const nameWidth = Math.max(...widths.map(({ name }) => name))
  const padding = size.width - parts.content.getBoundingClientRect().width / size.scaleX
  const required = padding + Math.max(...widths.map(({ rest }) => rest))
  const roomBeside = required + Math.min(nameWidth, NAME_WIDTH) <= beside.width
  constrain(parts, roomBeside || stacked.height < MIN_HEIGHT ? beside : stacked, required, control)
}
