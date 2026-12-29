import { registerPlugin } from '../plugins.js'
import type { OptionPatch } from '../../../core/options.js'
import { reactive } from '../../../core/runtime.js'
import { validatePlotUpdates } from '../../../core/plot-checks.js'
import type { PluginDefinition, PlotContext } from '../plugin-definition.js'
import {
  isTooltipHandle,
  validateTooltipUpdates,
  type TooltipHandle,
  type TooltipMark,
  type TooltipPlacementPosition,
  type TooltipOptions,
  tooltip as createTooltipHandle,
} from './tooltip.js'
import { TooltipPosition } from '../../../Tooltip/tooltip.js'
import { positionTooltipArrow } from '../../../Utils/tooltipArrow.js'
import { computeTooltipModel, type TooltipEntry, type TooltipModel } from './tooltip-model.js'
import { fitTooltip, tooltipSize, visibleViewport, type TooltipParts } from './tooltip-fit.js'
import { placeTooltip, type PlacementMemory, type Point } from './tooltip-placement.js'
import { createLegendSwatch } from '../legend/legend-swatch.js'
import { applyFont } from '../../../theme/theme.js'
import { mutedTooltipColor } from '../../../theme/color-contrast.js'

let nextTooltipId = 0

const tooltipTransforms: Partial<Record<TooltipPosition, string>> = {
  [TooltipPosition.Top]: 'translate(-50%, calc(-100% - 6px))',
  [TooltipPosition.Bottom]: 'translate(-50%, 6px)',
  [TooltipPosition.Left]: 'translate(calc(-100% - 6px), -50%)',
}

const preferredPositions: Record<TooltipPlacementPosition, TooltipPosition> = {
  bottom: TooltipPosition.Bottom,
  left: TooltipPosition.Left,
  right: TooltipPosition.Right,
  top: TooltipPosition.Top,
}

/** Positions the tooltip in view; returns the side it is on, for the next time. */
function positionTooltip(
  element: HTMLDivElement,
  context: PlotContext,
  { point, pointer, position }: TooltipModel,
  memory: PlacementMemory | undefined,
): PlacementMemory | undefined {
  const rect = context.element.getBoundingClientRect()
  const size = context.size.get()
  if (rect.width <= 0 || rect.height <= 0 || size.width <= 0 || size.height <= 0) return undefined
  // Body zoom scales fixed-position CSS coordinates, but client rectangles are already scaled.
  const { width, height, scaleX, scaleY } = tooltipSize(element)
  const viewport = visibleViewport()
  const inViewport = ({ x, y }: Point) => ({
    x: (rect.left + (x / size.width) * rect.width - viewport.x) / scaleX,
    y: (rect.top + (y / size.height) * rect.height - viewport.y) / scaleY,
  })
  const preferred = preferredPositions[position]
  const { placement, anchor } = placeTooltip(
    {
      ...inViewport(point),
      containerWidth: viewport.width / scaleX,
      containerHeight: viewport.height / scaleY,
      tooltipWidth: width,
      tooltipHeight: height,
    },
    preferred,
    inViewport(pointer),
    memory,
  )
  element.style.left = `${placement.x + viewport.x / scaleX}px`
  element.style.top = `${placement.y + viewport.y / scaleY}px`
  element.style.transform = tooltipTransforms[placement.position] ?? 'translate(6px, -50%)'
  positionTooltipArrow(element, placement, anchor.x, anchor.y)
  return { preferred, used: placement.position }
}

function renderHeader(content: HTMLDivElement, header: string) {
  const line = document.createElement('div')
  line.dataset.tooltipHeader = ''
  line.style.fontWeight = '600'
  line.style.gridColumn = '1 / -1'
  line.style.paddingBottom = '2px'
  line.textContent = header
  content.append(line)
  return line
}

