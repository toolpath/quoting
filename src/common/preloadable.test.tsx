import { act, render, screen, waitFor } from '@testing-library/react'
import { Component, Suspense, type ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { preloadable } from './preloadable'

/** Says the chunk failed, as the page's boundary would. */
class Failed extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false }
  static getDerivedStateFromError = () => ({ failed: true })
  override render = () => (this.state.failed ? <p>failed</p> : this.props.children)
}

const Shown = () => <p>shown</p>

afterEach(() => vi.restoreAllMocks())

describe('preloadable', () => {
  it('loads a chunk that failed again, rather than failing it for good', async () => {
    // React reports the failure caught by the boundary.
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const load = vi
      .fn<() => Promise<typeof Shown>>()
      .mockRejectedValueOnce(new Error('chunk failed'))
      .mockResolvedValueOnce(Shown)
    const { Component: Chunk } = preloadable(load)
    const page = () => (
      <Failed>
        <Suspense fallback={<p>loading</p>}>
          <Chunk />
        </Suspense>
      </Failed>
    )
    // The first fails; whatever React makes of that, the page shown next has the chunk.
    const first = render(page())
    await waitFor(() => expect(load).toHaveBeenCalled())
    await act(async () => undefined)
    first.unmount()
    render(page())
    expect(await screen.findByText('shown')).toBeTruthy()
    expect(load).toHaveBeenCalledTimes(2)
  })
})
