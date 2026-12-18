import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter, useLocation } from 'react-router'
import { describe, expect, it } from 'vitest'
import { useOpenExport } from './quote-export-param'

/** The hook on a page reached at `at`, with where that page is now. */
const renderAt = (at: string) =>
  renderHook(() => ({ ...useOpenExport(), location: useLocation() }), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <MemoryRouter initialEntries={[at]}>{children}</MemoryRouter>
    ),
  })

describe('which export preview is open', () => {
  it('opens a preview in the URL, beside the revision', () => {
    const { result } = renderAt('/quotes/q1/quote?revision=2')
    expect(result.current.open).toBeNull()
    act(() => result.current.show('pdf'))
    expect(result.current.open).toBe('pdf')
    expect(result.current.location.search).toBe('?revision=2&export=pdf')
  })

  it('closes a preview opened here by going back, so there is one quote page in the history', () => {
    const { result } = renderAt('/quotes/q1/quote?revision=2')
    const before = result.current.location.key
    act(() => result.current.show('email'))
    expect(result.current.location.key).not.toBe(before)
    act(() => result.current.close())
    expect(result.current.open).toBeNull()
    // The entry it was opened from, not a new one in place of the preview's.
    expect(result.current.location.key).toBe(before)
    expect(result.current.location.search).toBe('?revision=2')
  })

  it('closes a preview reached by a link of its own in place', () => {
    const { result } = renderAt('/quotes/q1/quote?revision=2&export=email')
    expect(result.current.open).toBe('email')
    act(() => result.current.close())
    expect(result.current.open).toBeNull()
    expect(result.current.location.pathname).toBe('/quotes/q1/quote')
    expect(result.current.location.search).toBe('?revision=2')
  })

  it('opens a won quote’s packing slip as it does the other previews', () => {
    const { result } = renderAt('/quotes/q1/quote?export=packing-slip')
    expect(result.current.open).toBe('packing-slip')
  })

  it('opens nothing for an export it does not know', () => {
    const { result } = renderAt('/quotes/q1/quote?export=csv')
    expect(result.current.open).toBeNull()
  })
})
