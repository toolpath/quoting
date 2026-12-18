import type { ActionToolpath } from '../api'
import { toolpathTimelineAsync, type ToolpathTimeline } from './toolpath-timeline'
import { budgetedYield, runWork, yieldTask } from './removal/work'

export type PlaybackPalette = ReadonlyArray<{ r: number; g: number; b: number }>
export interface PlaybackPath {
  timeline: ToolpathTimeline
  colours: Float32Array
}

/** Foreground preparation outside React render, sharing a short CPU slice across both stages. */
export const preparePlaybackPath = async (
  toolpath: ActionToolpath,
  total: number,
  palette: PlaybackPalette,
  signal: AbortSignal,
): Promise<PlaybackPath> => {
  const yieldWork = budgetedYield(async () => {
    signal.throwIfAborted()
    await yieldTask()
    signal.throwIfAborted()
  }, 0.5)
  // Commit the loading state before allocating or walking any large path buffers.
  await yieldWork()
  const timeline = await toolpathTimelineAsync(toolpath, total, yieldWork)
  const colours = await runWork(colourWork(timeline, palette), yieldWork)
  signal.throwIfAborted()
  return { timeline, colours }
}

const colourWork = function* (
  timeline: ToolpathTimeline,
  palette: PlaybackPalette,
): Generator<void, Float32Array> {
  const colours = new Float32Array(timeline.moves.length)
  for (let move = 0; move < timeline.kinds.length; move++) {
    const { r, g, b } = palette[timeline.kinds[move]!]!
    const at = move * 6
    colours[at] = r
    colours[at + 1] = g
    colours[at + 2] = b
    colours[at + 3] = r
    colours[at + 4] = g
    colours[at + 5] = b
    if (move % 1024 === 0) {
      yield
    }
  }
  return colours
}
