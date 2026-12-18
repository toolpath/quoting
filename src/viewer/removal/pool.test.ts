import { describe, expect, it, vi } from 'vitest'
import { RemovalWorkerPool } from './pool'
import { RemovalClient, type RemovalWorker } from './client'
import type { RemovalReply, RemovalRequest } from './protocol'
import type { PackedAction } from './action'
import { REMOVAL_LIMITS } from './limits'

const scope = { partRun: 'accepted', actionId: 'a', generation: 1 }
const foregroundBytes = REMOVAL_LIMITS.cpuBytes - 26 * 1024 ** 2
const standbyBytes = REMOVAL_LIMITS.overlapBytes - foregroundBytes
const action: PackedAction = {
  tool: { key: 'test', name: 'test', kind: 'FlatEndmill', diameter: 1, fluteLength: 1 },
  direction: [0, 0, 1],
  points: new Float64Array([0, 0, 0, 1, 0, 0]),
  sections: new Float64Array([0, 2]),
  kinds: new Uint8Array([0]),
  total: 1,
}
const initialize = (
  actionId = 'a',
  generation = 1,
): Extract<RemovalRequest, { type: 'initialize' | 'prepare' }> => ({
  ...scope,
  actionId,
  generation,
  type: 'initialize',
  sequence: 1,
  action,
  before: new ArrayBuffer(8),
  after: new ArrayBuffer(8),
})
const fixture = async (acknowledge = true) => {
  const lanes: Array<{ worker: RemovalWorker; sent: Array<RemovalRequest> }> = []
  const pool = new RemovalWorkerPool(() => {
    const sent: Array<RemovalRequest> = []
    const worker: RemovalWorker = {
      postMessage: (r) => {
        sent.push(r)
        if (acknowledge && r.type === 'room' && r.sequence < 0) {
          worker.onmessage?.(
            new MessageEvent('message', { data: { ...r, type: 'reservation', admitted: true } }),
          )
        }
      },
      terminate: vi.fn(),
      onmessage: null,
      onerror: null,
    }
    lanes.push({ worker, sent })
    return worker
  })
  pool.onmessage = vi.fn()
  const reply = (at: number, data: Partial<RemovalReply>) =>
    lanes[at]!.worker.onmessage?.(
      new MessageEvent('message', { data: { ...scope, sequence: 1, ...data } as RemovalReply }),
    )
  pool.postMessage(initialize(), [])
  await Promise.resolve()
  reply(0, {
    type: 'ready',
    stats: { bufferBudgetBytes: foregroundBytes } as Extract<
      RemovalReply,
      { type: 'ready' }
    >['stats'],
  })
  const prepare = async (actionId = 'b', priority = 0) => {
    pool.postMessage(
      { ...initialize(actionId), type: 'prepare', priority, sequence: -(priority + 1) },
      [],
    )
    await Promise.resolve()
  }
  pool.postMessage({ ...scope, type: 'lookahead', sequence: 0, actionIds: ['b', 'c'] }, [])
  return { pool, lanes, reply, prepare }
}
describe('separate preparation lane with shared ownership', () => {
  it('keeps the real client alive and progresses its preparation queue after a standby error during a seek', async () => {
    const f = await fixture()
    const callbacks = { ready: vi.fn(), acknowledged: vi.fn(), failure: vi.fn() }
    const client = new RemovalClient(f.pool, scope, callbacks)
    const input = {
      toolpath: { points: [0, 0, 0, 1, 0, 0], sections: [{ start: 0, end: 2, kind: 'Cutting' }] },
      tool: action.tool,
      direction: action.direction,
      total: 1,
    }
    try {
      client.initializeAction(input, new ArrayBuffer(16), new ArrayBuffer(16))
      await vi.waitFor(() =>
        expect(f.lanes[0]!.sent.filter((request) => request.type === 'initialize')).toHaveLength(2),
      )
      f.reply(0, {
        type: 'ready',
        seconds: 0,
        meshVersion: 1,
        stats: { bufferBudgetBytes: foregroundBytes },
      } as Partial<RemovalReply>)
      expect(client.idle).toBe(true)
      client.lookahead(['b', 'c'])
      client.prepareAction('b', input, new ArrayBuffer(16), new ArrayBuffer(16))
      await vi.waitFor(() => expect(f.lanes[1]?.sent.at(-1)).toMatchObject({ type: 'prepare' }))
      client.targetTime(0.5, 1, true)
      f.lanes[1]!.worker.onerror?.({
        message: 'Standby failed during foreground seek.',
      } as ErrorEvent)
      client.prepareAction('c', input, new ArrayBuffer(16), new ArrayBuffer(16), 1)
      expect(callbacks.failure).not.toHaveBeenCalled()
      expect(f.lanes[0]!.worker.terminate).not.toHaveBeenCalled()
      f.reply(0, {
        type: 'geometry',
        sequence: 2,
        seconds: 0.5,
        meshVersion: 2,
        stats: { bufferBudgetBytes: foregroundBytes },
      } as Partial<RemovalReply>)
      expect(callbacks.acknowledged).toHaveBeenLastCalledWith(0.5, 1)
      expect(client.idle).toBe(true)
      await vi.waitFor(() =>
        expect(f.lanes[2]?.sent.at(-1)).toMatchObject({ type: 'prepare', actionId: 'c' }),
      )
      f.lanes[0]!.worker.onerror?.({ message: 'Active worker failed.' } as ErrorEvent)
      expect(callbacks.failure).toHaveBeenCalledWith('Active worker failed.')
      expect(f.lanes[0]!.worker.terminate).toHaveBeenCalledOnce()
    } finally {
      client.dispose()
    }
  })
  it('discards a failed standby lane, frees its reservation and continues foreground targets', async () => {
    const f = await fixture()
    f.pool.onerror = vi.fn()
    await f.prepare()
    const error = { message: 'Standby worker failed to load.' } as ErrorEvent
    f.lanes[1]!.worker.onerror?.(error)
    expect(f.pool.onerror).not.toHaveBeenCalled()
    expect(f.lanes[1]!.worker.terminate).toHaveBeenCalledOnce()
    expect(f.lanes[0]!.worker.terminate).not.toHaveBeenCalled()
    expect(f.lanes[0]!.sent.at(-1)).toMatchObject({ type: 'room', bytes: 0 })
    expect(f.pool.onmessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          type: 'preparation',
          actionId: 'b',
          sequence: -1,
          cached: false,
          entries: [],
        }),
      }),
    )
    f.pool.postMessage({ ...scope, sequence: 2, type: 'target', seconds: 0.2, meshVersion: 1 }, [])
    expect(f.lanes[0]!.sent.at(-1)).toMatchObject({ type: 'target' })
    await f.prepare('c', 1)
    expect(f.lanes).toHaveLength(3)
    expect(f.lanes[2]!.sent.at(-1)).toMatchObject({ type: 'prepare', actionId: 'c' })
    f.pool.terminate()
    expect(f.lanes.every((lane) => vi.mocked(lane.worker.terminate).mock.calls.length === 1)).toBe(
      true,
    )
  })
  it('invalidates cached sessions after a standby crash', async () => {
    const f = await fixture()
    await f.prepare()
    f.reply(1, {
      type: 'preparation',
      actionId: 'b',
      sequence: -1,
      cached: true,
      bytes: 1024,
      entries: [{ actionId: 'b', bytes: 1024, priority: 0 }],
    })
    f.lanes[1]!.worker.onerror?.({ message: 'Standby crashed.' } as ErrorEvent)
    expect(f.pool.onmessage).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ entries: [] }) }),
    )
    f.pool.postMessage(initialize('b', 2), [])
    await Promise.resolve()
    expect(f.lanes[0]!.sent.at(-1)).toMatchObject({ type: 'initialize', actionId: 'b' })
    f.pool.terminate()
  })
  it('settles a pending release if the standby dies before acknowledging cancellation', async () => {
    const f = await fixture()
    await f.prepare()
    f.reply(0, { type: 'pressure' })
    expect(f.lanes[1]!.sent.at(-1)).toMatchObject({ type: 'release' })
    f.lanes[1]!.worker.onerror?.({ message: 'Standby crashed during release.' } as ErrorEvent)
    await Promise.resolve()
    await Promise.resolve()
    expect(f.lanes[0]!.sent.at(-1)).toMatchObject({ type: 'room', bytes: 0 })
    await f.prepare('c', 1)
    expect(f.lanes[2]!.sent.at(-1)).toMatchObject({ type: 'prepare', actionId: 'c' })
    f.pool.terminate()
  })
  it('does not send preparation to a dead lane if reservation acknowledgment arrives late', async () => {
    const f = await fixture(false)
    f.pool.onerror = vi.fn()
    await f.prepare()
    const reservation = f.lanes[0]!.sent.at(-1)!
    f.lanes[1]!.worker.onerror?.({ message: 'Standby failed.' } as ErrorEvent)
    f.reply(0, { type: 'reservation', sequence: reservation.sequence, admitted: true })
    await Promise.resolve()
    expect(f.pool.onerror).not.toHaveBeenCalled()
    expect(f.lanes[1]!.sent).toHaveLength(0)
    expect(f.lanes[0]!.sent.at(-1)).toMatchObject({ type: 'room', bytes: 0 })
    f.pool.terminate()
  })
  it('still reports foreground worker errors', async () => {
    const f = await fixture()
    f.pool.onerror = vi.fn()
    const error = { message: 'Active worker crashed.' } as ErrorEvent
    f.lanes[0]!.worker.onerror?.(error)
    expect(f.pool.onerror).toHaveBeenCalledWith(error)
    f.pool.terminate()
  })
  it('finishes handoff if the former foreground dies with an outstanding room reservation', async () => {
    const f = await fixture(false)
    f.pool.onerror = vi.fn()
    await f.prepare()
    expect(f.lanes[0]!.sent.at(-1)).toMatchObject({ type: 'room' })
    // The pending lane is promoted; its former foreground is now optional and being released.
    f.pool.postMessage(initialize('b', 2), [])
    expect(f.lanes[0]!.sent.at(-1)).toMatchObject({ type: 'release' })
    f.lanes[0]!.worker.onerror?.({
      message: 'Former foreground crashed during handoff.',
    } as ErrorEvent)
    await Promise.resolve()
    await Promise.resolve()
    expect(f.pool.onerror).not.toHaveBeenCalled()
    expect(f.lanes[0]!.worker.terminate).toHaveBeenCalledOnce()
    expect(f.lanes[1]!.sent.at(-1)).toMatchObject({
      type: 'initialize',
      actionId: 'b',
      generation: 2,
    })
    f.pool.terminate()
  })
  it('caps an individual preparation at the simulation budget even with more overlap room', async () => {
    const f = await fixture()
    f.reply(0, {
      type: 'geometry',
      stats: { bufferBudgetBytes: 16 * 1024 ** 2 },
    } as Partial<RemovalReply>)
    await f.prepare()
    expect(f.lanes[1]!.sent.at(-1)).toMatchObject({
      type: 'prepare',
      room: REMOVAL_LIMITS.cpuBytes,
    })
    expect(f.lanes[0]!.sent.at(-1)).toMatchObject({
      type: 'room',
      bytes: REMOVAL_LIMITS.cpuBytes + REMOVAL_LIMITS.standbyScratchBytes,
    })
    f.pool.terminate()
  })
  it('pauses standby CPU immediately throughout interrupted paused seeks and resumes after replay', async () => {
    const f = await fixture()
    await f.prepare()
    const target = (sequence: number) =>
      f.pool.postMessage({ ...scope, sequence, type: 'target', seconds: 0.2, meshVersion: 1 }, [])
    target(2)
    expect(f.lanes[1]!.sent.at(-1)).toMatchObject({ type: 'permit', milliseconds: 0 })
    f.pool.reportFrame(16, 0, false, 100)
    expect(f.lanes[1]!.sent.at(-1)).toMatchObject({ type: 'permit', milliseconds: 0 })
    f.reply(0, { type: 'interrupted', sequence: 2 })
    expect(f.lanes[1]!.sent.at(-1)).toMatchObject({ type: 'permit', milliseconds: 0 })
    target(3)
    f.reply(0, {
      type: 'geometry',
      sequence: 2,
      stats: { bufferBudgetBytes: foregroundBytes },
    } as Partial<RemovalReply>)
    expect(f.lanes[1]!.sent.at(-1)).toMatchObject({ type: 'permit', milliseconds: 0 })
    f.reply(0, {
      type: 'geometry',
      sequence: 3,
      stats: { bufferBudgetBytes: foregroundBytes },
    } as Partial<RemovalReply>)
    expect(f.lanes[1]!.sent.at(-1)).toMatchObject({ type: 'permit', milliseconds: 2 })
    f.pool.terminate()
  })
  it('does not restart speculation if reservation admission finishes during a paused seek', async () => {
    const f = await fixture(false)
    await f.prepare()
    const reservation = f.lanes[0]!.sent.at(-1)!
    f.pool.postMessage({ ...scope, sequence: 2, type: 'target', seconds: 0.2, meshVersion: 1 }, [])
    f.reply(0, { type: 'reservation', sequence: reservation.sequence, admitted: true })
    await Promise.resolve()
    expect(f.lanes[1]!.sent.find((r) => r.type === 'permit')).toMatchObject({ milliseconds: 0 })
    f.pool.terminate()
  })
  it('does not start speculation until foreground reservation is acknowledged', async () => {
    const f = await fixture(false)
    await f.prepare()
    const reservation = f.lanes[0]!.sent.at(-1)!
    expect(reservation).toMatchObject({ type: 'room', bytes: standbyBytes })
    expect(f.lanes[1]!.sent).toHaveLength(0)
    f.reply(0, { type: 'reservation', sequence: reservation.sequence, admitted: true })
    await Promise.resolve()
    expect(f.lanes[1]!.sent.at(-1)).toMatchObject({
      type: 'prepare',
      room: standbyBytes - REMOVAL_LIMITS.standbyScratchBytes,
      scratchBytes: 512 * 1024,
    })
    f.pool.terminate()
  })
  it('rejects speculation when the foreground has grown since its last reported budget', async () => {
    const f = await fixture(false)
    await f.prepare()
    const reservation = f.lanes[0]!.sent.at(-1)!
    f.reply(0, { type: 'reservation', sequence: reservation.sequence, admitted: false })
    await Promise.resolve()
    expect(f.lanes[1]!.sent).toHaveLength(0)
    expect(f.lanes[0]!.sent.at(-1)).toMatchObject({ type: 'room', bytes: 0 })
    expect(f.pool.onmessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ type: 'preparation', cached: false }),
      }),
    )
    f.pool.terminate()
  })
  it('keeps obsolete cached bytes charged until lookahead eviction is acknowledged', async () => {
    const f = await fixture()
    await f.prepare()
    f.reply(1, {
      type: 'preparation',
      actionId: 'b',
      sequence: -1,
      cached: true,
      bytes: 8 * 1024 ** 2,
      entries: [{ actionId: 'b', bytes: 8 * 1024 ** 2, priority: 0 }],
    })
    f.pool.postMessage({ ...scope, type: 'lookahead', sequence: 0, actionIds: [] }, [])
    expect(f.lanes[0]!.sent.at(-1)).toMatchObject({ type: 'room', bytes: 8 * 1024 ** 2 })
    f.reply(1, { type: 'preparation', sequence: 0, cached: false, bytes: 0, entries: [] })
    expect(f.lanes[0]!.sent.at(-1)).toMatchObject({ type: 'room', bytes: 0 })
    f.pool.terminate()
  })
  it('keeps foreground targets isolated and reserves standby work under the shared overlap gate', async () => {
    const f = await fixture()
    await f.prepare()
    expect(f.lanes).toHaveLength(2)
    expect(f.lanes[1]!.sent.at(-1)).toMatchObject({
      type: 'prepare',
      room: standbyBytes - REMOVAL_LIMITS.standbyScratchBytes,
      parentActionId: 'a',
    })
    expect(f.lanes[0]!.sent.at(-1)).toMatchObject({ type: 'room', bytes: standbyBytes })
    f.pool.postMessage({ ...scope, sequence: 2, type: 'target', seconds: 0.2, meshVersion: 1 }, [])
    expect(f.lanes[0]!.sent.at(-1)).toMatchObject({ type: 'target' })
    expect(f.lanes[1]!.sent.some((r) => r.type === 'target')).toBe(false)
    f.reply(1, {
      type: 'preparation',
      actionId: 'b',
      sequence: -1,
      cached: true,
      bytes: 8 * 1024 ** 2,
      entries: [{ actionId: 'b', bytes: 8 * 1024 ** 2, priority: 0 }],
    })
    expect(f.lanes[0]!.sent.at(-1)).toMatchObject({ type: 'room', bytes: 8 * 1024 ** 2 })
    f.pool.terminate()
  })
  it('promotes the prepared worker without copying session state or creating another worker', async () => {
    const f = await fixture()
    await f.prepare()
    f.reply(1, {
      type: 'preparation',
      actionId: 'b',
      sequence: -1,
      cached: true,
      bytes: 8 * 1024 ** 2,
      entries: [{ actionId: 'b', bytes: 8 * 1024 ** 2, priority: 0 }],
    })
    f.pool.postMessage(initialize('b', 2), [])
    const release = f.lanes[0]!.sent.at(-1)!
    expect(release.type).toBe('release')
    expect(f.lanes[1]!.sent.at(-1)?.type).not.toBe('initialize')
    f.reply(0, { type: 'released', sequence: release.sequence })
    await Promise.resolve()
    await Promise.resolve()
    expect(f.lanes[1]!.sent.at(-1)).toMatchObject({
      type: 'initialize',
      actionId: 'b',
      generation: 2,
    })
    f.pool.postMessage(
      {
        ...scope,
        actionId: 'b',
        generation: 2,
        type: 'target',
        sequence: 2,
        seconds: 0.5,
        meshVersion: 1,
      },
      [],
    )
    expect(f.lanes[1]!.sent.at(-1)?.type).toBe('target')
    expect(f.lanes).toHaveLength(2)
    f.pool.terminate()
    expect(f.lanes.every((lane) => vi.mocked(lane.worker.terminate).mock.calls.length === 1)).toBe(
      true,
    )
  })
  it('does not release the memory reservation until the standby worker confirms cancellation', async () => {
    const f = await fixture()
    await f.prepare()
    f.reply(0, { type: 'pressure' })
    const release = f.lanes[1]!.sent.at(-1)!
    expect(release.type).toBe('release')
    expect(f.lanes[0]!.sent.at(-1)).toMatchObject({ type: 'room', bytes: standbyBytes })
    f.reply(1, {
      type: 'preparation',
      actionId: 'b',
      sequence: -1,
      cached: true,
      bytes: 8 * 1024 ** 2,
    })
    expect(f.lanes[0]!.sent.at(-1)).toMatchObject({ type: 'room', bytes: standbyBytes })
    f.reply(1, { type: 'released', sequence: release.sequence })
    await Promise.resolve()
    await Promise.resolve()
    expect(f.lanes[0]!.sent.at(-1)).toMatchObject({ type: 'room', bytes: 0 })
    f.pool.terminate()
  })
  it('backs preparation off after real frame/stock lag spikes, then restores its allowance', async () => {
    const f = await fixture()
    await f.prepare()
    for (let i = 0; i < 20; i++) {
      f.pool.reportFrame(16.7, 40, true, i * 50)
    }
    f.pool.reportFrame(80, 200, true, 1000)
    expect(f.lanes[1]!.sent.at(-1)).toMatchObject({ type: 'permit', milliseconds: 0 })
    f.pool.reportFrame(16.7, 40, true, 1200)
    expect(f.lanes[1]!.sent.at(-1)).toMatchObject({ type: 'permit', milliseconds: 1 })
    f.pool.reportFrame(16.7, 40, false, 1300)
    expect(f.lanes[1]!.sent.at(-1)).toMatchObject({ type: 'permit', milliseconds: 2 })
    f.pool.terminate()
  })
})
