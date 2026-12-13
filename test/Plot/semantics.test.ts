import { afterEach, describe, expect, test, vi } from 'vite-plus/test'
import {
  angularScale,
  arrows,
  axis,
  band,
  bar,
  colorScale,
  createEnsemble,
  createGrid,
  createPlot,
  createPolarPlot,
  createSeries,
  createTable,
  direction,
  ensemble,
  heatmap,
  histogram,
  legend,
  line,
  linearScale,
  progress,
  radialScale,
  rule,
  series,
  stackedArea,
  text,
  type MarkSemanticOptions,
  type Plot,
  type PlotMark,
} from '../../src/v5.js'
import { resolveMarkIds } from '../../src/plot/marks/mark-ids.js'
import { semanticsOf } from '../../src/plot/semantics.js'

const plots: Plot[] = []
const hosts: HTMLElement[] = []

function host() {
  const node = document.createElement('div')
  node.style.width = '400px'
  node.style.height = '240px'
  document.body.append(node)
  hosts.push(node)
  return node
}

async function frame() {
  await new Promise(requestAnimationFrame)
  await new Promise(requestAnimationFrame)
}

afterEach(() => {
  for (const current of plots.splice(0)) current.destroy()
  for (const element of hosts.splice(0)) element.remove()
})

const meta = {
  pi: {
    locationId: 'H-2001',
    parameterId: 'H.obs',
    qualifierId: ['q1', 'q2'],
    ensembleMemberIndex: 0,
    approvedDate: null,
  },
  dataset: 'knmi/harmonie',
  run: 7,
  flags: [true, false],
}

const markSemantics: MarkSemanticOptions = {
  dataModel: 'timeSeries',
  dataRole: 'observed',
  horizon: 'historical',
  referenceTime: 1_765_000_000_000,
  knowledgeTime: 1_765_000_360_000,
  afterAsOf: false,
  period: { ms: 3_600_000, stamp: 'end', method: 'sum' },
  derivation: { method: 'marshall-palmer', from: ['radar-dbz'], meta: { a: 200, b: 1.6 } },
  grouping: { ensemble: 'ecmwf-eps', statistic: 'p90' },
  meta,
}

/** One mark of every cartesian kind; `semantics` is added when `withSemantics` is set. */
function cartesianMarks(withSemantics: boolean): PlotMark[] {
  const semantics = withSemantics ? { semantics: markSemantics } : {}
  const table = createTable({ x: [0, 1, 2], a: [1, 2, 3], b: [2, 1, 2] })
  return [
    line({ id: 'l', x: 'x', y: 'y', xValues: [0, 1, 2], yValues: [1, 3, 2], ...semantics }),
    series(createSeries({ x: [0, 1, 2], y: [2, 2, 1] }), {
      id: 's',
      label: 'Series',
      x: 'x',
      y: 'y',
      markers: {},
      ...semantics,
    }),
    band({
      id: 'b',
      x: 'x',
      y: 'y',
      xValues: [
        [0, 0],
        [2, 2],
      ],
      yValues: [
        [1, 2],
        [1, 3],
      ],
      ...semantics,
    }),
    bar(table, {
      id: 'bars',
      x: 'x',
      y: 'a',
      scales: { x: 'x', y: 'y' },
      width: 0.3,
      ...semantics,
    }),
    histogram(createTable({ sample: [0.5, 1.5, 1.6] }), {
      id: 'hist',
      x: 'sample',
      scales: { x: 'x', y: 'y' },
      bins: [0, 1, 2],
      ...semantics,
    }),
    heatmap(createGrid({ xEdges: [0, 1, 2], yEdges: [0, 1], values: [0, 2] }), {
      id: 'heat',
      scales: { x: 'x', y: 'y' },
      color: colorScale({ domain: [0, 2], colors: ['black', 'white'] }),
      opacity: 0.2,
      ...semantics,
    }),
    stackedArea(table, {
      id: 'areas',
      label: 'Areas',
      x: 'x',
      scales: { x: 'x', y: 'y' },
      layers: [
        { id: 'a', y: 'a', label: 'A' },
        { id: 'b', y: 'b', label: 'B' },
      ],
      ...semantics,
    }),
    ensemble(
      createEnsemble({
        x: [0, 1, 2],
        members: [
          [1, 2, 3],
          [2, 3, 1],
        ],
      }),
      { id: 'ens', label: 'Ensemble', x: 'x', y: 'y', median: {}, ...semantics },
    ),
    rule({
      id: 'warn',
      label: 'Warning',
      scale: 'y',
      value: 2.5,
      ...(withSemantics
        ? {
            semantics: {
              dataRole: 'derived' as const,
              threshold: {
                label: 'code geel',
                kind: 'warning' as const,
                severity: 2,
                comparison: '>=' as const,
                appliesTo: ['s'],
                validity: { months: [10, 11, 12] },
                meta: { set: 'knmi', key: 'gust-yellow' },
              },
              meta,
            },
          }
        : {}),
    }),
    text({
      id: 't',
      x: 'x',
      y: 'y',
      xValues: [1],
      yValues: [1],
      textValues: ['note'],
      ...semantics,
    }),
    arrows({
      id: 'arr',
      x: 'x',
      y: 'y',
      xValues: [0],
      yValues: [0],
      xEndValues: [1],
      yEndValues: [1],
      ...semantics,
    }),
    direction({
      id: 'dir',
      x: 'x',
      y: 'y',
      xValues: [1],
      yValues: [2],
      directionValues: [45],
      ...semantics,
    }),
  ]
}

