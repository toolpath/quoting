import { afterEach, describe, expect, it, vi } from 'vitest'
import { RemovalClient, type RemovalWorker } from './client'
import type { RemovalReply, RemovalRequest } from './protocol'
import type { RemovalAction } from './action'
import type { AnchoredStats } from './anchored'
import { createPlaybackClock } from '../playback'
import { createRemovalBridge, subscribeRemovalSeeks } from './types'
import { REMOVAL_LIMITS as LIMITS } from './limits'

const mesh = {
  positions: new Float32Array(9),
  normals: new Float32Array(9),
  indices: new Uint32Array([0, 1, 2]),
}
const scope = { partRun: 'part:accepted-run', actionId: 'a', generation: 1 }
const action: RemovalAction = {
  toolpath: { points: [0, 0, 0, 1, 0, 0], sections: [{ start: 0, end: 2, kind: 'Cutting' }] },
  tool: { key: 'test', name: 'test', kind: 'FlatEndmill', diameter: 1, fluteLength: 1 },
  direction: [0, 0, 1],
  total: 1,
}
/** Reply overrides; an explicit `undefined` clears a default field such as `tiles`. */
type ReplyOverrides<T> = T extends unknown ? { [K in keyof T]?: T[K] | undefined } : never
const fixture = async (attach?: (commit: () => void) => void) => {
  vi.useFakeTimers()
  const sent: Array<RemovalRequest> = []
  const worker: RemovalWorker = {
    postMessage: (request) => sent.push(request),
    terminate: vi.fn(),
    onmessage: null,
    onerror: null,
  }
  const callbacks = {
    ready: vi.fn(),
    tiles: vi.fn(),
    update: vi.fn(),
    acknowledged: vi.fn(),
    failure: vi.fn(),
  }
  const client = new RemovalClient(worker, scope, callbacks, () => Date.now(), attach)
  const reply = (data: ReplyOverrides<RemovalReply> = {}) =>
    worker.onmessage?.({
      data: {
        ...scope,
        sequence: sent.at(-1)!.sequence,
        type: 'geometry',
        meshVersion: 1,
        seconds: 0,
        tiles: [{ id: 'a', mesh }],
        stats: { pitch: 0.1, remainingVolume: 1 } as AnchoredStats,
        ...data,
      },
    } as MessageEvent<RemovalReply>)
  const before = new ArrayBuffer(16),
    after = new ArrayBuffer(16)
  client.initializeAction(action, before, after)
  await vi.waitFor(() => expect(sent).toHaveLength(1))
  const ready = () =>
    reply({
      type: 'ready',
      endpoint: mesh,
      edges: new Float32Array(),
      meshVersion: 0,
    })
  return { client, callbacks, worker, sent, reply, ready, before, after }
}
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
describe('removal worker ownership and target coalescing', () => {
  it('supersedes held geometry on a paused clock seek before any render frame', async () => {
    const commits: Array<() => void> = [],
      f = await fixture((commit) => commits.push(commit)),
      clock = createPlaybackClock(),
      bridge = createRemovalBridge()
    clock.actionId = 'a'
    bridge.pump = (id, seconds) => {
      if (id === 'a') {
        f.client.targetTime(seconds, bridge.seekEpoch)
      }
    }
    const unsubscribe = subscribeRemovalSeeks(clock, bridge)
    f.ready()
    commits.shift()!()
    f.client.targetTime(8, 0, true)
    f.reply({ seconds: 8, tiles: [{ id: 'a', mesh }], meshVersion: 2 })
    for (const seconds of [2, 7, 1]) {
      clock.seconds = seconds
      bridge.seekEpoch++
      clock.publish()
    }
    // A received reply is awaiting attachment, not still computing: no pointless interrupts.
    expect(f.sent.filter((r) => r.type === 'interrupt')).toHaveLength(0)
    commits.shift()!()
    expect(f.callbacks.tiles).not.toHaveBeenCalled()
    vi.advanceTimersByTime(50)
    expect(f.sent.at(-1)).toMatchObject({ type: 'target', seconds: 1, meshVersion: 0 })
    f.reply({ seconds: 1, tiles: [{ id: 'a', mesh }], reset: true, meshVersion: 3 })
    commits.shift()!()
    expect(f.callbacks.acknowledged).toHaveBeenLastCalledWith(1, 3)
    expect(clock.playing).toBe(false)
    unsubscribe()
    f.client.dispose()
  })
  it('acknowledges the latest seek epoch when a held reply exactly matches the new target', async () => {
    const commits: Array<() => void> = [],
      f = await fixture((commit) => commits.push(commit))
    f.ready()
    commits.shift()!()
    f.client.targetTime(8, 0, true)
    f.reply({ seconds: 8, tiles: [{ id: 'a', mesh }], meshVersion: 2 })
    f.client.targetTime(2, 1)
    f.client.targetTime(8, 2)
    f.callbacks.acknowledged.mockClear()
    commits.shift()!()
    expect(f.callbacks.acknowledged.mock.calls).toEqual([
      [8, 2],
      [8, 2],
    ])
    expect(f.callbacks.tiles).toHaveBeenCalledOnce()
    f.client.dispose()
  })
  it('keeps one bounded frame attachment and acknowledges only after geometry is attached', async () => {
    const commits: Array<() => void> = [],
      f = await fixture((commit) => commits.push(commit))
    f.ready()
    expect(f.callbacks.ready).not.toHaveBeenCalled()
    expect(f.callbacks.acknowledged).not.toHaveBeenCalled()
    expect(f.client.idle).toBe(false)
    commits.shift()!()
    expect(f.callbacks.ready).toHaveBeenCalledOnce()
    f.client.targetTime(1, 0, true)
    f.reply({ seconds: 1, tiles: [{ id: 'a', mesh }], meshVersion: 1 })
    f.client.targetTime(2, 0, true)
    expect(commits).toHaveLength(1)
    expect(f.sent.filter((r) => r.type === 'target')).toHaveLength(1)
    expect(f.callbacks.tiles).not.toHaveBeenCalled()
    commits.shift()!()
    expect(f.callbacks.tiles).toHaveBeenCalledOnce()
    expect(f.callbacks.acknowledged).toHaveBeenLastCalledWith(1, 0)
    f.client.dispose()
  })
  it('rejects a frame attachment superseded by a seek and requests an authoritative replacement', async () => {
    const commits: Array<() => void> = [],
      f = await fixture((commit) => commits.push(commit))
    f.ready()
    commits.shift()!()
    f.client.targetTime(8, 0, true)
    f.reply({ seconds: 8, tiles: [{ id: 'a', mesh }], meshVersion: 2 })
    f.client.targetTime(2, 1, true)
    commits.shift()!()
    expect(f.callbacks.tiles).not.toHaveBeenCalled()
    vi.advanceTimersByTime(50)
    expect(f.sent.at(-1)).toMatchObject({ type: 'target', seconds: 2, meshVersion: 0 })
    f.client.dispose()
  })
  it('does not acknowledge or render a held attachment after disposal', async () => {
    const commits: Array<() => void> = [],
      f = await fixture((commit) => commits.push(commit))
    f.ready()
    f.client.dispose()
    commits.shift()!()
    expect(f.callbacks.ready).not.toHaveBeenCalled()
    expect(f.callbacks.acknowledged).not.toHaveBeenCalled()
  })
  it('copies speculative inputs cooperatively during playback without delaying foreground targets', async () => {
    const f = await fixture()
    f.reply({
      type: 'ready',
      endpoint: mesh,
      edges: new Float32Array(),
      meshVersion: 0,
      stats: { bufferBudgetBytes: 80 * 1024 ** 2 } as AnchoredStats,
    })
    f.client.activity(true)
    expect(f.sent.at(-1)).toMatchObject({ type: 'activity', playing: true })
    f.client.prepareAction('b', action, f.before, f.after, 0)
    f.client.prepareAction('c', action, f.before, f.after, 1)
    expect(f.sent.filter((r) => r.type === 'prepare')).toHaveLength(0)
    f.client.targetTime(1, 0, true)
    expect(f.sent.at(-1)).toMatchObject({ type: 'target', seconds: 1 })
    f.reply({ seconds: 1, stats: { bufferBudgetBytes: 80 * 1024 ** 2 } as AnchoredStats })
    expect(f.sent.filter((r) => r.type === 'prepare')).toHaveLength(0)
    f.client.activity(false)
    await vi.waitFor(() =>
      expect(f.sent.some((r) => r.type === 'prepare' && r.actionId === 'b')).toBe(true),
    )
    f.client.dispose()
  })
  it('deduplicates activity controls and never restarts foreground readiness for optional work', async () => {
    const f = await fixture()
    f.ready()
    f.client.activity(true)
    const count = f.sent.length
    f.client.activity(true)
    expect(f.sent).toHaveLength(count)
    expect(f.client.idle).toBe(true)
    f.client.targetTime(0, 2)
    expect(f.callbacks.acknowledged).toHaveBeenLastCalledWith(0, 2)
    f.client.dispose()
    f.client.activity(false)
    expect(f.sent).toHaveLength(count)
  })
  it('lets nearer work reclaim optional farther memory instead of declining before worker eviction', async () => {
    const f = await fixture()
    f.reply({
      type: 'ready',
      endpoint: mesh,
      edges: new Float32Array(),
      meshVersion: 0,
      stats: { bufferBudgetBytes: 90 * 1024 ** 2 } as AnchoredStats,
    })
    f.client.prepareAction('c', action, f.before, f.after, 1)
    await vi.waitFor(() => expect(f.sent.at(-1)).toMatchObject({ type: 'prepare', actionId: 'c' }))
    f.reply({
      type: 'preparation',
      actionId: 'c',
      sequence: -1,
      cached: true,
      bytes: 4 * 1024 ** 2,
    })
    f.client.prepareAction('b', action, new ArrayBuffer(300000), new ArrayBuffer(300000), 0)
    await vi.waitFor(() =>
      expect(f.sent.at(-1)).toMatchObject({ type: 'prepare', actionId: 'b', priority: 0 }),
    )
    f.client.dispose()
  })
  it('acknowledges the displayed position and seek epoch, including same-position seeks', async () => {
    const f = await fixture()
    f.client.targetTime(5, 1)
    f.ready()
    expect(f.callbacks.acknowledged).toHaveBeenCalledWith(0, 0)
    vi.advanceTimersByTime(50)
    f.reply({ seconds: 5 })
    expect(f.callbacks.acknowledged).toHaveBeenLastCalledWith(5, 1)
    const count = f.sent.length
    f.client.targetTime(5, 2)
    expect(f.sent).toHaveLength(count)
    expect(f.callbacks.acknowledged).toHaveBeenLastCalledWith(5, 2)
    f.client.dispose()
  })
  it('never acknowledges a superseded seek before its geometry is applied', async () => {
    const f = await fixture()
    f.ready()
    f.client.targetTime(8, 0, true)
    f.client.targetTime(2, 1)
    f.callbacks.acknowledged.mockClear()
    f.reply({ seconds: 8 })
    expect(f.callbacks.acknowledged).not.toHaveBeenCalled()
    vi.advanceTimersByTime(50)
    f.reply({ seconds: 2, tiles: undefined })
    expect(f.callbacks.acknowledged).toHaveBeenLastCalledWith(2, 1)
    f.client.dispose()
  })
  it('does not acknowledge discarded geometry when a seek returns to a rejected reply time', async () => {
    const f = await fixture()
    f.ready()
    f.client.targetTime(8, 0, true)
    f.client.targetTime(2, 1)
    f.reply({ seconds: 8 })
    f.callbacks.acknowledged.mockClear()
    f.client.targetTime(8, 2)
    expect(f.callbacks.acknowledged).not.toHaveBeenCalled()
    vi.advanceTimersByTime(50)
    expect(f.sent.at(-1)).toMatchObject({ type: 'target', seconds: 8, meshVersion: 0 })
    f.reply({ seconds: 8, meshVersion: 3 })
    expect(f.callbacks.acknowledged).toHaveBeenLastCalledWith(8, 2)
    f.client.dispose()
  })
  it('serializes two speculative copies, prioritizes nearer actions and cancels queued work', async () => {
    const f = await fixture()
    f.reply({
      type: 'ready',
      endpoint: mesh,
      edges: new Float32Array(),
      meshVersion: 0,
      stats: { bufferBudgetBytes: 80 * 1024 ** 2 } as AnchoredStats,
    })
    f.client.prepareAction('b', action, f.before, f.after, 0)
    f.client.prepareAction('c', action, f.before, f.after, 1)
    await vi.waitFor(() => expect(f.sent.filter((r) => r.type === 'prepare')).toHaveLength(1))
    f.reply({ type: 'preparation', actionId: 'b', sequence: -1, cached: true, bytes: 1024 })
    await vi.waitFor(() =>
      expect(f.sent.at(-1)).toMatchObject({
        type: 'prepare',
        actionId: 'c',
        priority: 1,
        sequence: -2,
      }),
    )
    f.client.prepareAction('d', action, f.before, f.after, 1)
    f.client.lookahead([])
    const count = f.sent.length
    f.reply({ type: 'preparation', actionId: 'c', sequence: -2, cached: false, bytes: 0 })
    expect(f.sent).toHaveLength(count)
    expect(f.client.idle).toBe(true)
    f.client.dispose()
  })
  it('transfers copies, never the shared stock cache buffers', async () => {
    const f = await fixture(),
      request = f.sent[0]!
    expect(request.type).toBe('initialize')
    if (request.type === 'initialize') {
      expect(request.before).not.toBe(f.before)
      expect(request.after).not.toBe(f.after)
      expect(f.before.byteLength).toBe(16)
    }
    f.client.dispose()
  })
  it('has one request in flight and coalesces targets to the newest time', async () => {
    const f = await fixture()
    f.client.targetTime(1, 0)
    f.client.targetTime(2, 0)
    expect(f.sent).toHaveLength(1)
    f.ready()
    vi.advanceTimersByTime(50)
    expect(f.sent.at(-1)).toMatchObject({ type: 'target', seconds: 2, meshVersion: 0 })
    f.client.targetTime(3, 0)
    f.client.targetTime(4, 0)
    expect(f.sent).toHaveLength(2)
    f.reply({ seconds: 2 })
    vi.advanceTimersByTime(50)
    expect(f.sent.at(-1)).toMatchObject({ seconds: 4, meshVersion: 1 })
    f.client.dispose()
  })
  it('does not upload a late pre-seek mesh and requests unacknowledged geometry again', async () => {
    const f = await fixture()
    f.ready()
    f.client.targetTime(8, 0, true)
    f.client.targetTime(2, 1)
    f.callbacks.tiles.mockClear()
    f.callbacks.update.mockClear()
    f.reply({ seconds: 8, meshVersion: 7 })
    expect(f.callbacks.tiles).not.toHaveBeenCalled()
    expect(f.callbacks.update).not.toHaveBeenCalled()
    vi.advanceTimersByTime(50)
    expect(f.sent.at(-1)).toMatchObject({ seconds: 2, meshVersion: 0 })
    f.reply({ seconds: 2, meshVersion: 8 })
    expect(f.callbacks.tiles).toHaveBeenCalledOnce()
    f.client.dispose()
  })
  it('replays even when a backward seek returns to the previously displayed time', async () => {
    const f = await fixture()
    f.ready()
    f.client.targetTime(8, 0, true)
    f.client.targetTime(0, 1)
    f.reply({ seconds: 8 })
    vi.advanceTimersByTime(50)
    expect(f.sent.at(-1)).toMatchObject({ type: 'target', seconds: 0, meshVersion: 0 })
    f.client.dispose()
  })
  it('interrupts obsolete seeks immediately without admitting concurrent replay', async () => {
    const f = await fixture()
    f.ready()
    f.client.targetTime(8, 0, true)
    const sequence = f.sent.at(-1)!.sequence
    f.client.targetTime(2, 1)
    expect(f.sent.at(-1)).toEqual({ ...scope, sequence, type: 'interrupt' })
    f.client.targetTime(5, 2)
    expect(f.sent.filter((request) => request.type === 'target')).toHaveLength(1)
    f.reply({ type: 'interrupted' })
    expect(f.sent.at(-1)).toMatchObject({ type: 'target', seconds: 5, meshVersion: 0 })
    expect(f.callbacks.failure).not.toHaveBeenCalled()
    f.client.dispose()
  })
  it('uploads only accepted dirty tiles and acknowledges unchanged time-only replies', async () => {
    const f = await fixture()
    f.ready()
    f.client.targetTime(8, 0, true)
    f.client.targetTime(2, 1)
    f.reply({ seconds: 8, tiles: [{ id: '0,0', mesh }], meshVersion: 2 })
    expect(f.callbacks.tiles).not.toHaveBeenCalled()
    vi.advanceTimersByTime(50)
    f.reply({
      seconds: 2,
      tiles: [{ id: '1,0', mesh }],
      reset: true,
      meshVersion: 3,
    })
    expect(f.callbacks.tiles).toHaveBeenLastCalledWith(
      [{ id: '1,0', mesh }],
      true,
      2,
      expect.any(Object),
    )
    f.client.targetTime(3, 1, true)
    f.reply({ seconds: 3, tiles: undefined, meshVersion: 3 })
    expect(f.callbacks.tiles).toHaveBeenCalledOnce()
    expect(f.callbacks.update).toHaveBeenLastCalledWith(3, expect.any(Object))
    f.client.dispose()
  })
  it('acknowledges completion without replacing an unchanged shell and does not sleep before the final target', async () => {
    const f = await fixture()
    f.ready()
    f.client.targetTime(9.99, 0, true)
    f.reply({ seconds: 9.99, meshVersion: 2 })
    f.callbacks.tiles.mockClear()
    f.client.targetTime(10, 0)
    vi.advanceTimersByTime(50)
    expect(f.sent.at(-1)).toMatchObject({ seconds: 10, meshVersion: 2 })
    f.reply({ seconds: 10, meshVersion: 2, tiles: undefined })
    expect(f.callbacks.tiles).not.toHaveBeenCalled()
    expect(f.callbacks.update).toHaveBeenLastCalledWith(
      10,
      expect.objectContaining({ remainingVolume: 1 }),
    )
    const count = f.sent.length
    vi.advanceTimersByTime(1000)
    expect(f.sent).toHaveLength(count)
    f.client.dispose()
  })
  it('rejects replies from old actions, runs, generations and sequences', async () => {
    const f = await fixture()
    for (const data of [
      { actionId: 'b' },
      { partRun: 'other' },
      { generation: 2 },
      { sequence: 0 },
    ]) {
      f.reply(data)
    }
    expect(f.callbacks.tiles).not.toHaveBeenCalled()
    expect(f.sent).toHaveLength(1)
    f.client.dispose()
  })
  it('terminates and clears deferred work on disposal and ignores held callbacks', async () => {
    const f = await fixture(),
      callback = f.worker.onmessage
    f.ready()
    f.client.targetTime(5, 0)
    const count = f.sent.length
    f.client.dispose()
    callback?.({
      data: { ...scope, type: 'failure', sequence: 1, error: 'late' },
    } as MessageEvent<RemovalReply>)
    vi.advanceTimersByTime(30000)
    expect(f.worker.terminate).toHaveBeenCalledOnce()
    expect(f.callbacks.failure).not.toHaveBeenCalled()
    expect(f.sent).toHaveLength(count)
  })
  it('can hand off an idle same-run worker, but final disposal still terminates it', async () => {
    const f = await fixture()
    f.ready()
    expect(f.client.idle).toBe(true)
    f.client.dispose(false)
    expect(f.worker.terminate).not.toHaveBeenCalled()
    expect(f.worker.onmessage).toBeNull()
    const next = new RemovalClient(
      f.worker,
      { ...scope, actionId: 'b', generation: 2 },
      f.callbacks,
    )
    next.dispose()
    expect(f.worker.terminate).toHaveBeenCalledOnce()
  })
  it('keeps preparation outside foreground ownership and transfers only cache copies within spare room', async () => {
    const f = await fixture()
    f.reply({
      type: 'ready',
      endpoint: mesh,
      edges: new Float32Array(),
      meshVersion: 0,
      stats: { pitch: 0.1, bufferBudgetBytes: LIMITS.cpuBytes - 6 * 1024 ** 2 } as AnchoredStats,
    })
    f.client.prepareAction('b', action, f.before, f.after)
    await vi.waitFor(() =>
      expect(f.sent.at(-1)).toMatchObject({ type: 'prepare', actionId: 'b', sequence: -1 }),
    )
    const request = f.sent.at(-1)!
    if (request.type === 'prepare') {
      expect(request.before).not.toBe(f.before)
      expect(request.after).not.toBe(f.after)
    }
    f.reply({ type: 'preparation', actionId: 'b', sequence: -1, cached: true, bytes: 1024 })
    expect(f.client.idle).toBe(true)
    f.client.targetTime(1, 0, true)
    expect(f.sent.at(-1)).toMatchObject({
      type: 'target',
      actionId: 'a',
      seconds: 1,
      meshVersion: 0,
    })
    expect(f.client.idle).toBe(false)
    const count = f.sent.length
    f.client.prepareAction('c', action, new ArrayBuffer(1024 ** 2), new ArrayBuffer(1024 ** 2))
    expect(f.sent).toHaveLength(count)
    expect(f.before.byteLength).toBe(16)
    f.client.dispose()
  })
  it('falls back and terminates on worker errors or watchdog expiry', async () => {
    const f = await fixture()
    vi.advanceTimersByTime(30000)
    expect(f.callbacks.failure).toHaveBeenCalledOnce()
    expect(f.worker.terminate).toHaveBeenCalledOnce()
  })
  it('admits upcoming inputs using the extra overlap room while retaining the active budget', async () => {
    const f = await fixture()
    const bufferBudgetBytes = LIMITS.cpuBytes - 6 * 1024 ** 2
    f.reply({
      type: 'ready',
      endpoint: mesh,
      edges: new Float32Array(),
      meshVersion: 0,
      stats: { pitch: 0.1, bufferBudgetBytes } as AnchoredStats,
    })
    f.client.prepareAction(
      'b',
      action,
      new ArrayBuffer(9 * 1024 ** 2),
      new ArrayBuffer(9 * 1024 ** 2),
    )
    await vi.waitFor(() => expect(f.sent.at(-1)).toMatchObject({ type: 'prepare', actionId: 'b' }))
    expect(bufferBudgetBytes).toBeLessThanOrEqual(LIMITS.cpuBytes)
    expect(f.callbacks.failure).not.toHaveBeenCalled()
    f.client.dispose()
  })
  it('copies and transfers a checkpoint pair at the 40 MiB input boundary without detaching cache bytes', async () => {
    const f = await fixture()
    f.client.dispose()
    vi.useRealTimers()
    // Idle time may never arrive on a busy page; foreground copies must still finish.
    const idle = vi.fn(() => 0)
    vi.stubGlobal('requestIdleCallback', idle)
    const worker = { ...f.worker, terminate: vi.fn(), postMessage: vi.fn() },
      client = new RemovalClient(worker, scope, f.callbacks),
      before = new ArrayBuffer(LIMITS.inputBytes / 2),
      after = new ArrayBuffer(LIMITS.inputBytes / 2)
    new Uint8Array(before)[before.byteLength - 1] = 17
    new Uint8Array(after)[after.byteLength - 1] = 29
    client.initializeAction(action, before, after)
    await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalledOnce(), { timeout: 5000 })
    const [request, transfers] = worker.postMessage.mock.calls[0] as [
      RemovalRequest,
      Array<Transferable>,
    ]
    if (request.type !== 'initialize') {
      throw new Error('Expected foreground initialization.')
    }
    expect(request.before).not.toBe(before)
    expect(request.after).not.toBe(after)
    expect(new Uint8Array(request.before).at(-1)).toBe(17)
    expect(new Uint8Array(request.after).at(-1)).toBe(29)
    expect(transfers).toContain(request.before)
    expect(transfers).toContain(request.after)
    expect(before.byteLength + after.byteLength).toBe(40 * 1024 ** 2)
    expect(f.callbacks.failure).not.toHaveBeenCalled()
    expect(idle).not.toHaveBeenCalled()
    client.dispose()
  })
  it('does not allocate checkpoint copies above its input limit', async () => {
    const f = await fixture()
    f.client.dispose()
    const worker = { ...f.worker, terminate: vi.fn(), postMessage: vi.fn() }
    const client = new RemovalClient(worker, scope, f.callbacks)
    client.initializeAction(action, new ArrayBuffer(LIMITS.inputBytes), new ArrayBuffer(1))
    expect(worker.postMessage).not.toHaveBeenCalled()
    expect(worker.terminate).toHaveBeenCalledOnce()
    expect(f.callbacks.failure).toHaveBeenLastCalledWith(
      'Stock checkpoints exceed the 40 MiB removal limit.',
    )
  })
})
