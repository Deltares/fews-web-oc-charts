import { describe, expect, test } from 'vite-plus/test'
import { sampleRows, type TimeRows } from '../../src/plot/interaction/time-sampling.js'

function rows(xs: readonly number[], ys: readonly (number | null)[], span?: TimeRows['span']) {
  return {
    length: xs.length,
    xAt: (index: number) => xs[index],
    valid: (index: number) => ys[index] !== null,
    span,
  } satisfies TimeRows
}

const at = (time: number, series: TimeRows, precision?: number) => {
  const { state, index } = sampleRows(time, series, precision)
  return index === undefined ? state : index
}

describe('sampleRows', () => {
  const hourly = rows([0, 60, 120, 180], [1, 2, 3, 4])

  test('takes the nearest sample between the first and last value', () => {
    expect(at(0, hourly)).toBe(0)
    expect(at(29, hourly)).toBe(0)
    expect(at(31, hourly)).toBe(1)
    expect(at(180, hourly)).toBe(3)
  })

  test('has no value before the first and after the last one', () => {
    expect(sampleRows(181, hourly)).toEqual({
      state: 'ended',
      index: undefined,
      last: 3,
      next: undefined,
    })
    expect(sampleRows(-1, hourly)).toEqual({
      state: 'notStarted',
      index: undefined,
      last: undefined,
      next: 0,
    })
  })

  test('accepts a sample within the pointer precision only', () => {
    expect(at(181, hourly, 1)).toBe(3)
    expect(at(182, hourly, 1)).toBe('ended')
    expect(at(-1, hourly, 1)).toBe(0)
  })

  test('reaches a little beyond the first and last value, at most half a step', () => {
    const reach = (time: number, series: TimeRows) => {
      const { state, index } = sampleRows(time, series, 0, 10)
      return index ?? state
    }
    expect(reach(189, hourly)).toBe(3)
    expect(reach(191, hourly)).toBe('ended')
    expect(reach(-9, hourly)).toBe(0)
    expect(reach(-11, hourly)).toBe('notStarted')
    const dense = rows([0, 4, 8], [1, 2, 3])
    expect(reach(10, dense)).toBe(2)
    expect(reach(11, dense)).toBe('ended')
    expect(reach(-3, dense)).toBe('notStarted')
    // The step also counts when the next row has no value, or the last time comes twice.
    expect(reach(11, rows([0, 4, 8, 12], [1, 2, 3, null]))).toBe('ended')
    expect(reach(11, rows([0, 4, 8, 8], [1, 2, null, 3]))).toBe('ended')
    const lone = rows([50], [1])
    expect(reach(41, lone)).toBe(0)
    expect(reach(59, lone)).toBe(0)
    expect(reach(61, lone)).toBe('ended')
  })

  test('finds the value of a time that comes more than once', () => {
    const later = rows([1, 2, 2, 3], [1, null, 2, 3])
    const earlier = rows([1, 2, 2, 3], [1, 2, null, 3])
    for (const time of [1.6, 1.9, 2, 2.1, 2.4]) {
      expect(at(time, later)).toBe(2)
      expect(at(time, earlier)).toBe(1)
    }
    expect(at(1.6, rows([1, 2, 2, 3], [1, null, null, 3]))).toBe('gap')
  })

  test('ignores missing values at the ends', () => {
    const series = rows([0, 60, 120, 180, 240], [null, 1, 2, null, null])
    expect(sampleRows(130, series)).toMatchObject({ state: 'ended', last: 2 })
    expect(sampleRows(50, series)).toMatchObject({ state: 'notStarted', next: 1 })
  })

  test('has a gap around rows without a value', () => {
    const series = rows([0, 60, 120, 180], [1, null, null, 4])
    expect(at(20, series)).toBe(0)
    expect(at(60, series)).toBe('gap')
    expect(sampleRows(100, series)).toMatchObject({ state: 'gap', last: 0, next: 3 })
    expect(at(160, series)).toBe(3)
  })

  test('has the same gap where the rows themselves are missing', () => {
    const series = rows([0, 60, 120, 180, 480, 540, 600], [1, 2, 3, 4, 5, 6, 7])
    expect(at(205, series)).toBe(3)
    expect(at(215, series)).toBe('gap')
    expect(at(330, series)).toBe('gap')
    expect(at(445, series)).toBe('gap')
    expect(at(455, series)).toBe(4)
  })

  test('uses the neighbouring samples of a series without a fixed step', () => {
    const series = rows([0, 7, 100, 130, 400, 410], [1, 2, 3, 4, 5, 6])
    expect(at(50, series)).toBe(1)
    expect(at(60, series)).toBe(2)
    expect(at(200, series)).toBe(3)
    expect(at(300, series)).toBe(4)
  })

  test('covers the time over which a bar or step is drawn', () => {
    const xs = [0, 60, 120]
    const after = rows(xs, [1, null, 3], (index) => [xs[index], xs[index] + 60])
    expect(at(55, after)).toBe(0)
    expect(at(65, after)).toBe('gap')
    expect(at(175, after)).toBe(2)
    expect(at(185, after)).toBe('ended')
    expect(at(-1, after)).toBe('notStarted')
  })

  test('handles series with one value, no values and no rows', () => {
    expect(at(5, rows([5], [1]))).toBe(0)
    expect(at(6, rows([5], [1]))).toBe('ended')
    expect(at(5, rows([0, 10], [null, null]))).toBe('gap')
    expect(sampleRows(5, rows([], []))).toEqual({
      state: 'gap',
      index: undefined,
      last: undefined,
      next: undefined,
    })
  })
})
