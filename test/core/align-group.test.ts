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

test('keeps the last positive-width bounds on width 0, ignores members without a width and validates inputs', () => {
  const group = alignGroup()
  const first = connectAlignGroup(group)
  const second = connectAlignGroup(group)
  try {
    first.report(0, 10, 20)
    expect(group.bounds.get()).toBeUndefined()
    const initialVersion = group.bounds.version
    expect(() => first.report(NaN, 10, 20)).toThrow()
    expect(() => first.report(100, -1, 20)).toThrow()
    expect(group.bounds.version).toBe(initialVersion)

    first.report(500, 40, 20)
    second.report(500, 80, 30)
    expect(group.bounds.get()).toEqual({ left: 80, right: 470 })
    const alignedVersion = group.bounds.version

    // Losing width keeps the last positive-width layout so visible peers do not jump or collapse.
    second.report(0, 80, 30)
    expect(group.bounds.get()).toEqual({ left: 80, right: 470 })
    expect(group.bounds.version).toBe(alignedVersion)

    second.report(500, 90, 30)
    expect(group.bounds.get()).toEqual({ left: 90, right: 470 })

    second.dispose()
    expect(group.bounds.get()).toEqual({ left: 40, right: 480 })

    first.report(20, 15, 15)
    expect(group.bounds.get()).toEqual({ left: 15, right: 15 })
  } finally {
    first.dispose()
    second.dispose()
  }
})

test('a new width moves the right boundary with the last reported margins', () => {
  const group = alignGroup()
  const first = connectAlignGroup(group)
  const second = connectAlignGroup(group)
  // Without margins there is nothing to align yet.
  first.resize(390)
  expect(group.bounds.get()).toBeUndefined()

  first.report(390, 40, 20)
  second.report(390, 80, 30)
  first.resize(844)
  second.resize(844)
  expect(group.bounds.get()).toEqual({ left: 80, right: 814 })
  const version = group.bounds.version
  second.report(844, 80, 30)
  expect(group.bounds.version).toBe(version)

  first.resize(390)
  second.resize(390)
  expect(group.bounds.get()).toEqual({ left: 80, right: 360 })
  expect(() => second.resize(NaN)).toThrow()

  second.dispose()
  expect(group.bounds.get()).toEqual({ left: 40, right: 370 })
  expect(() => second.resize(500)).toThrow(/disposed/)
  first.dispose()
})

test('a member without a width keeps its margins and does not hold back wider members', () => {
  const group = alignGroup()
  const first = connectAlignGroup(group)
  const second = connectAlignGroup(group)
  first.report(390, 40, 20)
  second.report(390, 80, 30)
  const version = group.bounds.version
  second.resize(0)
  expect(group.bounds.version).toBe(version)

  // The order of hiding one member and widening the other does not matter.
  first.resize(844)
  expect(group.bounds.get()).toEqual({ left: 80, right: 814 })
  second.resize(390)
  expect(group.bounds.get()).toEqual({ left: 80, right: 360 })
  second.resize(0)
  expect(group.bounds.get()).toEqual({ left: 80, right: 814 })

  // A hidden member that was wider never makes the others smaller.
  second.resize(844)
  first.resize(400)
  expect(group.bounds.get()).toEqual({ left: 80, right: 380 })
  second.resize(0)
  expect(group.bounds.get()).toEqual({ left: 80, right: 380 })

  first.resize(0)
  expect(group.bounds.get()).toEqual({ left: 80, right: 380 })
  first.dispose()
  second.dispose()
})
