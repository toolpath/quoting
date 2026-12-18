import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RemovalReply, RemovalRequest } from './protocol'
import type { PackedAction } from './action'
import { boxMesh } from './test-support'
import { REMOVAL_LIMITS as LIMITS } from './limits'

vi.mock('./glb', () => ({
  stockTrianglesAsync: async (bytes: ArrayBuffer) => {
    const mesh = boxMesh(),
      after = new Uint8Array(bytes)[0] === 2
    return {
      ...mesh,
      positions: mesh.positions.map((v, i) => (v / 20) * (after && i % 3 === 2 ? 0.5 : 1)),
    }
  },
  stockTriangles: (bytes: ArrayBuffer) => {
    const mesh = boxMesh(),
      after = new Uint8Array(bytes)[0] === 2
    return {
      ...mesh,
      positions: mesh.positions.map((v, i) => (v / 20) * (after && i % 3 === 2 ? 0.5 : 1)),
    }
  },
}))
vi.mock('./endpoint', () => ({
  prepareEndpointAsync: async () => ({
    mesh: {
      positions: new Float32Array(9),
      normals: new Float32Array(9),
      indices: new Uint32Array([0, 1, 2]),
    },
    edges: new Float32Array(),
  }),
  prepareEndpoint: () => ({
    mesh: {
      positions: new Float32Array(9),
      normals: new Float32Array(9),
      indices: new Uint32Array([0, 1, 2]),
    },
    edges: new Float32Array(),
  }),
}))
const input = (actionId = 'a', generation = 1, type: 'initialize' | 'prepare' = 'initialize') => {
  const action: PackedAction = {
    tool: { key: 'test', name: 'test', kind: 'FlatEndmill', diameter: 1, fluteLength: 1 },
    direction: [0, 0, 1],
    points: new Float64Array([0, 1, 0.5, 3, 1, 0.5]),
    sections: new Float64Array([0, 2]),
    kinds: new Uint8Array([0]),
    total: 1,
  }
  return {
    partRun: 'accepted',
    actionId,
    generation,
    sequence: type === 'prepare' ? 0 : 1,
    type,
    action,
    before: new Uint8Array([1, 0, 0, 0]).buffer,
    after: new Uint8Array([2, 0, 0, 0]).buffer,
  }
}
const fixture = async () => {
  const replies: Array<RemovalReply> = []
  const worker = {
    onmessage: null as ((event: MessageEvent<RemovalRequest>) => Promise<void>) | null,
    postMessage: (reply: RemovalReply) => replies.push(reply),
  }
  vi.stubGlobal('self', worker)
  vi.resetModules()
  await import('./worker')
  return {
    replies,
    send: (data: RemovalRequest) => worker.onmessage!({ data } as MessageEvent<RemovalRequest>),
  }
}
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
describe('pooled production removal worker', () => {
  it('rejects oversized combined checkpoint input before decoding with the same limit as the client', async () => {
    const f = await fixture(),
      decode = vi.spyOn(await import('./glb'), 'stockTrianglesAsync')
    await f.send({
      ...input(),
      before: new ArrayBuffer(LIMITS.inputBytes),
      after: new ArrayBuffer(1),
    })
    expect(decode).not.toHaveBeenCalled()
    expect(f.replies.at(-1)).toMatchObject({
      type: 'failure',
      error: 'Stock checkpoints exceed the 40 MiB removal limit.',
    })
  })
  it('honors zero standby permits while paused, then resumes the same preparation', async () => {
    const f = await fixture()
    await f.send(input())
    const { AdaptiveAnchoredSession: Session } = await import('./adaptive-anchored')
    const prepare = vi.spyOn(Session.prototype, 'prepare')
    await f.send({ ...input(), type: 'permit', milliseconds: 0 })
    await f.send(input('b', 1, 'prepare'))
    await new Promise<void>((resolve) => setTimeout(resolve, 40))
    expect(prepare).not.toHaveBeenCalled()
    expect(f.replies.some((r) => r.type === 'preparation')).toBe(false)
    await f.send({ ...input(), type: 'permit', milliseconds: 2 })
    await vi.waitFor(
      () => expect(f.replies.at(-1)).toMatchObject({ type: 'preparation', cached: true }),
      { interval: 1 },
    )
    expect(prepare).toHaveBeenCalledOnce()
  })
  it('can cancel zero-permit paused preparation without releasing a cached session', async () => {
    const f = await fixture()
    await f.send(input())
    await f.send(input('b', 1, 'prepare'))
    await vi.waitFor(
      () => expect(f.replies.at(-1)).toMatchObject({ type: 'preparation', cached: true }),
      { interval: 1 },
    )
    await f.send({ ...input(), type: 'permit', milliseconds: 0 })
    await f.send({ ...input('c', 1, 'prepare'), priority: 1 })
    await f.send({ ...input(), type: 'lookahead', actionIds: ['b'] })
    await vi.waitFor(
      () =>
        expect(f.replies.at(-1)).toMatchObject({
          type: 'preparation',
          actionId: 'c',
          cached: false,
        }),
      { interval: 1 },
    )
    await f.send({ ...input('b', 1, 'prepare'), cacheOnly: true })
    expect(f.replies.at(-1)).toMatchObject({ type: 'preparation', cached: true })
  })
  it.each(['points', 'sections', 'kinds', 'tool', 'direction', 'total'] as const)(
    'rejects prepared cache reuse when packed %s differs and preserves the original cache',
    async (field) => {
      const f = await fixture()
      await f.send(input())
      await f.send(input('b', 1, 'prepare'))
      await vi.waitFor(
        () => expect(f.replies.some((r) => r.type === 'preparation' && r.cached)).toBe(true),
        { interval: 1 },
      )
      const changed = input('b', 1, 'prepare')
      switch (field) {
        case 'points':
          changed.action.points[0]! += 0.1
          break
        case 'sections':
          changed.action.sections[1] = 1
          break
        case 'kinds':
          changed.action.kinds[0] = 1
          break
        case 'tool':
          changed.action.tool.fluteLength = 2
          break
        case 'direction':
          changed.action.direction[0] = 0.1
          break
        case 'total':
          changed.action.total = 2
          break
      }
      await f.send({ ...changed, cacheOnly: true })
      expect(f.replies.at(-1)).toMatchObject({ type: 'preparation', cached: false })
      await f.send({ ...input('b', 1, 'prepare'), cacheOnly: true })
      expect(f.replies.at(-1)).toMatchObject({ type: 'preparation', cached: true })
    },
  )
  it('waits for foreground work to unwind before acknowledging a physical-lane release', async () => {
    const f = await fixture()
    await f.send(input())
    const { AdaptiveAnchoredSession } = await import('./adaptive-anchored')
    const target = AdaptiveAnchoredSession.prototype.target
    let unblock: () => void = () => {}
    const pending = new Promise<void>((resolve) => {
      unblock = resolve
    })
    vi.spyOn(AdaptiveAnchoredSession.prototype, 'target').mockImplementation(async function (
      this: InstanceType<typeof AdaptiveAnchoredSession>,
      ...args
    ) {
      await pending
      return target.apply(this, args)
    })
    const foreground = f.send({
      ...input(),
      type: 'target',
      sequence: 2,
      seconds: 0.5,
      meshVersion: 0,
    })
    const release = f.send({ ...input(), type: 'release', sequence: -100 })
    await Promise.resolve()
    expect(f.replies.some((r) => r.type === 'released')).toBe(false)
    unblock()
    await foreground
    await release
    expect(f.replies.at(-1)).toMatchObject({ type: 'released', sequence: -100 })
    await f.send(input('d', 2))
    expect(f.replies.at(-1)).toMatchObject({ type: 'ready', prepared: false })
  })
  it('acknowledges shared overlap room without enlarging the foreground simulation budget', async () => {
    const f = await fixture()
    await f.send(input())
    const ready = f.replies.at(-1) as Extract<RemovalReply, { type: 'ready' }>
    expect(ready.stats.bufferBudgetBytes).toBeLessThanOrEqual(LIMITS.cpuBytes)
    const bytes = LIMITS.overlapBytes - ready.stats.bufferBudgetBytes
    await f.send({ ...input(), type: 'room', sequence: -10, bytes })
    expect(f.replies.at(-1)).toMatchObject({ type: 'reservation', admitted: true })
    await f.send({ ...input(), type: 'room', sequence: -11, bytes: bytes + 1 })
    expect(f.replies.at(-1)).toMatchObject({ type: 'reservation', admitted: false })
    await f.send({ ...input(), type: 'room', sequence: -12, bytes: 0 })
    expect(f.replies.at(-1)).toMatchObject({ type: 'reservation', admitted: true })
  })
  it('retains exact farther preparation on activation and validates active-lane cache hits', async () => {
    const f = await fixture()
    await f.send(input())
    await f.send(input('b', 1, 'prepare'))
    await vi.waitFor(
      () =>
        expect(
          f.replies.some((r) => r.type === 'preparation' && r.actionId === 'b' && r.cached),
        ).toBe(true),
      { interval: 1 },
    )
    await f.send({ ...input('c', 1, 'prepare'), priority: 1 })
    await vi.waitFor(
      () =>
        expect(
          f.replies.some((r) => r.type === 'preparation' && r.actionId === 'c' && r.cached),
        ).toBe(true),
      { interval: 1 },
    )
    await f.send(input('b', 2))
    await f.send({ ...input('b', 2), type: 'lookahead', actionIds: ['c'], sequence: 0 })
    await f.send({ ...input('c', 2, 'prepare'), priority: 0, cacheOnly: true })
    expect(f.replies.at(-1)).toMatchObject({
      type: 'preparation',
      cached: true,
      entries: [expect.objectContaining({ actionId: 'c', priority: 0 })],
    })
    const mismatch = input('c', 2, 'prepare')
    mismatch.action.points[0]! += 0.1
    await f.send({ ...mismatch, cacheOnly: true })
    expect(f.replies.at(-1)).toMatchObject({ type: 'preparation', cached: false })
  })
  it('constructs packed timelines on the standby worker and reuses them at exact activation', async () => {
    const f = await fixture(),
      { packAction } = await import('./action')
    const raw = input('b'),
      action = {
        toolpath: {
          points: Array.from(raw.action.points),
          sections: [{ start: 0, end: 2, kind: 'Cutting' }],
        },
        tool: raw.action.tool,
        direction: raw.action.direction,
        total: 1,
      }
    const packed = await packAction(action, async () => {})
    const pending = {
      ...raw,
      type: 'prepare' as const,
      sequence: -1,
      action: packed,
      room: 30 * 1024 ** 2,
      parentActionId: 'a',
    }
    await f.send(pending)
    await vi.waitFor(
      () => expect(f.replies.some((r) => r.type === 'preparation' && r.cached)).toBe(true),
      { interval: 1 },
    )
    const build = vi.spyOn(await import('./action'), 'unpackActionJob')
    await f.send({
      ...input('b', 2),
      action: await packAction(action, async () => {}),
    })
    expect(build).not.toHaveBeenCalled()
    expect(f.replies.at(-1)).toMatchObject({ type: 'ready', prepared: true })
    const changed = await packAction(action, async () => {})
    changed.points[0] = 0.1
    await f.send({ ...input('b', 3), action: changed })
    expect(build).toHaveBeenCalledOnce()
    expect(f.replies.at(-1)).toMatchObject({ type: 'ready', prepared: false })
  })
  it.each([2, 0])(
    'promotes exact in-flight preparation even with a %i ms standby permit',
    async (milliseconds) => {
      const f = await fixture()
      await f.send(input())
      const { AdaptiveAnchoredSession: Session } = await import('./adaptive-anchored')
      const original = Session.prototype.prepare
      let release: () => void = () => {}
      const gate = new Promise<void>((resolve) => {
        release = resolve
      })
      const prepare = vi.spyOn(Session.prototype, 'prepare').mockImplementation(async function (
        this: InstanceType<typeof Session>,
        ...args
      ) {
        await gate
        return original.apply(this, args)
      })
      const endpoint = vi.spyOn(await import('./endpoint'), 'prepareEndpoint')
      await f.send(input('b', 1, 'prepare'))
      await vi.waitFor(() => expect(prepare).toHaveBeenCalledOnce(), { interval: 1 })
      await f.send({ ...input(), type: 'permit', milliseconds })
      const handoff = f.send({ ...input('b', 2), playing: true })
      release()
      await handoff
      expect(prepare).toHaveBeenCalledOnce()
      expect(endpoint).not.toHaveBeenCalled()
      expect(f.replies.at(-1)).toMatchObject({
        type: 'ready',
        actionId: 'b',
        prepared: true,
        stats: { preparation: { inflightAdopted: 1 } },
      })
    },
  )
  it('rejects in-flight adoption when any checkpoint byte changes', async () => {
    const f = await fixture()
    await f.send(input())
    const { AdaptiveAnchoredSession: Session } = await import('./adaptive-anchored')
    const original = Session.prototype.prepare
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const prepare = vi.spyOn(Session.prototype, 'prepare').mockImplementation(async function (
      this: InstanceType<typeof Session>,
      ...args
    ) {
      await gate
      return original.apply(this, args)
    })
    await f.send(input('b', 1, 'prepare'))
    await vi.waitFor(() => expect(prepare).toHaveBeenCalledOnce(), { interval: 1 })
    const changed = input('b', 2)
    new Uint8Array(changed.after)[3] = 1
    const handoff = f.send(changed)
    release()
    await handoff
    expect(f.replies.at(-1)).toMatchObject({
      type: 'ready',
      prepared: false,
      stats: { preparation: { inflightAdopted: 0 } },
    })
  })
  it('prepares in foreground-prioritized slices during playback without waiting for a pause', async () => {
    const f = await fixture()
    const { AdaptiveAnchoredSession: Session } = await import('./adaptive-anchored')
    const prepare = vi.spyOn(Session.prototype, 'prepare')
    await f.send({ ...input(), playing: true })
    await f.send(input('b', 1, 'prepare'))
    await f.send({
      partRun: 'accepted',
      actionId: 'a',
      generation: 1,
      sequence: 2,
      type: 'target',
      seconds: 0.7,
      meshVersion: 1,
    })
    expect(f.replies.at(-1)).toMatchObject({ type: 'geometry', seconds: 0.7 })
    await f.send({
      partRun: 'another-run',
      actionId: 'a',
      generation: 1,
      sequence: 0,
      type: 'activity',
      playing: false,
    })
    await vi.waitFor(
      () => expect(f.replies.some((r) => r.type === 'preparation' && r.cached)).toBe(true),
      { interval: 1 },
    )
    expect(prepare).toHaveBeenCalledOnce()
  })
  it('can cancel suspended optional preparation without waiting for playback to stop', async () => {
    const f = await fixture()
    await f.send({ ...input(), playing: true })
    await f.send(input('b', 1, 'prepare'))
    await f.send({
      partRun: 'accepted',
      actionId: 'a',
      generation: 1,
      sequence: 0,
      type: 'lookahead',
      actionIds: [],
    })
    await vi.waitFor(
      () => expect(f.replies.some((r) => r.type === 'preparation' && !r.cached)).toBe(true),
      { interval: 1 },
    )
    await f.send({ ...input('b', 2), playing: true })
    expect(f.replies.at(-1)).toMatchObject({ type: 'ready', prepared: false })
  })
  it('retains a farther action that arrived first when both sessions fit', async () => {
    const f = await fixture()
    await f.send(input())
    await f.send({ ...input('c', 1, 'prepare'), priority: 1 })
    await vi.waitFor(
      () =>
        expect(
          f.replies.some((r) => r.type === 'preparation' && r.actionId === 'c' && r.cached),
        ).toBe(true),
      { interval: 1 },
    )
    await f.send({ ...input('b', 1, 'prepare'), priority: 0 })
    await vi.waitFor(
      () =>
        expect(
          f.replies.some((r) => r.type === 'preparation' && r.actionId === 'b' && r.cached),
        ).toBe(true),
      { interval: 1 },
    )
    await f.send(input('b', 2))
    expect(f.replies.at(-1)).toMatchObject({ type: 'ready', prepared: true })
    await f.send(input('c', 3))
    expect(f.replies.at(-1)).toMatchObject({ type: 'ready', prepared: true })
  })
  it('evicts a farther cache before retrying nearer shared-room pressure with fresh exact state', async () => {
    const f = await fixture()
    await f.send(input())
    const { AdaptiveAnchoredSession: Session } = await import('./adaptive-anchored')
    const { RemovalBudgetError: BudgetError } = await import('./errors')
    const actual = Session.prototype.prepare
    const instances: Array<InstanceType<typeof Session>> = []
    vi.spyOn(Session.prototype, 'prepare').mockImplementation(async function (
      this: InstanceType<typeof Session>,
      room: number,
    ) {
      instances.push(this)
      const bytes = await actual.call(this, room)
      if (instances.length === 2) {
        throw new BudgetError('Optional preparation needs room.', 'shared-room')
      }
      return bytes
    })
    await f.send({
      ...input('c', 1, 'prepare'),
      priority: 1,
      room: 100 * 1024 ** 2,
      parentActionId: 'a',
    })
    await vi.waitFor(
      () =>
        expect(
          f.replies.some((r) => r.type === 'preparation' && r.actionId === 'c' && r.cached),
        ).toBe(true),
      { interval: 1 },
    )
    await f.send({ ...input('b', 1, 'prepare'), priority: 0 })
    await vi.waitFor(
      () =>
        expect(
          f.replies.some((r) => r.type === 'preparation' && r.actionId === 'b' && r.cached),
        ).toBe(true),
      { interval: 1 },
    )
    expect(instances).toHaveLength(3)
    expect(instances[1]).not.toBe(instances[2])
    await f.send(input('b', 2))
    expect(f.replies.at(-1)).toMatchObject({ type: 'ready', prepared: true })
    await f.send(input('c', 3))
    expect(f.replies.at(-1)).toMatchObject({ type: 'ready', prepared: false })
  })
  it('retains two exact sessions through successive same-run autoplay handoffs', async () => {
    const f = await fixture()
    await f.send(input())
    await f.send({ ...input('b', 1, 'prepare'), priority: 0 })
    await vi.waitFor(
      () =>
        expect(
          f.replies.some((r) => r.type === 'preparation' && r.actionId === 'b' && r.cached),
        ).toBe(true),
      { interval: 1 },
    )
    await f.send({ ...input('c', 1, 'prepare'), priority: 1 })
    await vi.waitFor(
      () =>
        expect(
          f.replies.some((r) => r.type === 'preparation' && r.actionId === 'c' && r.cached),
        ).toBe(true),
      { interval: 1 },
    )
    await f.send(input('b', 2))
    expect(f.replies.at(-1)).toMatchObject({ type: 'ready', actionId: 'b', prepared: true })
    await f.send({ ...input('c', 2, 'prepare'), priority: 0 })
    expect(f.replies.at(-1)).toMatchObject({ type: 'preparation', actionId: 'c', cached: true })
    await f.send(input('c', 3))
    expect(f.replies.at(-1)).toMatchObject({ type: 'ready', actionId: 'c', prepared: true })
  })
  it('declines farther preparation under the shared gate without evicting the nearer cache', async () => {
    const f = await fixture()
    await f.send(input())
    const { AdaptiveAnchoredSession: Session } = await import('./adaptive-anchored')
    const prepare = Session.prototype.prepare
    const rooms: Array<number> = []
    vi.spyOn(Session.prototype, 'prepare').mockImplementation(async function (
      this: InstanceType<typeof Session>,
      room: number,
    ) {
      rooms.push(room)
      await prepare.call(this, room)
      return Math.floor(rooms[0]! * 0.7)
    })
    await f.send({
      ...input('b', 1, 'prepare'),
      priority: 0,
      room: 100 * 1024 ** 2,
      parentActionId: 'a',
    })
    await vi.waitFor(
      () =>
        expect(
          f.replies.some((r) => r.type === 'preparation' && r.actionId === 'b' && r.cached),
        ).toBe(true),
      { interval: 1 },
    )
    await f.send({ ...input('c', 1, 'prepare'), priority: 1 })
    await vi.waitFor(
      () =>
        expect(
          f.replies.some((r) => r.type === 'preparation' && r.actionId === 'c' && !r.cached),
        ).toBe(true),
      { interval: 1 },
    )
    expect(rooms[0]! - rooms[1]!).toBe(Math.floor(rooms[0]! * 0.7))
    await f.send(input('b', 2))
    expect(f.replies.at(-1)).toMatchObject({ type: 'ready', actionId: 'b', prepared: true })
  })
  it('cancels optional preparation when lookahead is cleared and isolates another run', async () => {
    const f = await fixture()
    await f.send(input())
    await f.send(input('b', 1, 'prepare'))
    await f.send({
      partRun: 'accepted',
      actionId: 'a',
      generation: 1,
      sequence: 0,
      type: 'lookahead',
      actionIds: [],
    })
    await vi.waitFor(
      () =>
        expect(
          f.replies.some((r) => r.type === 'preparation' && r.actionId === 'b' && !r.cached),
        ).toBe(true),
      { interval: 1 },
    )
    await f.send(input('b', 1, 'prepare'))
    await vi.waitFor(
      () =>
        expect(
          f.replies.some((r) => r.type === 'preparation' && r.actionId === 'b' && r.cached),
        ).toBe(true),
      { interval: 1 },
    )
    await f.send({ ...input('b', 2), partRun: 'another-run' })
    expect(f.replies.at(-1)).toMatchObject({
      type: 'ready',
      prepared: false,
      partRun: 'another-run',
    })
  })
  it('queues a newer initialization instead of failing an action change during old work', async () => {
    const f = await fixture()
    const old = f.send(input())
    await f.send(input('b', 2))
    await old
    await vi.waitFor(
      () => expect(f.replies.some((r) => r.type === 'ready' && r.actionId === 'b')).toBe(true),
      { interval: 1 },
    )
    expect(f.replies.filter((r) => r.type === 'failure')).toEqual([])
  })
  it('uses prepared grids only when run, action, exact checkpoint bytes and complete job agree', async () => {
    const f = await fixture()
    // Import after resetModules so spies observe the same modules as the production worker.
    const { AnchoredSession: Session } = await import('./anchored')
    const validate = vi.spyOn(await import('./glb'), 'stockTrianglesAsync')
    await f.send(input())
    const actual = Session.prototype.initialize
    let prepared = false
    vi.spyOn(Session.prototype, 'initialize').mockImplementation(async function (
      this: InstanceType<typeof Session>,
      ...args
    ) {
      await actual.apply(this, args)
      if (args[0]) {
        prepared = true
      }
    })
    await f.send(input('b', 1, 'prepare'))
    await vi.waitFor(() => expect(prepared).toBe(true), { interval: 1 })
    validate.mockClear()
    await f.send(input('b', 2))
    expect(f.replies.at(-1)).toMatchObject({
      type: 'ready',
      actionId: 'b',
      generation: 2,
      prepared: true,
    })
    expect(validate).not.toHaveBeenCalled()
    prepared = false
    await f.send(input('c', 2, 'prepare'))
    await vi.waitFor(() => expect(prepared).toBe(true), { interval: 1 })
    validate.mockClear()
    const changed = input('c', 3)
    new Uint8Array(changed.before)[3] = 1
    await f.send(changed)
    // The changed before checkpoint cannot adopt prepared grids. The unchanged after checkpoint
    // may still reuse its immutable decode; exact-input validation is not weakened.
    expect(validate).toHaveBeenCalledTimes(1)
    expect(f.replies.at(-1)).toMatchObject({ type: 'ready', actionId: 'c' })
  })
  it('ignores oversized preparation but still initializes that selected action normally', async () => {
    const f = await fixture()
    await f.send(input())
    const next = input('b', 1, 'prepare')
    next.before = new Uint8Array(4 * 1024 ** 2).buffer
    next.after = new Uint8Array(4 * 1024 ** 2).buffer
    new Uint8Array(next.before)[0] = 1
    new Uint8Array(next.after)[0] = 2
    await f.send(next)
    await f.send({ ...next, type: 'initialize', sequence: 1, generation: 2 })
    expect(f.replies.at(-1)).toMatchObject({ type: 'ready', actionId: 'b' })
  })
  it('prioritizes foreground targets while upcoming grids are being prepared', async () => {
    const f = await fixture()
    await f.send(input())
    await f.send(input('b', 1, 'prepare'))
    await f.send({
      partRun: 'accepted',
      actionId: 'a',
      generation: 1,
      sequence: 2,
      type: 'target',
      seconds: 0.7,
      meshVersion: 1,
    })
    expect(f.replies.at(-1)).toMatchObject({ type: 'geometry', actionId: 'a', seconds: 0.7 })
    await vi.waitFor(
      () => expect(f.replies.some((r) => r.type === 'preparation' && r.cached)).toBe(true),
      { interval: 1 },
    )
    expect(f.replies.filter((r) => r.type === 'failure')).toEqual([])
  })
})
