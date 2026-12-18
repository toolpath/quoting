import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Part } from '../data/entities/part'
import { engineBudget } from './engine-budget'
import { captureDimensions } from './part-measurements'
import type * as Engine from './engine'

/* Measuring a part when somebody reads it: only once its model is read, and while there is room. */

const mocks = vi.hoisted(() => ({
  getPartDimensions: vi.fn(),
  update: vi.fn(),
}))
vi.mock('./engine', async (importOriginal) => ({
  UploadError: (await importOriginal<typeof Engine>()).UploadError,
  getPartDimensions: mocks.getPartDimensions,
}))
vi.mock('../data/entities/part', () => ({ Part: { update: mocks.update } }))

/** A part of a file, its first analysis sent: not measured yet. */
let next = 0
const unsized = (over: Partial<Part> = {}) => {
  next += 1
  return {
    id: `part-${next}`,
    engineFileId: 'file-1',
    enginePartId: 'engine-1',
    analysisJobId: 'analysis-1',
    pipeline: 'planning',
    length: null,
    ...over,
  } as Part
}

/** Let the queue's measuring run. */
const settled = () => new Promise((resolve) => setImmediate(resolve))

beforeEach(() => {
  vi.resetAllMocks()
  mocks.getPartDimensions.mockResolvedValue({ x: 10, y: 20, z: 30 })
  mocks.update.mockResolvedValue({ affected: 1 })
})

describe('captureDimensions', () => {
  it('measures a part whose model has been read', async () => {
    const part = unsized()
    captureDimensions(part, 'tp_key')
    await settled()
    expect(mocks.getPartDimensions).toHaveBeenCalledExactlyOnceWith('tp_key', 'engine-1')
    expect(mocks.update).toHaveBeenCalledWith(
      { id: part.id },
      { length: '10.000', width: '20.000', height: '30.000' },
    )
  })

  it('measures nothing while its analysis runs: it has no mesh yet', async () => {
    captureDimensions(unsized({ pipeline: 'analyzing' }), 'tp_key')
    await settled()
    expect(mocks.getPartDimensions).not.toHaveBeenCalled()
  })

  it('measures nothing while the key has no requests to spare', async () => {
    engineBudget.pause('tp_key', 5)
    captureDimensions(unsized(), 'tp_key')
    await settled()
    expect(mocks.getPartDimensions).not.toHaveBeenCalled()
  })
})
