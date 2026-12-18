import { act, render, screen } from '@testing-library/react'
import { useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AnnouncerProvider, useAnnounce } from './announcer'
import '../../test/helpers/ui-matchers'

let announce: (text: string) => void = () => undefined

const Speaker = () => {
  const said = useAnnounce()
  useEffect(() => {
    announce = said
  }, [said])
  return null
}

const region = () => screen.getByRole('status')

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('AnnouncerProvider', () => {
  it('says messages close together as one, politely, then clears', () => {
    render(
      <AnnouncerProvider>
        <Speaker />
      </AnnouncerProvider>,
    )
    expect(region()).toHaveAttribute('aria-live', 'polite')
    act(() => {
      announce('Bracket moved to Quote.')
      announce('Lid moved to Quote.')
    })
    expect(region()).toHaveTextContent(/^$/)
    act(() => {
      vi.advanceTimersByTime(300)
    })
    expect(region()).toHaveTextContent('Bracket moved to Quote. Lid moved to Quote.')
    act(() => {
      vi.advanceTimersByTime(5000)
    })
    expect(region()).toHaveTextContent(/^$/)
  })

  it('says the same words again as new text', () => {
    render(
      <AnnouncerProvider>
        <Speaker />
      </AnnouncerProvider>,
    )
    act(() => {
      announce('Undone.')
      vi.advanceTimersByTime(300)
    })
    const first = region().firstElementChild
    act(() => {
      announce('Undone.')
      vi.advanceTimersByTime(300)
    })
    expect(region()).toHaveTextContent('Undone.')
    expect(region().firstElementChild).not.toBe(first)
  })

  it('says the same words once when they come twice in one batch', () => {
    render(
      <AnnouncerProvider>
        <Speaker />
      </AnnouncerProvider>,
    )
    act(() => {
      announce('Undone.')
      announce('Undone.')
      vi.advanceTimersByTime(300)
    })
    expect(region()).toHaveTextContent(/^Undone\.$/)
  })

  it('says nothing, and fails nothing, outside a provider', () => {
    render(<Speaker />)
    expect(() => announce('Nobody hears this.')).not.toThrow()
    expect(screen.queryByRole('status')).toBeNull()
  })
})