function renderEntry(content: HTMLDivElement, entry: TooltipEntry, columns: boolean) {
  const row = document.createElement('div')
  row.dataset.tooltipEntry = ''
  row.dataset.tooltipState = entry.state
  row.style.color = entry.color
  // In columns the row's cells join the content grid, so names and values align.
  row.style.display = columns ? 'contents' : 'flex'
  row.style.alignItems = 'center'
  row.style.gap = '5px'
  const symbol = createLegendSwatch(entry.symbol, { width: 20, height: 20 })
  symbol.dataset.tooltipSymbol = ''
  symbol.setAttribute('aria-hidden', 'true')
  symbol.style.flex = 'none'
  const name = document.createElement('span')
  name.dataset.tooltipLabel = ''
  name.textContent = entry.label
  const values = document.createElement('span')
  values.dataset.tooltipValues = ''
  if (columns) {
    values.style.textAlign = 'end'
    values.style.paddingInlineStart = '12px'
    values.textContent = entry.values
  } else {
    values.textContent = entry.details
  }
  row.append(symbol, name, values)
  content.append(row)
  return { row, name, values }
}

/** Renders the rows that may be shown, and leaves out what does not fit in the viewport. */
function renderRows(parts: TooltipParts, model: TooltipModel, color: string) {
  const { content, rows, columns } = parts
  let more: HTMLDivElement | undefined
  const setMore = (hidden: number) => {
    const text = hidden ? model.moreText(hidden) : ''
    if (!text) {
      more?.remove()
      more = undefined
      return
    }
    if (!more) {
      more = document.createElement('div')
      more.dataset.tooltipMore = ''
      more.style.color = color
      // Below the names.
      if (columns) more.style.gridColumn = '2 / -1'
      else more.style.paddingInlineStart = '25px'
      content.append(more)
    }
    more.textContent = text
  }
  setMore(model.entries.length - rows.length)
  fitTooltip(parts, {
    reserve: () => setMore(model.entries.length),
    show(count) {
      for (const { row } of rows.slice(count)) row.remove()
      setMore(model.entries.length - count)
    },
  })
}

function renderTooltip(
  element: HTMLDivElement,
  context: PlotContext,
  model: TooltipModel,
  memory: PlacementMemory | undefined,
): PlacementMemory | undefined {
  const theme = context.theme.get()
  applyFont(element, theme.fonts.tooltip)
  element.style.backgroundColor = theme.tooltipBackground
  element.style.color = theme.tooltipColor
  element.style.maxWidth = ''
  const columns = model.layout === 'columns'
  const content = document.createElement('div')
  content.dataset.tooltipContent = ''
  content.dataset.layout = model.layout
  if (columns) {
    content.style.display = 'grid'
    content.style.gridTemplateColumns = '20px auto auto'
    content.style.columnGap = '5px'
    content.style.alignItems = 'center'
  }
  const header = model.header ? renderHeader(content, model.header) : undefined
  const rows = model.entries
    .slice(0, model.maxRows)
    .map((entry) => renderEntry(content, entry, columns))
  element.replaceChildren(content)
  element.setAttribute('aria-label', model.accessibleLabel)
  element.style.visibility = 'hidden'
  if (!model.entries.length) {
    element.setAttribute('aria-hidden', 'true')
    return undefined
  }
  renderRows({ element, content, header, rows, columns }, model, mutedTooltipColor(theme))
  const placed = positionTooltip(element, context, model, memory)
  element.style.visibility = 'visible'
  element.setAttribute('aria-hidden', 'false')
  return placed
}

