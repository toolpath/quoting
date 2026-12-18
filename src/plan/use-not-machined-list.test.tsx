import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { useNotMachinedList } from './use-not-machined-list'

describe('useNotMachinedList', () => {
  it('opens and closes, the faces under the pointer going with it', () => {
    const { result } = renderHook(() => useNotMachinedList())
    expect(result.current).toMatchObject({ open: false, hover: null })
    act(() => result.current.show())
    act(() => result.current.setHover([1]))
    expect(result.current).toMatchObject({ open: true, hover: [1] })
    act(() => result.current.close())
    expect(result.current).toMatchObject({ open: false, hover: null })
  })
})
