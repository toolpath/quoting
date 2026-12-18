import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchAssemblyBodies, type AssemblyBody } from '../api'
import { forgetAssemblyBodies, noteMeshes, useAssemblyBodies } from './use-assembly-bodies'

/*
  The bodies of an assembly's file, read for the stock picker and the viewer alike, in one request:
  a reload from one reads them again for both, so the viewer's stock copy is the one just chosen.
*/

vi.mock('../api', () => ({ fetchAssemblyBodies: vi.fn() }))

const body = (index: number, stockFor: Array<string>): AssemblyBody => ({
  index,
  name: `Body ${index + 1}`,
  shapeIndex: 0,
  partId: 'bolt',
  marked: true,
  made: true,
  ownPartId: null,
  stockFor,
  placements: [],
  meshStatus: null,
  meshJobId: null,
})

beforeEach(() => {
  vi.mocked(fetchAssemblyBodies).mockReset()
  forgetAssemblyBodies()
})

describe('useAssemblyBodies', () => {
  it('reads the bodies, again when asked, and nothing for no assembly', async () => {
    const read = vi.mocked(fetchAssemblyBodies)
    const bodies = [body(0, [])]
    read.mockResolvedValue(bodies)
    const none = renderHook(() => useAssemblyBodies(null))
    expect(none.result.current.bodies).toBeNull()
    expect(read).not.toHaveBeenCalled()
    const { result } = renderHook(() => useAssemblyBodies('frame'))
    await waitFor(() => expect(result.current.bodies).toEqual(bodies))
    act(() => result.current.reload())
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2))
  })

  it('reads them again for every reader of the assembly, not only the one reloading', async () => {
    const read = vi.mocked(fetchAssemblyBodies)
    read.mockResolvedValue([body(0, ['bracket']), body(1, [])])
    const page = renderHook(() => useAssemblyBodies('shared'))
    const viewer = renderHook(() => useAssemblyBodies('shared'))
    const other = renderHook(() => useAssemblyBodies('another'))
    await waitFor(() => expect(viewer.result.current.bodies?.[0]?.stockFor).toEqual(['bracket']))
    await waitFor(() => expect(other.result.current.bodies).not.toBeNull())
    expect(page.result.current.bodies).toBe(viewer.result.current.bodies)
    expect(read).toHaveBeenCalledTimes(2)

    // The page chooses body 1 as the bracket's stock, and reloads.
    read.mockResolvedValue([body(0, []), body(1, ['bracket'])])
    act(() => page.result.current.reload())
    await waitFor(() => expect(viewer.result.current.bodies?.[1]?.stockFor).toEqual(['bracket']))
    expect(page.result.current.bodies?.[1]?.stockFor).toEqual(['bracket'])
    // The page and the viewer read again, in one request; another assembly's reader does not.
    expect(read).toHaveBeenCalledTimes(3)
    expect(read.mock.calls.filter(([id]) => id === 'another')).toHaveLength(1)
  })

  it('shares one request between readers, under way or landed, and reads afresh once all leave', async () => {
    const read = vi.mocked(fetchAssemblyBodies)
    let land = (_bodies: Array<AssemblyBody>) => {}
    read.mockImplementation(() => new Promise((done) => (land = done)))
    const viewer = renderHook(() => useAssemblyBodies('one'))
    const picker = renderHook(() => useAssemblyBodies('one'))
    await waitFor(() => expect(read).toHaveBeenCalledTimes(1))
    act(() => land([body(0, [])]))
    await waitFor(() => expect(picker.result.current.bodies).toHaveLength(1))
    expect(viewer.result.current.bodies).toHaveLength(1)
    // A reader come after it landed takes it too.
    const late = renderHook(() => useAssemblyBodies('one'))
    await waitFor(() => expect(late.result.current.bodies).toHaveLength(1))
    expect(read).toHaveBeenCalledTimes(1)

    // Gone, and back: read afresh.
    viewer.unmount()
    picker.unmount()
    late.unmount()
    renderHook(() => useAssemblyBodies('one'))
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2))
  })

  it('reads them again where the stream says a shape’s mesh stands otherwise than they do', async () => {
    const read = vi.mocked(fetchAssemblyBodies)
    const pending = { ...body(0, []), meshStatus: 'pending' as const }
    read.mockResolvedValue([pending])
    // Nobody holds its bodies yet: nothing to read again.
    noteMeshes({ assemblyId: 'meshed', meshes: [{ shapeIndex: 0, meshStatus: 'ready' }] })
    const viewer = renderHook(() => useAssemblyBodies('meshed'))
    await waitFor(() => expect(viewer.result.current.bodies).toEqual([pending]))

    // As they stand, or a shape they don't list: no news.
    act(() => {
      noteMeshes({
        assemblyId: 'meshed',
        meshes: [
          { shapeIndex: 0, meshStatus: 'pending' },
          { shapeIndex: 5, meshStatus: 'ready' },
        ],
      })
      noteMeshes({ assemblyId: 'another', meshes: [{ shapeIndex: 0, meshStatus: 'ready' }] })
    })
    expect(read).toHaveBeenCalledOnce()

    read.mockResolvedValue([{ ...pending, meshStatus: 'ready' }])
    act(() =>
      noteMeshes({ assemblyId: 'meshed', meshes: [{ shapeIndex: 0, meshStatus: 'ready' }] }),
    )
    // Told again before the read lands: one read again, not two.
    act(() =>
      noteMeshes({ assemblyId: 'meshed', meshes: [{ shapeIndex: 0, meshStatus: 'ready' }] }),
    )
    await waitFor(() => expect(viewer.result.current.bodies?.[0]?.meshStatus).toBe('ready'))
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('reads them once more where a mesh landed while they were read again', async () => {
    const read = vi.mocked(fetchAssemblyBodies)
    const pending = { ...body(0, []), meshStatus: 'pending' as const }
    const ready = { ...pending, meshStatus: 'ready' as const }
    read.mockResolvedValueOnce([pending])
    const viewer = renderHook(() => useAssemblyBodies('racing'))
    await waitFor(() => expect(viewer.result.current.bodies).toEqual([pending]))

    // Read again for another reason; its answer, from before the landing, held back.
    let answer = (_: Array<AssemblyBody>) => {}
    read.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    act(() => viewer.result.current.reload())
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2))
    // The mesh lands while that read is out.
    act(() =>
      noteMeshes({ assemblyId: 'racing', meshes: [{ shapeIndex: 0, meshStatus: 'ready' }] }),
    )
    read.mockResolvedValue([ready])
    await act(async () => answer([pending]))

    await waitFor(() => expect(viewer.result.current.bodies).toEqual([ready]))
    expect(read).toHaveBeenCalledTimes(3)
  })
})
