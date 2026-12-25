import { expect, test, vi } from 'vite-plus/test'
import { createFrameScheduler, DirtyLayer } from '../../src/core/frame-scheduler.js'

const setup = (draw = vi.fn<(layers: number) => void>()) => {
  const requested: FrameRequestCallback[] = []
  const errors: unknown[] = []
  const scheduler = createFrameScheduler(
    draw,
    (callback) => requested.push(callback),
    (error) => errors.push(error),
  )
  return { draw, requested, errors, scheduler }
}

test('flush does the work of the coming frames in order', () => {
  const { draw, requested, scheduler } = setup()
  const order: string[] = []
  draw.mockImplementation(() => order.push('draw'))
  scheduler.enqueueEffect(() => {
    order.push('first')
    scheduler.invalidate(DirtyLayer.marks)
    scheduler.enqueueEffect(() => order.push('second'))
  })
  scheduler.flush()
  expect(order).toEqual(['first', 'draw', 'second'])
  // The frame that was requested before has nothing left to do.
  for (const callback of requested) callback(0)
  expect(order).toHaveLength(3)
})

test('flush stops when work keeps coming back, and leaves it for the next frame', () => {
  const { requested, scheduler } = setup()
  const effect = vi.fn(() => scheduler.enqueueEffect(effect))
  effect()
  effect.mockClear()
  scheduler.flush()
  expect(effect).toHaveBeenCalledTimes(25)
  effect.mockClear()
  requested.at(-1)!(0)
  expect(effect).toHaveBeenCalledTimes(1)
})

test('flush reports its own errors and cannot be nested', () => {
  const { errors, scheduler } = setup()
  const own: unknown[] = []
  scheduler.enqueueEffect(() => scheduler.flush())
  scheduler.flush((error) => own.push(error))
  expect(own).toEqual([new Error('Cannot flush a frame from within a frame.')])
  expect(errors).toEqual([])
  scheduler.enqueueEffect(() => {
    throw new Error('later')
  })
  scheduler.flush()
  expect(errors).toEqual([new Error('later')])
})
