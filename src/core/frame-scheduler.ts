export const DirtyLayer = {
  layout: 1,
  axes: 1 << 1,
  grid: 1 << 2,
  marks: 1 << 3,
  overlay: 1 << 4,
  interaction: 1 << 5,
  style: 1 << 6,
} as const

export type FrameCallback = (callback: FrameRequestCallback) => number

export interface FrameScheduler {
  invalidate(layers: number): void
  enqueueEffect(effect: () => void): void
  /**
   * Does the work of the coming frames now, until nothing is left or it keeps coming back. Errors
   * go to `onFlushError` when it is given.
   */
  flush(onFlushError?: (error: unknown) => void): void
  dispose(): void
}

/** Enough for effects that each need the drawing before them, such as labels that avoid others. */
const MAX_FLUSHED_FRAMES = 25

export function createFrameScheduler(
  draw: (layers: number) => void,
  requestFrame: FrameCallback = (callback) => requestAnimationFrame(callback),
  onError: (error: unknown) => void = (error) => console.error('Frame scheduler error:', error),
): FrameScheduler {
  let dirtyLayers = 0
  let framePending = false
  let flushing = false
  let disposed = false
  const effects = new Set<() => void>()

  let reportTo = onError

  function reportError(error: unknown) {
    try {
      reportTo(error)
    } catch (reportingError) {
      console.error('Frame scheduler error handler failed:', reportingError, error)
    }
  }

  const hasWork = () => effects.size > 0 || dirtyLayers !== 0

  function runFrame() {
    flushing = true
    const currentEffects = [...effects]
    effects.clear()
    let nextEffect = 0
    try {
      while (nextEffect < currentEffects.length) {
        const effect = currentEffects[nextEffect]
        nextEffect += 1
        try {
          effect()
        } catch (error) {
          reportError(error)
        }
      }

      const layers = dirtyLayers
      dirtyLayers = 0
      if (layers !== 0) {
        try {
          draw(layers)
        } catch (error) {
          reportError(error)
        }
      }
    } finally {
      for (; nextEffect < currentEffects.length; nextEffect += 1) {
        effects.add(currentEffects[nextEffect])
      }
      flushing = false
      if (hasWork()) schedule()
    }
  }

  function schedule() {
    if (framePending || flushing || disposed) return
    framePending = true
    requestFrame(() => {
      framePending = false
      if (!disposed) runFrame()
    })
  }

  return {
    invalidate(layers) {
      if (disposed) return
      dirtyLayers |= layers
      schedule()
    },
    enqueueEffect(effect) {
      if (disposed) return
      effects.add(effect)
      schedule()
    },
    flush(onFlushError = onError) {
      if (flushing) throw new Error('Cannot flush a frame from within a frame.')
      reportTo = onFlushError
      try {
        for (let frame = 0; frame < MAX_FLUSHED_FRAMES && !disposed && hasWork(); frame += 1) {
          runFrame()
        }
      } finally {
        reportTo = onError
      }
    },
    dispose() {
      disposed = true
      dirtyLayers = 0
      effects.clear()
    },
  }
}
