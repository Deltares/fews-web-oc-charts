import * as d3 from 'd3'
import { afterEach, describe, expect, test } from 'vite-plus/test'
import { AxisPosition, ColourBar, type ColourBarOptions, type ColourMap } from '../../src/index.js'

const svgs: SVGSVGElement[] = []

function createGroup(width = 500, height = 100): SVGGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('width', String(width))
  svg.setAttribute('height', String(height))
  const group = document.createElementNS('http://www.w3.org/2000/svg', 'g')
  group.setAttribute('transform', 'translate(40, 25)')
  svg.append(group)
  document.body.append(svg)
  svgs.push(svg)
  return group
}

function colourMap(values: number[]): ColourMap {
  return values.map((lowerValue, index) => ({
    lowerValue,
    color: `rgb(${(index * 37) % 256}, 80, 160)`,
  }))
}

function labels(group: SVGGElement): string[] {
  return [...group.querySelectorAll('.axis.colourbar .tick text')].map(
    (node) => node.textContent ?? '',
  )
}

function tickTransforms(group: SVGGElement): string[] {
  return [...group.querySelectorAll('.axis.colourbar .tick')].map(
    (node) => node.getAttribute('transform') ?? '',
  )
}

function boxesOverlap(a: DOMRect, b: DOMRect): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
}

afterEach(() => {
  for (const svg of svgs.splice(0)) svg.remove()
})