function installTooltip(handle: TooltipHandle, context: PlotContext) {
  validateTargets(
    handle.options.get().resolved.marks,
    context.options.get().resolved.marks,
    context,
  )
  const element = document.createElement('div')
  element.id = `fews-chart-tooltip-${nextTooltipId++}`
  element.className = 'fews-chart-tooltip'
  element.dataset.layer = 'tooltip'
  element.setAttribute('role', 'tooltip')
  element.setAttribute('aria-hidden', 'true')
  Object.assign(element.style, {
    position: 'fixed',
    zIndex: '1000',
    display: 'block',
    boxSizing: 'border-box',
    visibility: 'hidden',
    pointerEvents: 'none',
    padding: '6px 8px',
    borderRadius: '3px',
    boxShadow: '0 1px 5px rgb(0 0 0 / 25%)',
    lineHeight: '1.4',
    whiteSpace: 'nowrap',
    // Not the room that is left at the right of its last position.
    width: 'max-content',
  })
  const describedBy = new Set(
    (context.element.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean),
  )
  describedBy.add(element.id)
  context.element.setAttribute('aria-describedby', [...describedBy].join(' '))
  document.body.append(element)
  let pathContext: CanvasRenderingContext2D | undefined
  let memory: PlacementMemory | undefined

  const check = (options: Readonly<TooltipOptions>) => {
    validateTargets(options.marks, context.options.get().resolved.marks, context)
    validateCrosshair(options, context.options.get().resolved.plugins)
  }
  const stopValidation = validatePlotUpdates(validateTooltipUpdates, handle, check, () =>
    check(handle.options.get().resolved),
  )

  // The tooltip has a place in the window, so it would come loose from a line that stays.
  const hideOnScroll = ({ target }: Event) => {
    if (!context.pointer.get().pinned) return
    if (!(target instanceof Node) || !target.contains(context.element)) return
    element.style.visibility = 'hidden'
    element.setAttribute('aria-hidden', 'true')
  }
  window.addEventListener('scroll', hideOnScroll, { capture: true, passive: true })

  function remove() {
    stopValidation()
    window.removeEventListener('scroll', hideOnScroll, { capture: true })
    element.remove()
    removeTooltipDescription(context.element, element.id)
  }

  try {
    context.scope.run(() =>
      reactive.effect(() => {
        if (context.suspended.get()) return
        const options = handle.options.get().resolved
        const pointer = context.pointer.get()
        const model = computeTooltipModel(
          options,
          context,
          {
            marks: context.options.get().resolved.marks,
            pointer: pointer.pinned && !options.pinned ? { ...pointer, inside: false } : pointer,
            region: context.regions.get().plot,
          },
          () => (pathContext ??= document.createElement('canvas').getContext('2d') ?? undefined),
        )
        memory = renderTooltip(element, context, model, memory)
      }),
    )
  } catch (error) {
    remove()
    throw error
  }

  return {
    destroy: remove,
  }
}

function removeTooltipDescription(element: SVGSVGElement, id: string) {
  const remaining = (element.getAttribute('aria-describedby') ?? '')
    .split(/\s+/)
    .filter((value) => value && value !== id)
  if (remaining.length) element.setAttribute('aria-describedby', remaining.join(' '))
  else element.removeAttribute('aria-describedby')
}

function validateCrosshair(options: Readonly<TooltipOptions>, plugins: readonly object[]) {
  if (options.crosshair && !plugins.includes(options.crosshair)) {
    throw new Error('tooltip.crosshair must be included in plot.plugins.')
  }
}

function validateTargets(
  targets: readonly TooltipMark[] | undefined,
  marks: readonly object[],
  context: {
    readonly scales: Readonly<Record<string, unknown>>
    direction(name: string): string
  },
) {
  if (!targets) return
  for (const mark of targets) {
    if (!marks.includes(mark)) {
      throw new Error('tooltip.marks must be included in plot.marks.')
    }
    if (!Object.hasOwn(context.scales, mark.x) || !Object.hasOwn(context.scales, mark.y)) {
      throw new Error('tooltip.marks references a missing scale.')
    }
    if (context.direction(mark.x) !== 'x' || context.direction(mark.y) !== 'y') {
      throw new Error('tooltip.marks requires Cartesian x and y scales.')
    }
  }
}

export const tooltipDefinition: PluginDefinition<TooltipHandle> = {
  name: 'tooltip',
  is: isTooltipHandle,
  validate(handle, context) {
    if (context.coordinateSystem !== 'cartesian') {
      throw new Error('The tooltip plugin currently supports Cartesian plots only.')
    }
    if (context.plugins.filter(isTooltipHandle).length > 1) {
      throw new Error('A plot can install at most one tooltip plugin.')
    }
    validateTargets(handle.options.get().resolved.marks, context.marks, context)
    validateCrosshair(handle.options.get().resolved, context.plugins)
  },
  install: installTooltip,
}

export function tooltip(initial: OptionPatch<TooltipOptions> = {}): TooltipHandle {
  return registerPlugin(createTooltipHandle(initial), tooltipDefinition)
}
