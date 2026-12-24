import type { ScaleKind } from '../../scales/scale.js'
import type { PlotContext, PluginValidationContext } from './plugin-definition.js'

export interface TimeScaleContext {
  readonly names: readonly string[]
  scaleKind(name: string): ScaleKind | undefined
  direction(this: void, name: string): string
}

/** The time scale `x` of a plugin, or the plot's only x-direction time scale. */
export function resolveTimeScale(
  x: string | undefined,
  context: TimeScaleContext,
  plugin: string,
): string {
  const candidates =
    x === undefined
      ? context.names.filter(
          (name) => context.scaleKind(name) === 'time' && context.direction(name) === 'x',
        )
      : [x]
  const [name] = candidates
  if (
    candidates.length !== 1 ||
    context.scaleKind(name) !== 'time' ||
    context.direction(name) !== 'x'
  ) {
    throw new Error(
      x === undefined
        ? `${plugin}.x must name a time scale, because the plot needs exactly one to infer it.`
        : `${plugin}.x must name a time scale in the x direction, not "${x}".`,
    )
  }
  return name
}

/** The scales of an installed plot. */
export function liveTimeScales(context: PlotContext): TimeScaleContext {
  return {
    names: Object.keys(context.scales),
    scaleKind: (name) => context.scales[name]?.scale.kind,
    direction: context.direction,
  }
}

/** The scales of a plot configuration that is being validated. */
export function configuredTimeScales(context: PluginValidationContext): TimeScaleContext {
  return {
    names: Object.keys(context.scales),
    scaleKind: (name) => context.scales[name]?.kind,
    direction: context.direction,
  }
}