function cartesianPlot(withSemantics: boolean) {
  const current = createPlot(host(), {
    id: 'water-level',
    title: 'Semantics',
    scales: {
      x: linearScale({ domain: [0, 2] }),
      y: linearScale({ domain: [0, 4] }),
    },
    directions: { x: 'x' },
    axes: [
      axis('x', {
        id: 'time-axis',
        position: 'bottom',
        label: 'Time',
        ...(withSemantics ? { semantics: { meta } } : {}),
      }),
      axis('y', { position: 'left', label: 'Level' }),
    ],
    marks: cartesianMarks(withSemantics),
    plugins: [legend()],
  })
  plots.push(current)
  return current
}

/** Rendered markup without the per-plot counters used for clip-path and definition ids. */
function markup(current: Plot) {
  const root = current.element.closest('[data-legend-layout]') ?? current.element
  return root.outerHTML.replace(/(id="|url\(#|href="#)([\w-]*?)\d+/g, '$1$2#')
}

describe('generated mark ids (#291)', () => {
  test('are kind and position based, and keep app ids', () => {
    const marks = [
      line({ x: 'x', y: 'y', xValues: [], yValues: [] }),
      rule({ id: 'app', scale: 'y', value: 1 }),
      line({ id: 'named', x: 'x', y: 'y', xValues: [], yValues: [] }),
      line({ x: 'x', y: 'y', xValues: [], yValues: [] }),
      rule({ scale: 'y', value: 2 }),
    ]
    expect([...resolveMarkIds(marks).values()]).toEqual([
      { id: 'line-1', origin: 'generated' },
      { id: 'app', origin: 'app' },
      { id: 'named', origin: 'app' },
      { id: 'line-3', origin: 'generated' },
      { id: 'rule-2', origin: 'generated' },
    ])
  })

  test('never collide with an app id', () => {
    const marks = [
      line({ id: 'line-2', x: 'x', y: 'y', xValues: [], yValues: [] }),
      line({ x: 'x', y: 'y', xValues: [], yValues: [] }),
    ]
    expect([...resolveMarkIds(marks).values()].map(({ id }) => id)).toEqual(['line-2', 'line-2~2'])
  })

  const unnamedConfig = () => ({
    scales: { x: linearScale(), y: linearScale() },
    directions: { x: 'x' } as const,
    marks: [
      series(createSeries({ x: [0, 1], y: [1, 2] }), { x: 'x', y: 'y' }),
      series(createSeries({ x: [0, 1], y: [2, 1] }), { label: 'Second', x: 'x', y: 'y' }),
      stackedArea(createTable({ x: [0, 1], a: [1, 2], b: [2, 3] }), {
        x: 'x',
        scales: { x: 'x', y: 'y' },
        layers: [
          { id: 'a', y: 'a', label: 'A' },
          { id: 'b', y: 'b', label: 'B' },
        ],
      }),
    ],
  })

  function entryIds(current: Plot) {
    const ids: string[] = []
    const collect = (entries: ReturnType<Plot['legend']['entries']['get']>) => {
      for (const entry of entries) {
        ids.push(`${entry.id} ${entry.label}`)
        collect(entry.children)
      }
    }
    collect(current.legend.entries.get())
    return ids
  }

  test('are the same after setConfig with recreated mark handles', () => {
    const current = createPlot(host(), unnamedConfig())
    plots.push(current)
    const before = entryIds(current)
    expect(before).toEqual([
      'series-1 Mark 1',
      'series-2 Second',
      'stackedArea-1::layer:a A',
      'stackedArea-1::layer:b B',
    ])
    current.setConfig(unnamedConfig())
    expect(entryIds(current)).toEqual(before)
    current.setConfig(unnamedConfig())
    expect(entryIds(current)).toEqual(before)
  })

  test('are the same after a reload (a new plot with the same configuration)', () => {
    const first = createPlot(host(), unnamedConfig())
    plots.push(first)
    const expected = entryIds(first)
    first.destroy()
    const second = createPlot(host(), unnamedConfig())
    plots.push(second)
    expect(entryIds(second)).toEqual(expected)
  })

  test('legend commands address generated ids', () => {
    const current = createPlot(host(), unnamedConfig())
    plots.push(current)
    current.legend.setVisible('series-2', false)
    expect(current.legend.entries.get()[1].visibility).toBe('hidden')
    current.legend.setVisible('stackedArea-1::layer:b', false)
    expect(current.legend.entries.get()[3].visibility).toBe('hidden')
  })
})

describe('plot id (#291)', () => {
  test('is an optional, validated option the library never generates', () => {
    const named = createPlot(host(), { id: 'meteogram/wind' })
    plots.push(named)
    expect(named.options.get().resolved.id).toBe('meteogram/wind')
    const unnamed = createPlot(host(), {})
    plots.push(unnamed)
    expect(unnamed.options.get().resolved.id).toBeUndefined()
    expect(() => createPlot(host(), { id: '' })).toThrow('plot.id must be a non-empty string.')
  })

  test('stays changeable through update() and setConfig()', () => {
    const current = createPlot(host(), { id: 'wind' })
    plots.push(current)
    const id = () => current.options.get().resolved.id
    current.update({ id: 'wind/strip' })
    expect(id()).toBe('wind/strip')
    expect(() => current.update({ id: '' })).toThrow('plot.id must be a non-empty string.')
    expect(id()).toBe('wind/strip')
    expect(() => current.update({ id: 5 as never })).toThrow('plot.id must be a non-empty string.')
    expect(id()).toBe('wind/strip')
    current.update({ id: undefined })
    expect(id()).toBeUndefined()
    current.update({ id: 'wind' })
    current.setConfig({})
    expect(id()).toBeUndefined()
  })
})

describe('semantics and meta passthrough (#291)', () => {
  test('every mark kind carries its semantics unchanged, as a frozen copy', () => {
    for (const mark of cartesianMarks(true)) {
      const carried = semanticsOf(mark)
      if (mark.id === 'warn') {
        expect(carried).toMatchObject({
          dataRole: 'derived',
          threshold: { severity: 2, kind: 'warning', meta: { set: 'knmi', key: 'gust-yellow' } },
          meta,
        })
      } else {
        expect(carried).toEqual(markSemantics)
      }
      expect(JSON.parse(JSON.stringify(carried))).toEqual(carried)
      expect(Object.isFrozen(carried)).toBe(true)
      expect(Object.isFrozen((carried as MarkSemanticOptions).meta!.pi)).toBe(true)
    }
    const polar = progress({ x: 'a', y: 'r', xValues: [[0, 1]], yValues: [1], semantics: { meta } })
    expect(semanticsOf(polar)).toEqual({ meta })
  })

  test('carries grouping by memberIndex and derivation', () => {
    const member = line({
      x: 'x',
      y: 'y',
      xValues: [],
      yValues: [],
      semantics: {
        dataRole: 'derived',
        grouping: { ensemble: 'ecmwf-eps', memberIndex: 0 },
        derivation: { method: 'rating-curve' },
      },
    })
    expect(semanticsOf(member)).toEqual({
      dataRole: 'derived',
      grouping: { ensemble: 'ecmwf-eps', memberIndex: 0 },
      derivation: { method: 'rating-curve' },
    })
  })

  test('meta is fully opaque: __proto__, constructor and prototype are kept as data', () => {
    const meta = JSON.parse(
      '{"__proto__": {"polluted": true}, "constructor": "pi", "prototype": [1], "nested": {"__proto__": 2}}',
    ) as Record<string, unknown>
    const mark = line({ x: 'x', y: 'y', xValues: [], yValues: [], semantics: { meta } as never })
    const carried = semanticsOf(mark)!.meta! as Record<string, unknown>
    expect(Object.getPrototypeOf(carried)).toBe(Object.prototype)
    expect(Object.keys(carried)).toEqual(['__proto__', 'constructor', 'prototype', 'nested'])
    expect(Object.getOwnPropertyDescriptor(carried, '__proto__')?.value).toEqual({ polluted: true })
    expect(carried.constructor).toBe('pi')
    expect(JSON.stringify(carried)).toBe(JSON.stringify(meta))
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
    const axisHandle = axis('y', { semantics: { meta } as never })
    expect(JSON.stringify(semanticsOf(axisHandle)!.meta)).toBe(JSON.stringify(meta))
  })

  test('copies the input, so later changes by the app do not leak in', () => {
    const input = { meta: { run: 1, tags: ['a'] } }
    const mark = line({ x: 'x', y: 'y', xValues: [], yValues: [], semantics: input })
    input.meta.run = 2
    input.meta.tags.push('b')
    expect(semanticsOf(mark)).toEqual({ meta: { run: 1, tags: ['a'] } })
  })

  test('marks without semantics carry none', () => {
    for (const mark of cartesianMarks(false)) expect(semanticsOf(mark)).toBeUndefined()
  })

  test('update() replaces semantics as a whole and leaves them alone when not named', () => {
    const mark = series(createSeries({ x: [0], y: [0] }), {
      x: 'x',
      y: 'y',
      semantics: { dataRole: 'forecast', meta: { run: 1, model: 'a' } },
    })
    mark.update({ label: 'Forecast' })
    expect(semanticsOf(mark)).toEqual({ dataRole: 'forecast', meta: { run: 1, model: 'a' } })
    mark.update({ semantics: { meta: { run: 2 } } })
    expect(semanticsOf(mark)).toEqual({ meta: { run: 2 } })
    mark.update({ semantics: undefined })
    expect(semanticsOf(mark)).toBeUndefined()
    expect(mark.options.get().resolved).not.toHaveProperty('semantics')
  })

  test('invalid semantics leave the handle unchanged', () => {
    const mark = series(createSeries({ x: [0], y: [0] }), {
      x: 'x',
      y: 'y',
      semantics: { meta: { run: 1 } },
    })
    expect(() => mark.update({ label: 'New', semantics: { dataRole: 'guess' as never } })).toThrow(
      'series.semantics.dataRole must be observed, simulated, forecast or derived.',
    )
    expect(mark.options.get().resolved.label).toBe('')
    expect(semanticsOf(mark)).toEqual({ meta: { run: 1 } })
  })

  test('axes carry opaque meta', () => {
    const handle = axis('y', { id: 'level', semantics: { meta: { datum: 'NAP' } } })
    expect(semanticsOf(handle)).toEqual({ meta: { datum: 'NAP' } })
    handle.update({ semantics: { meta: { datum: 'LAT' } } })
    expect(semanticsOf(handle)).toEqual({ meta: { datum: 'LAT' } })
    expect(handle.options.get().resolved).not.toHaveProperty('semantics')
    expect(() => axis('y', { semantics: { dataRole: 'observed' } as never })).toThrow(
      'Unknown option "axis.semantics.dataRole".',
    )
  })

  test('rejects values that are not JSON or not in the vocabulary', () => {
    const make = (semantics: unknown) =>
      line({ x: 'x', y: 'y', xValues: [], yValues: [], semantics: semantics as never })
    const circular: Record<string, unknown> = {}
    circular.self = circular
    expect(() => make({ meta: { at: new Date(0) } })).toThrow('line.semantics.meta.at')
    expect(() => make({ meta: { f: () => 1 } })).toThrow('JSON values only')
    expect(() => make({ meta: { n: Number.NaN } })).toThrow('line.semantics.meta.n')
    expect(() => make({ meta: circular })).toThrow('circular')
    expect(() => make({ meta: [] })).toThrow('line.semantics.meta must be a plain object.')
    expect(() => make({ dataRole: 'model' })).toThrow('line.semantics.dataRole')
    expect(() => make({ horizon: 'future' })).toThrow('line.semantics.horizon')
    expect(() => make({ colour: 'red' })).toThrow('Unknown option "line.semantics.colour".')
    expect(() => make({ grouping: { ensemble: 'eps' } })).toThrow('either memberIndex or statistic')
    expect(() => make({ grouping: { ensemble: 'eps', memberIndex: -1 } })).toThrow(
      'line.semantics.grouping.memberIndex must be a nonnegative integer',
    )
    expect(() => make({ grouping: { ensemble: 'eps', member: 1 } })).toThrow(
      'Unknown option "line.semantics.grouping.member".',
    )
    expect(() => make({ derivation: { from: ['a'] } })).toThrow(
      'line.semantics.derivation.method must be a non-empty string.',
    )
    expect(() => make({ derivation: { method: 'z-r', from: 'radar' } })).toThrow(
      'line.semantics.derivation.from must be an array of entity ids.',
    )
    expect(() => make({ derivation: { method: 'z-r', how: 'fast' } })).toThrow(
      'Unknown option "line.semantics.derivation.how".',
    )
    expect(() => make({ period: { ms: 0, stamp: 'end', method: 'sum' } })).toThrow(
      'line.semantics.period.ms must be positive.',
    )
    expect(() => make({ threshold: { label: 'x', comparison: '>' } })).toThrow(
      'Unknown option "line.semantics.threshold".',
    )
  })

  test('validates rule thresholds and references', () => {
    const make = (semantics: unknown) =>
      rule({ scale: 'y', value: 1, semantics: semantics as never })
    expect(semanticsOf(make({ threshold: { label: 'high', severity: 1 } }))).toEqual({
      threshold: { label: 'high', severity: 1 },
    })
    expect(() => make({ threshold: { label: 'high', comparison: '=' } })).toThrow(
      'rule.semantics.threshold.comparison must be',
    )
    expect(() => make({ threshold: { label: 'high', comparison: '>', kind: 'alarm' } })).toThrow(
      'rule.semantics.threshold.kind must be warning or class.',
    )
    expect(() =>
      make({ threshold: { label: 'high', comparison: '>', validity: { months: [13] } } }),
    ).toThrow('months 1–12')
    expect(() =>
      make({
        threshold: { label: 'high', comparison: '>' },
        reference: { label: 'LAT', kind: 'datum' },
      }),
    ).toThrow('threshold or reference, not both')
    const reference = make({ reference: { label: 'LAT', kind: 'datum', meta: { place: 'Vlis' } } })
    expect(semanticsOf(reference)).toEqual({
      reference: { label: 'LAT', kind: 'datum', meta: { place: 'Vlis' } },
    })
  })
})

describe('renderers ignore semantics (#291)', () => {
  test('a plot renders the same markup with and without semantics', async () => {
    const plain = cartesianPlot(false)
    const annotated = cartesianPlot(true)
    await frame()
    expect(plain.element.querySelectorAll('[data-mark-id]').length).toBeGreaterThan(10)
    expect(markup(annotated)).toBe(markup(plain))
  })

  test('a polar plot renders the same markup with and without semantics', async () => {
    const make = (withSemantics: boolean) => {
      const current = createPolarPlot(host(), {
        scales: { a: angularScale({ domain: [0, 100] }), r: radialScale({ domain: [0, 2] }) },
        marks: [
          progress({
            id: 'p',
            x: 'a',
            y: 'r',
            xValues: [[0, 40]],
            yValues: [1],
            ...(withSemantics ? { semantics: markSemantics } : {}),
          }),
        ],
      })
      plots.push(current)
      return current
    }
    const plain = make(false)
    const annotated = make(true)
    await frame()
    expect(markup(annotated)).toBe(markup(plain))
  })

  test('changing semantics on handles does not touch the DOM', async () => {
    const current = cartesianPlot(true)
    // Let the legend layout settle first.
    await frame()
    await frame()
    await frame()
    const root = current.element.closest('[data-legend-layout]') ?? current.element
    const before = markup(current)
    const mutations: string[] = []
    const observer = new MutationObserver((records) => {
      for (const record of records) mutations.push(`${record.type} ${record.attributeName}`)
    })
    observer.observe(root, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    })
    const { marks, axes } = current.options.get().resolved
    const changed = { dataRole: 'forecast', meta: { changed: true } } as const
    let updated = 0
    for (const mark of marks) {
      if (!('update' in mark)) continue
      mark.update({ semantics: changed })
      expect(semanticsOf(mark)).toEqual(changed)
      updated += 1
    }
    axes[0].update({ semantics: { meta: { changed: true } } })
    await frame()
    observer.disconnect()
    expect(updated).toBe(7)
    expect(mutations).toEqual([])
    expect(markup(current)).toBe(before)
  })

  test('a semantics-only band.update() schedules no frame', async () => {
    const mark = band({
      id: 'range',
      x: 'x',
      y: 'y',
      xValues: [
        [0, 0],
        [1, 1],
      ],
      yValues: [
        [1, 2],
        [1, 3],
      ],
    })
    const current = createPlot(host(), {
      scales: { x: linearScale({ domain: [0, 1] }), y: linearScale({ domain: [0, 4] }) },
      directions: { x: 'x' },
      marks: [mark],
    })
    plots.push(current)
    await frame()
    await frame()
    const frames = vi.spyOn(window, 'requestAnimationFrame')
    try {
      mark.update({ semantics: { dataRole: 'derived', meta: { changed: true } } })
      await Promise.resolve()
      await Promise.resolve()
      expect(frames).not.toHaveBeenCalled()
      expect(semanticsOf(mark)).toEqual({ dataRole: 'derived', meta: { changed: true } })
      // A drawn change does schedule one, so the spy can see frames.
      mark.update({ fill: 'red' })
      await Promise.resolve()
      expect(frames).toHaveBeenCalled()
    } finally {
      frames.mockRestore()
    }
  })

  test('no module outside the semantics module reads carried semantics', () => {
    const sources = import.meta.glob<string>('../../src/**/*.ts', {
      query: '?raw',
      import: 'default',
      eager: true,
    })
    const readers = Object.entries(sources)
      .filter(([path]) => !path.endsWith('/plot/semantics.ts'))
      .filter(([, source]) => /\bsemanticsOf\b/.test(source))
      .map(([path]) => path)
    expect(Object.keys(sources).length).toBeGreaterThan(50)
    // #293's describe()/snapshot() will be the first reader; renderers never are.
    expect(readers).toEqual([])
  })
})
