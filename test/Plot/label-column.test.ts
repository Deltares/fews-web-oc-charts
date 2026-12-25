import { describe, expect, test } from 'vite-plus/test'
import { columnTops } from '../../src/plot/plugins/cross-section-select/label-column.js'

const labels = (...targets: number[]) =>
  targets.map((target) => ({ left: 0, width: 30, height: 10, target }))
const range = (height: number) => [0, 100 - height] as const
const box = (y: number, height: number, x = 0) => ({ x, y, width: 30, height })

describe('columnTops', () => {
  test('leaves labels that fit at their points', () => {
    expect(columnTops(labels(5, 40, 90), range, [], 2)).toEqual([5, 40, 90])
    expect(columnTops([], range, [], 2)).toEqual([])
  })

  test('moves close labels as little as possible, the first of two not at all', () => {
    expect(columnTops(labels(40, 41), range, [], 2)).toEqual([40, 52])
    expect(columnTops(labels(40, 41, 42), range, [], 2)).toEqual([29, 41, 53])
    expect(columnTops(labels(88, 89, 90), range, [], 2)).toEqual([66, 78, 90])
  })

  test('keeps the order around a box', () => {
    // The second label is nearest to the place above the box, where the first one is.
    expect(columnTops(labels(28, 29), range, [[box(40, 20)]], 2)).toEqual([16, 28])
    expect(columnTops(labels(45, 46), range, [[box(40, 20)]], 2)).toEqual([28, 62])
    expect(columnTops(labels(45), range, [[box(40, 20, 50)]], 2)).toEqual([45])
  })

  test('gives up boxes, and then the distance, when not all labels fit', () => {
    const full = labels(...Array.from({ length: 8 }, () => 0))
    const tops = columnTops(full, range, [[box(0, 90)], [box(0, 5)]], 2)
    expect(tops[0]).toBe(0)
    expect(tops[7]).toBe(84)
    expect(columnTops(labels(0, 0), range, [[box(0, 90)], [box(0, 5)]], 2)).toEqual([7, 19])
    const crowded = columnTops(labels(...Array.from({ length: 11 }, () => 50)), range, [], 2)
    expect(crowded).toEqual([0, 9, 18, 27, 36, 45, 54, 63, 72, 81, 90])
  })
})
