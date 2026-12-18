// @vitest-environment jsdom
import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import {
  loadCheckpointPair,
  NO_REMOVAL_STOCK,
  pendingStock,
  useStockArtifacts,
} from './use-stock-artifacts'
import { removalCheckpoints, type PlaybackArtifacts } from '../common/playback-artifacts'

describe('stock transitions', () => {
  it('starts both exact reads concurrently and never substitutes an older checkpoint', async () => {
    let release: (bytes: ArrayBuffer | null) => void = () => {}
    const before = new Promise<ArrayBuffer | null>((resolve) => {
      release = resolve
    })
    const after = new ArrayBuffer(8)
    const load = vi.fn((id: string | null) =>
      id === 'previous-setup' ? before : Promise.resolve(after),
    )
    const pending = loadCheckpointPair({ before: 'previous-setup', after: 'current' }, load)
    expect(load.mock.calls).toEqual([['previous-setup'], ['current']])
    release(null)
    expect(await pending).toMatchObject({ before: null, after: null })
    expect(load).toHaveBeenCalledTimes(2)
  })
  it('uses authoritative initial stock for action zero and performs no reads for missing provenance', async () => {
    const bytes = new ArrayBuffer(8),
      load = vi.fn(async (_id: string | null) => bytes)
    expect(await loadCheckpointPair({ before: null, after: 'first' }, load)).toMatchObject({
      before: bytes,
      after: bytes,
    })
    expect(load.mock.calls).toEqual([[null], ['first']])
    load.mockClear()
    expect(await loadCheckpointPair(null, load)).toMatchObject({ before: null, after: null })
    expect(load).not.toHaveBeenCalled()
  })
  it('loads the carried published pair without requesting artifactless operations', async () => {
    const manifest: PlaybackArtifacts = {
      run: { planId: 'accepted-plan', jobId: 'accepted-run' },
      initialStock: true,
      actions: [
        { actionId: 'older', stock: true, toolpath: true },
        { actionId: 'previous', stock: true, toolpath: true },
        { actionId: 'artifactless', stock: false, toolpath: false },
        { actionId: 'current', stock: true, toolpath: true },
      ],
    }
    const before = new ArrayBuffer(8),
      after = new ArrayBuffer(12),
      load = vi.fn(async (id: string | null): Promise<ArrayBuffer | null> =>
        id === 'previous' ? before : after,
      )
    const pair = await loadCheckpointPair(removalCheckpoints(manifest, 'current'), load)
    expect(pair).toEqual({ before, after })
    expect(load.mock.calls).toEqual([['previous'], ['current']])
    load.mockClear()
    load.mockResolvedValueOnce(null)
    expect(await loadCheckpointPair(removalCheckpoints(manifest, 'current'), load)).toEqual({
      before: null,
      after: null,
    })
    // A published predecessor that fails to load is not replaced by 'older' or initial stock.
    expect(load.mock.calls).toEqual([['previous'], ['current']])
  })
  const glb = new ArrayBuffer(16)
  const held = { scope: 'part:run', wanted: 'a', key: 'a', glb, status: null }
  it('holds the IPG for manual and autoplay selection changes, including prefetch changes', () => {
    for (const wanted of ['b', 'b:prefetch-c', 'a']) {
      const next = pendingStock(held, held.scope, wanted, new Set())
      expect(next.glb).toBe(glb)
      expect(next.key).toBe('a')
      expect(next.wanted).toBe(wanted)
    }
  })
  it('does not carry a mesh across a part/run change', () => {
    expect(pendingStock(held, 'other:run', 'b', new Set()).glb).toBeNull()
    expect(pendingStock(held, 'part:new-run', 'b', new Set()).key).toBeNull()
  })
  it('does not retain a corrupt mesh while resolving its fallback', () => {
    expect(pendingStock(held, held.scope, 'b', new Set(['a'])).glb).toBeNull()
  })
  it('reads no run to cut from as unavailable, not a failed preview', () => {
    const { result } = renderHook(() => useStockArtifacts('part', null, ['a'], [], 'a'))
    expect(result.current.checkpoints).toMatchObject({
      status: 'unavailable',
      message: NO_REMOVAL_STOCK,
    })
  })
})
