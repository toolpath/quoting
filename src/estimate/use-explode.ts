import { useCallback, useMemo, useState } from 'react'
import type { ExplodeMotion } from '@toolpath/viewer'
import { useCollectionExplode } from '../viewer/use-collection-explode'

/** Review Plan's exploded view, as the viewer holds it: the button, the tray and the scene. */
export interface Explode {
  /**
   * The viewer's motion: it eases, honours reduced motion, and holds a move until the pieces are
   * warm. Loaded with the viewer once exploding is available; null until then.
   */
  motion: ExplodeMotion | null
  /** Explode is pressed: the pieces are wanted out. */
  enabled: boolean
  /** Pulled apart, or on the way out or back: the pieces are drawn, and the part is not. */
  active: boolean
  /**
   * The scene, with its prepared pieces, exists only while pressed or moving; a collapse that
   * finishes disposes it, and the next Explode prepares it again.
   */
  shown: boolean
  /** The pieces are warming up; a move waits for them. */
  preparing: boolean
  /** Why nothing can be pulled apart, which closes it; the tray says so until it can be again. */
  problem: string | null
  /** Explode, or Collapse. */
  toggle: () => void
  /** Back together at once: something else is taking the part. */
  close: () => void
  onProblem: (message: string | null) => void
}

export const useExplode = ({
  available,
  partId,
  report,
  plan,
  rules,
  ruleTags,
}: {
  /** The page supplied what exploding needs: calculated assignments and evaluated rules. */
  available: boolean
  /** What the pieces are cut from: either changing starts the view collapsed. */
  partId: string
  report: unknown
  /** What the scene checks: a problem it found holds only while these are what it checked. */
  plan: unknown
  rules: boolean
  ruleTags: unknown
}): Explode => {
  // The part and its report: either replaced starts the view collapsed.
  const source = useMemo(() => [partId, report], [partId, report])
  const { motion, enabled, active, shown, preparing, toggle, close } = useCollectionExplode({
    available,
    source,
  })
  const [found, setFound] = useState<{
    message: string
    plan: unknown
    rules: boolean
    ruleTags: unknown
  } | null>(null)
  const problem =
    found && found.plan === plan && found.rules === rules && found.ruleTags === ruleTags
      ? found.message
      : null
  const onProblem = useCallback(
    (message: string | null) => {
      setFound(message ? { message, plan, rules, ruleTags } : null)
      if (message) {
        close()
      }
    },
    [plan, rules, ruleTags, close],
  )
  // `partId`, `report`, `available` and `motion` are triggers only: any changing clears what was
  // found, during the render that sees the change rather than in an effect after it.
  const [foundFor, setFoundFor] = useState({ partId, report, available, motion })
  if (
    foundFor.partId !== partId ||
    foundFor.report !== report ||
    foundFor.available !== available ||
    foundFor.motion !== motion
  ) {
    setFoundFor({ partId, report, available, motion })
    setFound(null)
  }
  return {
    motion,
    enabled,
    active,
    shown,
    preparing,
    problem,
    toggle: () => {
      // Pulled apart afresh: a problem is for the new pieces to find again.
      if (motion && !enabled && !active) {
        setFound(null)
      }
      toggle()
    },
    close,
    onProblem,
  }
}
