import { afterEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { DexelGrid, validateClosedStockAsync, validateClosedStock } from './dexels'
import { boxMesh } from './test-support'
import { prepareEndpoint, prepareEndpointAsync } from './endpoint'
import { finishWork, runWork, sortWork, copyBufferAsync, yieldTask, budgetedYield } from './work'
import { stockTriangles, stockTrianglesAsync } from './glb'
import {
  playbackJob,
  playbackJobAsync,
  packAction,
  unpackActionJob,
  preparationActionBytes,
} from './action'
import type { RemovalAction } from './action'

afterEach(() => vi.restoreAllMocks())
const immediate = async () => {}
const fixture = () => {
  const source = boxMesh(),
    positions = source.positions,
    indices = source.indices
  const json = new TextEncoder().encode(
    JSON.stringify({
      asset: { version: '2.0' },
      buffers: [{ byteLength: positions.byteLength + indices.byteLength }],
      bufferViews: [
        { buffer: 0, byteOffset: 0, byteLength: positions.byteLength },
        { buffer: 0, byteOffset: positions.byteLength, byteLength: indices.byteLength },
      ],
      accessors: [
        { bufferView: 0, componentType: 5126, count: positions.length / 3, type: 'VEC3' },
        { bufferView: 1, componentType: 5125, count: indices.length, type: 'SCALAR' },
      ],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
      nodes: [
        { children: [1, 2], translation: [4, 5, 6] },
        { mesh: 0 },
        { mesh: 0, scale: [-1, 1, 1] },
      ],
      scenes: [{ nodes: [0] }],
      scene: 0,
    }),
  )
  const padded = Math.ceil(json.length / 4) * 4,
    binary = positions.byteLength + indices.byteLength,
    bytes = new ArrayBuffer(28 + padded + binary),
    view = new DataView(bytes)
  for (const [at, value] of [
    [0, 0x46546c67],
    [4, 2],
    [8, bytes.byteLength],
    [12, padded],
    [16, 0x4e4f534a],
    [20 + padded, binary],
    [24 + padded, 0x004e4942],
  ] satisfies Array<[number, number]>) {
    view.setUint32(at, value, true)
  }
  new Uint8Array(bytes, 20, padded).fill(32)
  new Uint8Array(bytes, 20, json.length).set(json)
  new Uint8Array(bytes, 28 + padded, positions.byteLength).set(new Uint8Array(positions.buffer))
  new Uint8Array(bytes, 28 + padded + positions.byteLength, indices.byteLength).set(
    new Uint8Array(indices.buffer),
  )
  return bytes
}
describe('cooperative removal preparation fidelity', () => {
  it('counts optional path budgets cooperatively before copying or constructing a timeline', async () => {
    let time = 0
    vi.spyOn(performance, 'now').mockImplementation(() => (time += 0.6))
    const gate = vi.fn(immediate),
      yieldWork = budgetedYield(gate, 1)
    const input: RemovalAction = {
      toolpath: {
        points: [0, 0, 0, 1, 1, 1],
        sections: Array.from({ length: 1000 }, () => ({ start: 0, end: 2, kind: 'Cutting' })),
      },
      tool: { key: 'test', name: 'test', kind: 'FlatEndmill', diameter: 1, fluteLength: 2 },
      direction: [0, 0, 1],
      total: 5,
    }
    expect(await preparationActionBytes(input, yieldWork)).toBe(1000 * 33 + 6 * 8 + 1000 * 17)
    expect(gate.mock.calls.length).toBeGreaterThan(1)
    input.toolpath.sections[0]!.end = 600_000
    await expect(preparationActionBytes(input, yieldWork)).rejects.toThrow(
      'timeline or construction budget',
    )
  })
  it('uses a single preparation CPU deadline across successive small helpers', async () => {
    let time = 0
    vi.spyOn(performance, 'now').mockImplementation(() => time)
    const gate = vi.fn(immediate),
      yieldWork = budgetedYield(gate, 1)
    const work = function* () {
      time += 0.6
      yield
      return 1
    }
    await runWork(work(), yieldWork)
    expect(gate).not.toHaveBeenCalled()
    await runWork(work(), yieldWork)
    expect(gate).toHaveBeenCalledOnce()
  })
  it('does not boost preparation continuations ahead of ordinary foreground worker messages', async () => {
    const boosted = vi.fn(async () => {})
    vi.stubGlobal('scheduler', { yield: boosted })
    try {
      await yieldTask()
      expect(boosted).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })
  it('matches stable native sorting including ties/invalid-edge sentinels', async () => {
    const values = Uint32Array.from({ length: 8193 }, (_, i) => i),
      keys = Float64Array.from(values, (v) => (v % 11 === 0 ? Infinity : v % 97))
    const expected = values.slice().sort((a, b) => keys[a]! - keys[b]!)
    let time = 0
    vi.spyOn(performance, 'now').mockImplementation(() => (time += 3))
    const yieldWork = vi.fn(immediate)
    await runWork(
      sortWork(values, (a, b) => keys[a]! - keys[b]!),
      yieldWork,
    )
    expect(values).toEqual(expected)
    expect(yieldWork.mock.calls.length).toBeGreaterThan(20)
    const doubles = new Float64Array([5, -3, 5, 0, Infinity, 1])
    finishWork(sortWork(doubles, (a, b) => a - b))
    expect(doubles).toEqual(new Float64Array([-3, 0, 1, 5, 5, Infinity]))
  })
  it('cancels a bounded copy without transferring or mutating its source', async () => {
    const bytes = new Uint8Array(2 * 1024 ** 2).fill(7),
      start = bytes.slice()
    let time = 0
    vi.spyOn(performance, 'now').mockImplementation(() => (time += 3))
    const yieldWork = vi.fn(async () => {
      throw new Error('superseded')
    })
    await expect(copyBufferAsync(bytes.buffer, yieldWork)).rejects.toThrow('superseded')
    expect(yieldWork).toHaveBeenCalledOnce()
    expect(bytes.every((value, i) => value === start[i])).toBe(true)
  })
  it('keeps synchronous/cooperative GLB decoding identical through multiple reflected instances', async () => {
    const bytes = fixture()
    expect(await stockTrianglesAsync(bytes, immediate)).toEqual(stockTriangles(bytes))
    await expect(stockTrianglesAsync(bytes.slice(0, 30), immediate)).rejects.toThrow(
      'Expected a valid GLB 2.0 file.',
    )
    await expect(stockTrianglesAsync(bytes, immediate, 1)).rejects.toThrow('shared memory room')
  })
  it('keeps endpoint normals/outlines identical and never detaches checkpoint arrays', async () => {
    const source = boxMesh(),
      original = source.positions.slice()
    const expected = prepareEndpoint(new ArrayBuffer(0), source),
      actual = await prepareEndpointAsync(new ArrayBuffer(0), immediate, source)
    expect(actual).toEqual(expected)
    structuredClone(actual, {
      transfer: [
        actual.mesh.positions.buffer,
        actual.mesh.normals.buffer,
        actual.mesh.indices.buffer,
        actual.edges.buffer,
      ],
    })
    expect(source.positions).toEqual(original)
    expect(source.indices.length).toBe(36)
  })
  it('does not memoize mutable validation inputs or turn invalid topology into a quality retry', async () => {
    const source = boxMesh()
    await validateClosedStockAsync(source, immediate)
    source.indices = source.indices.slice(3)
    expect(() => validateClosedStock(source)).toThrow(/no automatic repair is attempted/)
    await expect(validateClosedStockAsync(source, immediate)).rejects.toThrow(
      /no automatic repair is attempted/,
    )
  })
  it('preserves baseline crossing states at shared edges, rotated setups and sparse layers', async () => {
    // Frozen before deleting test-only raster overrides. Keep exact regression evidence, not
    // a second runtime sampler just to serve as an oracle. Order: five angles × three axes.
    const baseline = [
      'cb66803204d69ce82526b389a9800bd8d16e20a0affddd34e703aa26b45e9be5',
      '5c90be7fcaff8cd4424d6f0c9127c7a55e940cab986f5566876900f96b339f66',
      '5271e1be40fd87b17f803771ee7f7bdf2d24313f59dadbb7fb11ecb2f675ab1e',
      'cb66803204d69ce82526b389a9800bd8d16e20a0affddd34e703aa26b45e9be5',
      '27e2887262085c804bdbba57d489b87b0c82fbc313b8d394be62b7ac16ad0a8e',
      '0a431c53a6283ca728c57e0edf56ba842d93d2265cb16f61212ba4aaa5f0314e',
      '0f3ca4aa5bb78730fb84fdfc51970a2856ac16ef9ae3654220edaea0262c214d',
      '3dcd1cba41a6d9678160aa9a5f3cccc811692128eede1bf8bcc42608ccfa0454',
      '25370ec6cba44667b10a8f384c12e45a84437e1df224a67097010748fad44423',
      'bfb0e84c6e7eece15e93bd09dc33b291c69d229b35836582568771cf059f1036',
      '884ee5b1d69ec922897df4e1ae0f399522d0ccb004db40f650d1f1013ca5274f',
      'c2243dc82a34d7a9fbc4c0eb8540ad154e17a2b696ff54d663db1629b11bfd3c',
      'bcef83e0d8cd4661f9b630116eec795fd5a45c8e53a77962398a3c2ecd41c6c8',
      '828b848769ffb1dec51146d977a88f53b3327d726302799260a2c369e0513790',
      '8567d1444a5fb3f4c179821b9d0522c36062df2820ff299f2cff7a1eeb70dee9',
    ]
    let sample = 0
    for (const angle of [0, 0.013, 0.31, 0.79, 1.52]) {
      for (const direction of [
        [0, 0, 1],
        [0, 1, 0],
        [0.3, 0.4, 1],
      ] as Array<[number, number, number]>) {
        const source = boxMesh()
        for (let at = 0; at < source.positions.length; at += 3) {
          const x = source.positions[at]! / 10,
            y = source.positions[at + 1]! / 10
          source.positions[at] = Math.cos(angle) * x - Math.sin(angle) * y
          source.positions[at + 1] = Math.sin(angle) * x + Math.cos(angle) * y
          source.positions[at + 2]! /= 10
        }
        const reference = new DexelGrid(source, direction, 48)
        const layout = {
          basis: reference.basis,
          nx: 32,
          ny: 32,
          pitch: reference.pitch,
          lowU: reference.lowU,
          lowV: reference.lowV,
        }
        const expected = new DexelGrid(source, direction, 48, layout, 0, {
          validated: true,
          inlineIntervals: 1,
        })
        const actual = await DexelGrid.create(
          source,
          direction,
          48,
          layout,
          0,
          { validated: true, inlineIntervals: 1 },
          immediate,
        )
        expect(actual.state).toEqual(expected.state)
        const serialized = JSON.stringify(actual.state, (_key, value: unknown) =>
          ArrayBuffer.isView(value)
            ? Array.from(value as Uint16Array | Float32Array)
            : value instanceof Map
              ? [...value]
              : value,
        )
        expect(createHash('sha256').update(serialized).digest('hex')).toBe(baseline[sample++])
        expect(actual.volume()).toBe(expected.volume())
        const bounded = budgetedYield(immediate)
        bounded.scratchBytes = 32 * 1024
        const constrained = await DexelGrid.create(
          source,
          direction,
          48,
          layout,
          0,
          { validated: true, inlineIntervals: 1 },
          bounded,
        )
        expect(constrained.state).toEqual(expected.state)
        await expect(
          DexelGrid.create(
            source,
            direction,
            48,
            layout,
            0,
            { validated: true, scratchBytes: 16 },
            immediate,
          ),
        ).rejects.toThrow('shared memory room')
      }
    }
  })
  it('constructs the same bounded timeline asynchronously without changing timing or cutter inputs', async () => {
    const toolpath = {
      points: [0, 0, 1, 1, 0, 1, 2, 0, 1, 3, 0, 1],
      sections: [{ start: 0, end: 4, kind: 'Cutting' }],
    }
    const input: RemovalAction = {
      toolpath,
      tool: { key: 'test', name: 'test', kind: 'FlatEndmill', diameter: 1, fluteLength: 2 },
      direction: [0, 0, 1],
      total: 3,
    }
    expect(await playbackJobAsync(input, immediate)).toEqual(playbackJob(input))
    const packed = await packAction(input, immediate)
    expect(await preparationActionBytes(input, immediate)).toBe(3 * 33 + 12 * 8 + 17)
    expect(await unpackActionJob(packed, immediate)).toEqual(playbackJob(input))
    input.toolpath.sections[0]!.end = 10
    await expect(playbackJobAsync(input, immediate)).rejects.toThrow('section range')
  })
  it('falls back to compact two-pass crossings when a fine tile has many material layers', async () => {
    const box = boxMesh(),
      positions = new Float32Array(box.positions.length * 4),
      indices = new Uint32Array(box.indices.length * 4)
    for (let layer = 0; layer < 4; layer++) {
      positions.set(
        box.positions.map((v, i) => v / 10 + (i % 3 === 2 ? layer * 5 : 0)),
        layer * box.positions.length,
      )
      indices.set(
        box.indices.map((v) => v + (layer * box.positions.length) / 3),
        layer * box.indices.length,
      )
    }
    const source = { positions, indices },
      reference = new DexelGrid(source, [0, 0, 1], 48)
    const layout = {
      basis: reference.basis,
      nx: 32,
      ny: 32,
      pitch: reference.pitch,
      lowU: reference.lowU,
      lowV: reference.lowV,
    }
    const expected = new DexelGrid(source, [0, 0, 1], 48, layout, 0, {
      validated: true,
      inlineIntervals: 1,
    })
    const actual = await DexelGrid.create(
      source,
      [0, 0, 1],
      48,
      layout,
      0,
      { validated: true, inlineIntervals: 1 },
      immediate,
    )
    expect(actual.state.overflow.size).toBe(1024)
    expect(actual.state).toEqual(expected.state)
  })
})