describe('ColourBar', () => {
  test('renders an empty nonlinear colour bar without throwing in both orientations', () => {
    const horizontal = createGroup()
    new ColourBar(horizontal, [], 250, 10, {
      type: 'nonlinear',
      position: AxisPosition.Bottom,
      useGradients: true,
    })
    expect(labels(horizontal)).toEqual([])
    expect(horizontal.querySelectorAll('rect')).toHaveLength(0)

    const vertical = createGroup(120, 300)
    new ColourBar(vertical, [], 10, 250, {
      type: 'nonlinear',
      position: AxisPosition.Left,
      useGradients: false,
    })
    expect(labels(vertical)).toEqual([])
    expect(vertical.querySelectorAll('rect')).toHaveLength(0)
  })

  test('labels one and two values for a nonlinear colour bar', () => {
    const one = createGroup()
    new ColourBar(one, colourMap([5]), 250, 10, {
      type: 'nonlinear',
      position: AxisPosition.Bottom,
      useGradients: true,
    })
    expect(labels(one)).toEqual(['5'])
    expect(tickTransforms(one)[0]).not.toContain('NaN')

    const two = createGroup()
    new ColourBar(two, colourMap([0, 10]), 250, 10, {
      type: 'nonlinear',
      position: AxisPosition.Bottom,
      useGradients: true,
    })
    expect(labels(two)).toEqual(['0', '10'])
  })

  test('always includes the lowest and highest values without label collisions', () => {
    for (let count = 1; count <= 20; count += 1) {
      const values = Array.from({ length: count }, (_, index) => index + 1)
      const group = createGroup()
      new ColourBar(group, colourMap(values), 250, 10, {
        type: 'nonlinear',
        position: AxisPosition.Bottom,
        useGradients: true,
      })
      const shown = labels(group)
      expect(shown[0], `count=${count}`).toBe('1')
      expect(shown.at(-1), `count=${count}`).toBe(String(count))
      const mainStride = Math.round(count / 5)
      const mainCount = mainStride > 0 ? Math.ceil(count / mainStride) : 0
      expect(shown.length, `count=${count}`).toBeGreaterThanOrEqual(mainCount)

      const rects = [...group.querySelectorAll('.axis.colourbar .tick text')].map((node) =>
        node.getBoundingClientRect(),
      )
      for (let i = 0; i < rects.length - 1; i += 1) {
        expect(boxesOverlap(rects[i], rects[i + 1]), `count=${count}, tick=${i}`).toBe(false)
      }
    }
  })

  test('picks exact regular-step labels for 11 and 12 equidistant and non-equidistant values', () => {
    const renderAt250 = (values: number[], ticks?: number) => {
      const group = createGroup()
      new ColourBar(group, colourMap(values), 250, 10, {
        type: 'nonlinear',
        position: AxisPosition.Bottom,
        useGradients: true,
        ticks,
      })
      return labels(group)
    }

    expect(renderAt250([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])).toEqual([
      '1',
      '3',
      '5',
      '7',
      '9',
      '11',
    ])
    expect(renderAt250([0, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 1000])).toEqual([
      '0',
      '0.5',
      '2',
      '10',
      '50',
      '1000',
    ])
    expect(renderAt250([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])).toEqual([
      '1',
      '3',
      '5',
      '7',
      '9',
      '11',
      '12',
    ])
    expect(renderAt250([0, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 1000])).toEqual([
      '0',
      '0.2',
      '1',
      '5',
      '20',
      '1000',
    ])
    expect(renderAt250([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], 3)).toEqual(['1', '5', '9', '12'])
  })

  test('leaves out colliding intermediate labels for wide numbers and short vertical bars', () => {
    const wide = createGroup()
    const decimals = [0.00001, 0.00002, 0.00005, 0.0001, 0.0002, 0.0005, 0.001, 0.002]
    new ColourBar(wide, colourMap(decimals), 200, 10, {
      type: 'nonlinear',
      position: AxisPosition.Bottom,
      useGradients: true,
    })
    const wideShown = labels(wide)
    expect(wideShown[0]).toBe('0.00001')
    expect(wideShown.at(-1)).toBe('0.002')
    expect(wideShown.length).toBeLessThan(decimals.length)
    const wideRects = [...wide.querySelectorAll('.axis.colourbar .tick text')].map((node) =>
      node.getBoundingClientRect(),
    )
    for (let i = 0; i < wideRects.length - 1; i += 1) {
      expect(boxesOverlap(wideRects[i], wideRects[i + 1])).toBe(false)
    }

    const vertical = createGroup(120, 200)
    new ColourBar(
      d3.select(vertical),
      colourMap(Array.from({ length: 12 }, (_, index) => index * 10)),
      20,
      90,
      {
        type: 'nonlinear',
        position: AxisPosition.Left,
        useGradients: false,
      },
    )
    const verticalShown = labels(vertical)
    expect(verticalShown[0]).toBe('0')
    expect(verticalShown.at(-1)).toBe('110')
    const verticalRects = [...vertical.querySelectorAll('.axis.colourbar .tick text')].map((node) =>
      node.getBoundingClientRect(),
    )
    for (let i = 0; i < verticalRects.length - 1; i += 1) {
      expect(boxesOverlap(verticalRects[i], verticalRects[i + 1])).toBe(false)
    }
  })

  test('respects explicit tickValues and ticks options on nonlinear bars', () => {
    const values = [0, 1, 2, 3, 4, 5, 7, 10, 15, 16, 17]
    const explicit = createGroup()
    new ColourBar(explicit, colourMap(values), 400, 20, {
      type: 'nonlinear',
      position: AxisPosition.Top,
      useGradients: true,
      tickValues: [0, 5, 10, 15],
    })
    expect(labels(explicit)).toEqual(['0', '5', '10', '15'])

    const strip = createGroup()
    new ColourBar(strip, colourMap(values), 200, 10, {
      type: 'nonlinear',
      position: AxisPosition.Bottom,
      useGradients: true,
      ticks: 0,
    })
    expect(labels(strip)).toEqual([])

    const singleEndpointOpt = createGroup()
    new ColourBar(singleEndpointOpt, colourMap(values), 400, 20, {
      type: 'nonlinear',
      position: AxisPosition.Bottom,
      useGradients: true,
      ticks: 1,
    })
    expect(labels(singleEndpointOpt)).toEqual(['0', '17'])

    const endpoints = createGroup()
    new ColourBar(endpoints, colourMap(values), 400, 20, {
      type: 'nonlinear',
      position: AxisPosition.Bottom,
      useGradients: true,
      ticks: 2,
    })
    expect(labels(endpoints)).toEqual(['0', '17'])
  })

  test('keeps linear colour bar rendering unchanged', () => {
    const values = [-2, -1.5, -1, -0.5, 0, 0.5, 1, 1.5, 2, 2.5, 3]
    const options: ColourBarOptions = {
      type: 'normal',
      position: AxisPosition.Bottom,
      useGradients: false,
      title: 'Title [unit]',
    }
    const solid = createGroup()
    new ColourBar(solid, colourMap(values), 400, 20, options)
    expect(labels(solid)).toEqual([
      '−2.0',
      '−1.5',
      '−1.0',
      '−0.5',
      '0.0',
      '0.5',
      '1.0',
      '1.5',
      '2.0',
      '2.5',
      '3.0',
    ])
    expect(solid.querySelectorAll('rect')).toHaveLength(values.length - 1)
    expect(solid.querySelector('.title text')?.textContent).toBe('Title [unit]')

    const ticks = createGroup()
    new ColourBar(ticks, colourMap([0, 2, 4, 6, 8, 10]), 400, 20, {
      type: 'linear',
      position: AxisPosition.Top,
      useGradients: true,
      ticks: 6,
    })
    expect(labels(ticks)).toEqual(['0', '2', '4', '6', '8', '10'])
    expect(ticks.querySelectorAll('defs linearGradient')).toHaveLength(5)
  })
})
