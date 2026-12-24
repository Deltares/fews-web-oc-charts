import { expect, test } from 'vite-plus/test'
import { alignGroup } from '../../src/index.js'
import { connectAlignGroup } from '../../src/layout/align-group.js'

test('aligns natural bounds, handles different widths and shrinks after changes or removal', () => {
  const group = alignGroup()
  const first = connectAlignGroup(group)
  const second = connectAlignGroup(group)
  expect(group.bounds.get()).toBeUndefined()
  first.report(500, 40, 20)
  second.report(600, 80, 50)
  expect(group.bounds.get()).toEqual({ left: 80, right: 480 })
  const version = group.bounds.version
  first.report(500, 40, 20)
  second.report(600, 80, 50)
  expect(group.bounds.version).toBe(version)
  second.report(400, 30, 50)
  expect(group.bounds.get()).toEqual({ left: 40, right: 350 })
  second.dispose()
  expect(group.bounds.get()).toEqual({ left: 40, right: 480 })
  first.dispose()
  expect(group.bounds.get()).toBeUndefined()
  first.dispose()
  expect(() => first.report(500, 40, 20)).toThrow(/disposed/)
})

test('ignores zero-width members until they have a width, validates inputs and supports empty plot areas', () => {
  const group = alignGroup()
  const first = connectAlignGroup(group)
  const second = connectAlignGroup(group)
  try {
    first.report(0, 10, 20)
    expect(group.bounds.get()).toBeUndefined()
    const version = group.bounds.version
    expect(() => first.report(NaN, 10, 20)).toThrow()
    expect(() => first.report(100, -1, 20)).toThrow()
    expect(group.bounds.version).toBe(version)

    first.report(500, 40, 20)
    second.report(500, 80, 30)
    expect(group.bounds.get()).toEqual({ left: 80, right: 470 })

    second.report(0, 80, 30)
    expect(group.bounds.get()).toEqual({ left: 40, right: 480 })

    second.report(500, 80, 30)
    expect(group.bounds.get()).toEqual({ left: 80, right: 470 })

    second.dispose()
    first.report(20, 15, 15)
    expect(group.bounds.get()).toEqual({ left: 15, right: 15 })
  } finally {
    first.dispose()
    second.dispose()
  }
})
