import { act, render, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PartSummary } from '../api'
import { UnitsProvider } from '../common/units-context'
import { ViewerPrefsProvider } from '../common/viewer-prefs-context'
import { forgetAssemblyModels, useAssemblyModels } from '../plan/use-assembly-models'
import { PartViewer } from './part-viewer'
import { forgetEngineReads } from '../plan/read-queue'
import {
  forgetPartReports,
  KEPT_REPORTS,
  landedPartReport,
  readPartReport,
  reportKeyOf,
} from './part-reports'
import type * as ApiModule from '../api'

/*
  The Plan page's viewer and its assembly's ghosts read a part's report once between them: moving
  to a part already seen as a ghost, or back to the assembly from a part, reads nothing again.
*/

const reads = vi.hoisted(() => ({
  asked: [] as Array<string>,
  /** Each read's answer held back until let go, where a test says so. */
  gate: null as Promise<void> | null,
}))
vi.mock('../api', async (original) => ({
  ...(await original<typeof ApiModule>()),
  fetchPartMesh: async () => ({ meshGlbUrl: '/mesh.glb' }),
  fetchPartReport: async (partId: string) => {
    reads.asked.push(partId)
    await reads.gate
    return { partId, meshTriangleCount: 1, regions: [{ triangleEnd: 1 }] }
  },
}))
// The report is the model as read, without the three.js the package brings along.
vi.mock('@toolpath/viewer/engine', () => ({ normalizePartReport: (report: unknown) => report }))
const canvas = vi.hoisted(() => ({ report: null as unknown }))
vi.mock('../viewer/viewer-canvas', () => ({
  ViewerCanvas: ({ report }: { report: unknown }) => {
    canvas.report = report
    return null
  },
}))
vi.mock('./viewer-tools', () => ({ ViewerTools: () => null }))

const partOf = (id: string, directionsVersion = 0, analysisJobId: string | null = null) =>
  ({
    id,
    directionsVersion,
    analysisJobId,
    count: 1,
    state: { kind: 'priced', review: 'new', edited: false },
  }) as unknown as PartSummary

const viewerOf = (partId: string, reportKey?: string) => (
  <UnitsProvider>
    <ViewerPrefsProvider>
      <PartViewer partId={partId} analysis="ready" reportKey={reportKey} />
    </ViewerPrefsProvider>
  </UnitsProvider>
)

beforeEach(() => {
  reads.asked = []
  reads.gate = null
  canvas.report = null
  forgetAssemblyModels()
  forgetEngineReads()
})
afterEach(() => forgetPartReports())

describe('a part’s report, read once for the page', () => {
  it('is not read again by the viewer of a part already read as a ghost', async () => {
    const ghosts = renderHook(() => useAssemblyModels([partOf('bolt')]))
    await waitFor(() => expect(ghosts.result.current.models).toHaveLength(1))
    ghosts.unmount()
    render(viewerOf('bolt', ':0'))
    await waitFor(() => expect(canvas.report).toMatchObject({ partId: 'bolt' }))
    expect(reads.asked).toEqual(['bolt'])
  })

  it('draws as ghosts at once the parts their viewer read, with no wait and no read', async () => {
    const viewer = render(viewerOf('bolt', ':0'))
    await waitFor(() => expect(canvas.report).toMatchObject({ partId: 'bolt' }))
    viewer.unmount()
    const ghosts = renderHook(() => useAssemblyModels([partOf('bolt')]))
    // The first render has them: nothing pops in.
    expect(ghosts.result.current).toMatchObject({ reading: false, models: [{ id: 'bolt' }] })
    expect(reads.asked).toEqual(['bolt'])
  })

  it('is read again at a newer version, by either', async () => {
    await readPartReport('bolt', ':0')
    const viewer = render(viewerOf('bolt', ':0'))
    await waitFor(() => expect(canvas.report).toMatchObject({ partId: 'bolt' }))
    expect(reads.asked).toEqual(['bolt'])
    // Directions added to the part: the viewer reads it again, and the ghosts share that read.
    viewer.rerender(viewerOf('bolt', ':1'))
    await waitFor(() => expect(reads.asked).toEqual(['bolt', 'bolt']))
    const ghosts = renderHook(() => useAssemblyModels([partOf('bolt', 1)]))
    await act(async () => undefined)
    expect(ghosts.result.current.models).toHaveLength(1)
    expect(reads.asked).toEqual(['bolt', 'bolt'])
  })

  it('is read afresh by a viewer given no version, which shares nothing', async () => {
    await readPartReport('bolt', ':0')
    render(viewerOf('bolt'))
    await waitFor(() => expect(canvas.report).toMatchObject({ partId: 'bolt' }))
    expect(reads.asked).toEqual(['bolt', 'bolt'])
  })
})

