// @vitest-environment jsdom
import { StrictMode, act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ActionToolpath } from '../api'
import { usePlaybackPath } from './use-playback-path'
import type { PlaybackPath } from './playback-path'
import { toolpathTimeline } from './toolpath-timeline'
import type * as PlaybackPathModule from './playback-path'

const preparation = vi.hoisted(() => ({ build: vi.fn() }))
vi.mock('./playback-path', async (original) => ({
  ...(await original<typeof PlaybackPathModule>()),
  preparePlaybackPath: preparation.build,
}))
const path: ActionToolpath = {
  points: [0, 0, 0, 1, 0, 0],
  sections: [{ start: 0, end: 2, kind: 'Cutting' }],
}
const palette = [{ r: 1, g: 0, b: 0 }]
let root: Root
let container: HTMLDivElement
let rendered: Array<PlaybackPath | null>
let requests: Array<{
  signal: AbortSignal
  resolve: (path: PlaybackPath) => void
  reject: (error: Error) => void
}>
const result = (total = 10): PlaybackPath => ({
  timeline: toolpathTimeline(path, total),
  colours: new Float32Array(6),
})
const Session = ({ toolpath, total }: { toolpath: ActionToolpath; total: number }) => {
  const prepared = usePlaybackPath(toolpath, total, palette)
  rendered.push(prepared)
  return <output>{prepared ? prepared.timeline.total : 'preparing'}</output>
}
const render = async (toolpath = path, total = 10) =>
  act(async () =>
    root.render(
      <StrictMode>
        <Session toolpath={toolpath} total={total} />
      </StrictMode>,
    ),
  )
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  rendered = []
  requests = []
  preparation.build.mockImplementation(
    (_path, _total, _palette, signal) =>
      new Promise<PlaybackPath>((resolve, reject) => requests.push({ signal, resolve, reject })),
  )
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  preparation.build.mockReset()
  vi.unstubAllGlobals()
})
describe('mounted playback path preparation', () => {
  it('starts pending and keeps the completed buffers across unrelated renders', async () => {
    await render()
    expect(rendered.every((path) => path === null)).toBe(true)
    expect(requests[0]!.signal.aborted).toBe(true)
    const ready = result()
    await act(async () => requests.at(-1)!.resolve(ready))
    expect(rendered.at(-1)).toBe(ready)
    const count = requests.length
    await render()
    expect(requests).toHaveLength(count)
    expect(rendered.at(-1)).toBe(ready)
  })
  it('rejects late answers for changed actions and re-timings before commit', async () => {
    await render()
    const obsolete = requests.at(-1)!
    await render({ ...path })
    expect(obsolete.signal.aborted).toBe(true)
    await act(async () => obsolete.resolve(result()))
    expect(container.textContent).toBe('preparing')
    const ready = result()
    await act(async () => requests.at(-1)!.resolve(ready))
    expect(rendered.at(-1)).toBe(ready)
    rendered = []
    const nextPath = { ...path }
    await render(nextPath, 20)
    expect(rendered[0]).toBeNull()
    expect(container.textContent).toBe('preparing')
    await act(async () => requests.at(-1)!.resolve(result(20)))
    expect(container.textContent).toBe('20')
    rendered = []
    await render(nextPath, 30)
    expect(rendered[0]).toBeNull()
    expect(container.textContent).toBe('preparing')
  })
  it('cancels all work on close and ignores obsolete errors or buffers', async () => {
    await render()
    await act(async () => root.render(null))
    expect(requests.every(({ signal }) => signal.aborted)).toBe(true)
    const count = rendered.length
    await act(async () => {
      requests[0]!.reject(new Error('Superseded preparation'))
      requests.at(-1)!.resolve(result())
    })
    expect(rendered).toHaveLength(count)
    expect(container.textContent).toBe('')
  })
})
