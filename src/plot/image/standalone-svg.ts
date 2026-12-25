import { svgNamespace } from '../rendering/svg.js'

/**
 * Inherited properties that decide what the drawing looks like, all valid as SVG presentation
 * attributes.
 */
const inheritedPaint = [
  'visibility',
  'fill',
  'fill-opacity',
  'fill-rule',
  'stroke',
  'stroke-width',
  'stroke-opacity',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-miterlimit',
  'paint-order',
  'font-family',
  'font-size',
  'font-style',
  'font-weight',
  'text-anchor',
  'dominant-baseline',
] as const

/** Properties that are not inherited, with the value they have when nothing sets them. */
const ownPaint = [
  ['opacity', '1'],
  ['filter', 'none'],
] as const

const geometry = new Set(
  'x,y,x1,y1,x2,y2,cx,cy,r,rx,ry,dx,dy,d,points,width,height,transform'.split(','),
)

/** Attributes of the page or of the interaction, or replaced by the resolved values. */
const omitted = new Set<string>([
  ...inheritedPaint,
  ...ownPaint.map(([name]) => name),
  'style',
  'class',
  'display',
  'color',
  'cursor',
  'pointer-events',
  'focusable',
  'tabindex',
  'role',
  'xmlns',
  // Lines must keep their width relative to the drawing at every scale of the image.
  'vector-effect',
])
const isOmitted = (name: string) => omitted.has(name) || /^(?:data|aria)-/.test(name)

/** Everything XML 1.0 does not allow, including halves of surrogate pairs. */
const invalidXml = /[^\t\n\r\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/gu
export const xmlText = (text: string) => text.replaceAll(invalidXml, '')

type Paint = Readonly<Record<string, string>>

interface Resolved {
  /** The inherited properties, for comparison by the children. */
  readonly inherited: Paint
  readonly attributes: readonly (readonly [string, string])[]
  readonly hidden: boolean
}

export interface StandaloneOptions {
  readonly fontFamily: (families: string) => string
}

function resolvePaint(source: Element, parent: Paint, options: StandaloneOptions): Resolved {
  const style = getComputedStyle(source)
  const inherited: Record<string, string> = {}
  const attributes: [string, string][] = []
  for (const name of inheritedPaint) {
    let value = style.getPropertyValue(name)
    if (name === 'font-family') value = options.fontFamily(value)
    inherited[name] = value
    if (value && value !== parent[name]) attributes.push([name, value])
  }
  for (const [name, initial] of ownPaint) {
    const value = style.getPropertyValue(name)
    if (value && value !== initial) attributes.push([name, value])
  }
  const invisible = inherited.visibility !== 'visible' && !source.childElementCount
  return { inherited, attributes, hidden: style.display === 'none' || invisible }
}

/** What the look of an element depends on, besides its position and the element it is in. */
function paintKey(source: Element) {
  const parts = Array.from(source.attributes)
    .filter(({ name }) => !geometry.has(name))
    .map(({ name, value }) => `${name}=${value}`)
  return [source.tagName, ...parts].join('\n')
}

/** Definitions are used from elsewhere, so what the page would hide in them counts as well. */
const isDefinition = (source: Element) =>
  ['defs', 'clipPath', 'marker', 'mask', 'linearGradient', 'pattern'].includes(source.localName)

/** Copies one element with its attributes and its own look, but without its children. */
function copyElement(source: Element, attributes: Resolved['attributes'], target: Element) {
  const copy = target.ownerDocument.createElementNS(svgNamespace, source.localName)
  for (const { name, value } of Array.from(source.attributes)) {
    if (!isOmitted(name)) copy.setAttribute(name, xmlText(value))
  }
  for (const [name, value] of attributes) copy.setAttribute(name, value)
  target.append(copy)
  return copy
}

/**
 * Copies a drawing on the page into the document of `target`, so that it no longer depends on the
 * page: colors, fonts and variables are resolved to presentation attributes. There are no `style`
 * attributes, class names or data attributes in the copy.
 */
export function appendStandalone(
  target: Element,
  sources: Iterable<Element>,
  options: StandaloneOptions,
  parent: Paint = {},
) {
  // Many marks have hundreds of equal elements, and asking for the style of each takes long.
  const known = new Map<string, Resolved>()
  for (const source of sources) {
    if (source.localName === 'text' && !source.textContent) continue
    const key = source.childElementCount ? undefined : paintKey(source)
    const resolved = (key && known.get(key)) || resolvePaint(source, parent, options)
    if (key) known.set(key, resolved)
    if (resolved.hidden && !isDefinition(source)) continue
    const copy = copyElement(source, resolved.attributes, target)
    if (source.childElementCount) {
      appendStandalone(copy, source.children, options, resolved.inherited)
    } else if (source.textContent) {
      copy.textContent = xmlText(source.textContent)
    }
  }
}
