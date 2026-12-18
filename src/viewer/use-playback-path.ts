import { useEffect, useState } from 'react'
import type { ActionToolpath } from '../api'
import { preparePlaybackPath, type PlaybackPalette, type PlaybackPath } from './playback-path'

/** One selected path, never a stale action's buffers or a cache retained after closing playback. */
export const usePlaybackPath = (
  toolpath: ActionToolpath,
  total: number,
  palette: PlaybackPalette,
): PlaybackPath | null => {
  const [held, setHeld] = useState<{
    toolpath: ActionToolpath
    total: number
    palette: PlaybackPalette
    path: PlaybackPath | null
    error: Error | null
  } | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    void preparePlaybackPath(toolpath, total, palette, signal).then(
      (path) => {
        if (!signal.aborted) {
          setHeld({ toolpath, total, palette, path, error: null })
        }
      },
      (error: unknown) => {
        if (!signal.aborted) {
          setHeld({
            toolpath,
            total,
            palette,
            path: null,
            error: error instanceof Error ? error : new Error(String(error)),
          })
        }
      },
    )
    return () => controller.abort()
  }, [toolpath, total, palette])
  if (held?.toolpath !== toolpath || held.total !== total || held.palette !== palette) {
    // Another path's buffers go as soon as another is asked for, not when it is ready.
    if (held !== null) {
      setHeld(null)
    }
    return null
  }
  if (held.error) {
    throw held.error
  }
  return held.path
}
