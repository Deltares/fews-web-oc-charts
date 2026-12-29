type Owner = 'zoom' | 'pan' | 'touchGestures'

interface Claims {
  /** The style of the application, which returns when no plugin needs another one. */
  readonly original: string
  readonly priority: string
  readonly actions: Map<Owner, string>
  applied: string
}

export interface TouchActionClaim {
  set(action: string): void
  release(): void
}

/** From weak to strong: the gestures of the last one that is installed decide. */
const owners: readonly Owner[] = ['zoom', 'pan', 'touchGestures']
const elements = new WeakMap<SVGSVGElement, Claims>()

function apply(element: SVGSVGElement, claims: Claims) {
  const owner = owners.findLast((name) => claims.actions.has(name))
  if (owner) {
    claims.applied = claims.actions.get(owner)!
    element.style.setProperty('touch-action', claims.applied)
    return
  }
  elements.delete(element)
  // Another value comes from the application.
  if (element.style.getPropertyValue('touch-action') !== claims.applied) return
  if (claims.original) {
    element.style.setProperty('touch-action', claims.original, claims.priority)
  } else {
    element.style.removeProperty('touch-action')
  }
}

/** Sets the CSS touch action of a plot for a plugin, for as long as no stronger plugin does. */
export function claimTouchAction(element: SVGSVGElement, owner: Owner): TouchActionClaim {
  return {
    set(action) {
      let claims = elements.get(element)
      if (!claims) {
        claims = {
          original: element.style.getPropertyValue('touch-action'),
          priority: element.style.getPropertyPriority('touch-action'),
          actions: new Map(),
          applied: '',
        }
        elements.set(element, claims)
      }
      claims.actions.set(owner, action)
      apply(element, claims)
    },
    release() {
      const claims = elements.get(element)
      if (claims?.actions.delete(owner)) apply(element, claims)
    },
  }
}
