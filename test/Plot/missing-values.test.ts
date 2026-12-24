import { describe, expect, test } from 'vite-plus/test'
import {
  localStep,
  nearbySample,
} from '../../src/plot/plugins/cross-section-select/missing-values.js'

function sample(xs: number[], value: number, ys: number[] = xs.map(() => 1), tolerance?: number) {
  const points = {
    length: xs.length,
    xAt: (index: number) => xs[index],
    yAt: (index: number) => ys[index],
  }
  const found = xs.findIndex((x) => x >= value)
  const low = found < 0 ? xs.length : found
  const { current, last } = nearbySample(value, low, points, tolerance)
  return {
    step: localStep(low, points),
    current: current === undefined ? undefined : xs[current],
    last: last === undefined ? undefined : xs[last],
  }
}

describe('nearby samples', () => {
  test('takes the point at or after the selection within one step', () => {
    expect(sample([0, 1, 2, 3], 1.4)).toMatchObject({ step: 1, current: 2, last: undefined })
    expect(sample([0, 1, 2, 3], 2)).toMatchObject({ current: 2 })
  })

  test('keeps the last value current for less than one step after the end', () => {
    expect(sample([0, 1, 2, 3], 3.9)).toMatchObject({ current: 3, last: 3 })
    expect(sample([0, 1, 2, 3], 4)).toMatchObject({ current: undefined, last: 3 })
  })

  test('has nothing before the step that leads to the first point', () => {
    expect(sample([5, 6, 7], 4.5)).toMatchObject({ current: 5 })
    expect(sample([5, 6, 7], 2)).toEqual({ step: 1, current: undefined, last: undefined })
  })

  test('recognizes missing rows in a regular series as a gap', () => {
    const xs = [0, 1, 2, 3, 13, 14, 15, 16]
    expect(sample(xs, 8)).toEqual({ step: 1, current: undefined, last: undefined })
    expect(sample(xs, 3.5)).toMatchObject({ current: 3 })
    // One missing row, and a second gap nearby.
    expect(sample([0, 1, 2, 4, 5, 6], 3)).toMatchObject({ step: 1, current: undefined })
    expect(sample([0, 1, 11, 12, 13, 23, 24, 25], 18)).toMatchObject({ current: undefined })
  })

  test('treats a missing value as a gap, also exactly on the selection', () => {
    expect(sample([0, 1, 2, 3], 2, [1, 1, NaN, 1])).toMatchObject({ step: 1, current: undefined })
    expect(sample([0, 1, 2, 3, 4], 3, [1, 1, NaN, NaN, NaN])).toMatchObject({
      current: undefined,
      last: 1,
    })
  })

  test('follows a change of the time step, and an irregular series', () => {
    const changing = [0, 1, 2, 3, 4, 10, 16, 22, 28]
    expect(sample(changing, 7)).toMatchObject({ step: 6, current: 10 })
    expect(sample(changing, 2.5)).toMatchObject({ step: 1, current: 3 })
    expect(sample(changing, 33)).toMatchObject({ current: 28 })
    const irregular = [0, 2, 5, 12, 13, 17]
    for (let x = 0; x <= 17; x += 0.5) expect(sample(irregular, x).current).toBeDefined()
  })

  test('uses an inclusive explicit tolerance, and copes with short series', () => {
    expect(sample([0, 1, 2], 5, undefined, 3)).toMatchObject({ current: 2 })
    expect(sample([0, 1, 2], 5.1, undefined, 3)).toMatchObject({ current: undefined, last: 2 })
    expect(sample([0, 1, 2], 1.5, undefined, 0)).toMatchObject({ current: undefined })
    expect(sample([4], 4)).toMatchObject({ current: 4 })
    expect(sample([4], 5)).toMatchObject({ current: undefined, last: 4 })
    expect(sample([], 5)).toEqual({ step: 0, current: undefined, last: undefined })
  })
})
