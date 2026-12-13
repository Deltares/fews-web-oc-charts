import type { IdOrigin } from '../../agent/component.js'
import { markDefinition, type PlotMark } from './marks.js'

export interface ResolvedMarkId {
  readonly id: string
  readonly origin: IdOrigin
}

/**
 * Resolves the id of every mark in a plot (#291). A mark with an `id` option keeps it (`app`).
 * Any other mark gets `<kind>-<n>` (`generated`), where `n` counts the marks of that kind in
 * plot order, from 1, whether they have an id or not. The result depends only on the plot's
 * mark list, so it is the same after a reload or a `setConfig` with the same configuration,
 * even when the app recreates its mark handles. It still changes when marks of that kind are
 * added, removed or reordered, so agents should prefer app ids. A generated id that an app id
 * already uses gets a `~2`, `~3`, … suffix.
 */
export function resolveMarkIds(marks: readonly PlotMark[]): Map<PlotMark, ResolvedMarkId> {
  const resolved = new Map<PlotMark, ResolvedMarkId>()
  const taken = new Set<string>()
  for (const mark of marks) if (mark.id) taken.add(mark.id)
  const ordinals = new Map<string, number>()
  for (const mark of marks) {
    const kind = markDefinition(mark).name
    const ordinal = (ordinals.get(kind) ?? 0) + 1
    ordinals.set(kind, ordinal)
    if (mark.id) {
      resolved.set(mark, Object.freeze({ id: mark.id, origin: 'app' }))
      continue
    }
    const base = `${kind}-${ordinal}`
    let id = base
    for (let suffix = 2; taken.has(id); suffix += 1) id = `${base}~${suffix}`
    taken.add(id)
    resolved.set(mark, Object.freeze({ id, origin: 'generated' }))
  }
  return resolved
}
