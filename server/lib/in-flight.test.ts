import { describe, expect, it, vi } from 'vitest'
import { coalesce } from './in-flight'

describe('coalesce', () => {
  it('starts the work once for asks at once, giving each its result', async () => {
    const inFlight = new Map<string, Promise<number>>()
    let release: (value: number) => void = () => undefined
    const work = vi.fn(
      () =>
        new Promise<number>((resolve) => {
          release = resolve
        }),
    )
    const asks = [coalesce(inFlight, 'a', work), coalesce(inFlight, 'a', work)]
    expect(work).toHaveBeenCalledOnce()
    expect(inFlight.has('a')).toBe(true)
    release(7)
    expect(await Promise.all(asks)).toEqual([7, 7])
  })

  it('keeps keys apart', async () => {
    const inFlight = new Map<string, Promise<string>>()
    expect(
      await Promise.all([
        coalesce(inFlight, 'a', async () => 'a'),
        coalesce(inFlight, 'b', async () => 'b'),
      ]),
    ).toEqual(['a', 'b'])
  })

  it('forgets work as it settles, a failure too, so the next ask starts it again', async () => {
    const inFlight = new Map<string, Promise<string>>()
    const work = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error('down'))
      .mockResolvedValueOnce('up')
    await expect(coalesce(inFlight, 'a', work)).rejects.toThrow('down')
    expect(inFlight.size).toBe(0)
    expect(await coalesce(inFlight, 'a', work)).toBe('up')
    expect(inFlight.size).toBe(0)
    expect(work).toHaveBeenCalledTimes(2)
  })
})
