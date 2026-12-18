import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '../api'
import { withProcessesRetry, withUnsendRetry } from './with-confirm-retry'

const wouldUnsend = new ApiError('Would unsend', 409, { error: 'would_unsend' })

describe('withUnsendRetry', () => {
  it('asks nothing when the change goes through', async () => {
    const ask = vi.fn()
    expect(await withUnsendRetry(async () => 'done', ask)).toBe('done')
    expect(ask).not.toHaveBeenCalled()
  })

  it('asks before unsending, and sends again saying so on a yes', async () => {
    const call = vi.fn(async (unsend: boolean) => {
      if (!unsend) {
        throw wouldUnsend
      }
      return 'unsent'
    })
    expect(await withUnsendRetry(call, async () => true)).toBe('unsent')
    expect(call.mock.calls).toEqual([[false], [true]])
  })

  it('changes nothing on a no', async () => {
    const call = vi.fn(async () => {
      throw wouldUnsend
    })
    expect(await withUnsendRetry(call, async () => false)).toBeNull()
    expect(call).toHaveBeenCalledTimes(1)
  })

  it('throws any other failure as it came', async () => {
    const other = new ApiError('Locked', 409, { error: 'locked' })
    await expect(
      withUnsendRetry(async () => {
        throw other
      }, vi.fn()),
    ).rejects.toBe(other)
  })
})

describe('withProcessesRetry', () => {
  const ALUMINIUM = { id: 'p1', name: 'Aluminium', isDefault: true }
  const COLLEAGUE = { id: 'p2', name: 'Colleague', isDefault: false }
  const used = (processes: unknown) =>
    new ApiError('Processes use it', 409, { error: 'used_by_processes', processes })

  it('deletes again naming the processes confirmed, and asks again where the list changed', async () => {
    const call = vi
      .fn<(ids: Array<string>) => Promise<string>>()
      .mockRejectedValueOnce(used([ALUMINIUM]))
      .mockRejectedValueOnce(used([ALUMINIUM, COLLEAGUE]))
      .mockResolvedValueOnce('deleted')
    const ask = vi.fn(async () => true)
    expect(await withProcessesRetry(call, ask)).toBe('deleted')
    expect(call.mock.calls).toEqual([[[]], [['p1']], [['p1', 'p2']]])
    expect(ask.mock.calls).toEqual([[[ALUMINIUM]], [[ALUMINIUM, COLLEAGUE]]])
  })

  it('deletes nothing on a no', async () => {
    const call = vi.fn().mockRejectedValue(used([ALUMINIUM]))
    expect(await withProcessesRetry(call, async () => false)).toBeNull()
    expect(call).toHaveBeenCalledOnce()
  })

  it.each([undefined, [], [{ id: 'p1' }], 'p1'])(
    'throws a refusal naming no processes it can show (%o), asking nothing',
    async (processes) => {
      const refusal = used(processes)
      const ask = vi.fn()
      await expect(withProcessesRetry(vi.fn().mockRejectedValue(refusal), ask)).rejects.toBe(
        refusal,
      )
      expect(ask).not.toHaveBeenCalled()
    },
  )
})
