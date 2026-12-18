import { useCallback, useState } from 'react'

/** Removal is an opt-in for one open playback session, not a persistent viewer preference. */
export const useRemovalPreview = (open: boolean, scope: string) => {
  const [held, setHeld] = useState({ scope, enabled: false })
  // Reset before commit: a closed/new-run render must not fetch checkpoints or mount a worker
  // using the preceding session's opt-in, even before effects have had a chance to run.
  if (held.scope !== scope || (!open && held.enabled)) {
    setHeld({ scope, enabled: false })
  }
  const enabled = open && held.scope === scope && held.enabled
  const change = useCallback(
    (enabled: boolean) => setHeld({ scope, enabled: open && enabled }),
    [open, scope],
  )
  return { enabled, change }
}
