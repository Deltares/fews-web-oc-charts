import { expect, test } from 'vite-plus/test'
import { frozenScale, registerScaleExtents, scaleStatus } from '../../src/scales/scale.js'
import { angularScale, bandScale, linearScale, timeScale } from '../../src/v5.js'

test('a frozen scale keeps the domain that its original had', () => {
  const scale = linearScale({ nice: true, padding: 0.1, includeZero: true, reverse: true })
  registerScaleExtents(scale, () => [3, 97])
  const domain = scale.domain.get()
  const copy = frozenScale(scale)
  expect(copy.domain.get()).toEqual(domain)
  expect(copy.options.get().resolved.reverse).toBe(true)
  scale.update({ domain: [1, 2] })
  expect(copy.domain.get()).toEqual(domain)
})

test('a frozen scale keeps what does not change the domain', () => {
  const time = timeScale({ domain: [0, 10], timeZone: 'Europe/Amsterdam', locale: 'nl-NL' })
  expect(frozenScale(time).options.get().resolved).toMatchObject({
    timeZone: 'Europe/Amsterdam',
    locale: 'nl-NL',
  })
  const band = frozenScale(bandScale({ domain: ['a', 'b'], padding: 0.2, paddingInner: 0.4 }))
  expect(band.domain.get()).toEqual(['a', 'b'])
  expect(band.options.get().resolved).toMatchObject({ padding: 0.2, paddingInner: 0.4 })
  const angular = frozenScale(angularScale({ direction: 'anticlockwise', intercept: 1 }))
  expect(angular.options.get().resolved).toMatchObject({ direction: 'anticlockwise', intercept: 1 })
})

test('a live window stands still, and a scale without data stays without', () => {
  const live = timeScale({ follow: { window: 100 } })
  registerScaleExtents(live, () => [0, 1000])
  const copy = frozenScale(live)
  expect(copy.domain.get()).toEqual([900, 1000])
  expect(copy.following.get()).toBe(false)
  expect(scaleStatus(frozenScale(linearScale())).empty.get()).toBe(true)
  expect(scaleStatus(frozenScale(linearScale({ domain: [0, 1] }))).empty.get()).toBe(false)
})