describe('the reports kept', () => {
  it('reads a part analyzed again, at the same directions version, afresh', async () => {
    const before = partOf('bolt', 0, 'analysis-1')
    await readPartReport('bolt', reportKeyOf(before))
    const ghosts = renderHook(({ parts }) => useAssemblyModels(parts), {
      initialProps: { parts: [before] },
    })
    await waitFor(() => expect(ghosts.result.current.models).toHaveLength(1))
    expect(reads.asked).toEqual(['bolt'])
    // Toolpath analyzes it again: a new job, its directions version as it was.
    const after = partOf('bolt', 0, 'analysis-2')
    expect(landedPartReport('bolt', reportKeyOf(after))).toBeUndefined()
    ghosts.rerender({ parts: [after] })
    await waitFor(() => expect(reads.asked).toEqual(['bolt', 'bolt']))
    await waitFor(() => expect(ghosts.result.current.reading).toBe(false))
  })

  it('keeps the last 64 read, letting the longest unasked-for go first', async () => {
    const ids = Array.from({ length: KEPT_REPORTS + 1 }, (_, index) => `p${index}`)
    for (const id of ids.slice(0, KEPT_REPORTS)) {
      await readPartReport(id, ':0')
    }
    // Asked for again: kept past the others.
    await readPartReport('p0', ':0')
    await readPartReport(ids[KEPT_REPORTS]!, ':0')
    expect(landedPartReport('p0', ':0')).toBeDefined()
    expect(landedPartReport('p1', ':0')).toBeUndefined()
    expect(landedPartReport('p2', ':0')).toBeDefined()
    reads.asked = []
    await readPartReport('p1', ':0')
    expect(reads.asked).toEqual(['p1'])
  })

  it('cuts a read off only once every asker has gone', async () => {
    let release: () => void = () => undefined
    reads.gate = new Promise<void>((resolve) => (release = resolve))
    const first = new AbortController()
    const second = new AbortController()
    const asked = readPartReport('bolt', ':0', { signal: first.signal })
    void readPartReport('bolt', ':0', { signal: second.signal })
    await waitFor(() => expect(reads.asked).toEqual(['bolt']))
    first.abort()
    release()
    // The other asker still waits on it: it lands.
    await expect(asked).resolves.toMatchObject({ partId: 'bolt' })
    reads.gate = new Promise(() => undefined)
    const third = new AbortController()
    const dropped = readPartReport('nut', ':0', { signal: third.signal })
    await waitFor(() => expect(reads.asked).toEqual(['bolt', 'nut']))
    third.abort()
    await expect(dropped).rejects.toThrow('The read is no longer wanted.')
    // Forgotten: the next asker reads it again.
    expect(landedPartReport('nut', ':0')).toBeUndefined()
  })

  it('reads afresh for an asker come as the read is cut off, before it is forgotten', async () => {
    const only = new AbortController()
    void readPartReport('bolt', ':0', { signal: only.signal }).catch(() => undefined)
    // Its one asker gone: cut off at once, forgotten a moment later. One asks again meanwhile.
    only.abort()
    const late = readPartReport('bolt', ':0')
    await expect(late).resolves.toMatchObject({ partId: 'bolt' })
    expect(reads.asked).toEqual(['bolt'])
  })

  it('lets each asker’s signal go once the read settles', async () => {
    const signal = {
      aborted: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }
    await readPartReport('bolt', ':0', { signal: signal as unknown as AbortSignal })
    expect(signal.addEventListener).toHaveBeenCalledTimes(1)
    const [, listener] = signal.addEventListener.mock.calls[0] as [string, () => void]
    expect(signal.removeEventListener).toHaveBeenCalledWith('abort', listener)
    // Asked again once it has landed: nothing to wait on, so nothing is listened for.
    await readPartReport('bolt', ':0', { signal: signal as unknown as AbortSignal })
    expect(signal.addEventListener).toHaveBeenCalledTimes(1)
  })
})

describe('an assembly’s ghosts', () => {
  it('leave out a part whose read is refused, and read it again on the next look', async () => {
    const api = await import('../api')
    const refuse = vi.spyOn(api, 'fetchPartReport').mockRejectedValueOnce(new Error('refused'))
    const ghosts = renderHook(({ parts }) => useAssemblyModels(parts), {
      initialProps: { parts: [partOf('bolt'), partOf('nut')] },
    })
    await waitFor(() => expect(ghosts.result.current.reading).toBe(false))
    expect(ghosts.result.current.models.map((model) => model.id)).toEqual(['nut'])
    refuse.mockRestore()
    // The quote read again, its parts as they were: the part refused is asked for again.
    ghosts.rerender({ parts: [partOf('bolt'), partOf('nut')] })
    await waitFor(() =>
      expect(ghosts.result.current.models.map((model) => model.id)).toEqual(['bolt', 'nut']),
    )
  })
})
