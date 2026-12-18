import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { fetchActionToolpath } from '../api'
import { useActionToolpaths } from './use-action-toolpaths'

const answers = vi.hoisted(() => [] as Array<() => void>)
vi.mock('../api', () => ({
  fetchActionToolpath: vi.fn(
    () => new Promise<null>((resolve) => answers.push(() => resolve(null))),
  ),
}))

describe('useActionToolpaths', () => {
  it('asks for a whole setup’s paths a few at a time, the next as each answers', async () => {
    const ids = Array.from({ length: 10 }, (_, index) => `a${index}`)
    renderHook(() => useActionToolpaths('part', ids))
    expect(fetchActionToolpath).toHaveBeenCalledTimes(4)
    await act(async () => answers.shift()!())
    expect(fetchActionToolpath).toHaveBeenCalledTimes(5)
    expect(vi.mocked(fetchActionToolpath).mock.calls.map((call) => call[1])).toEqual(
      ids.slice(0, 5),
    )
  })
})
