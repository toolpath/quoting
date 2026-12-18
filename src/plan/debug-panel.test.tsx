import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PartSummary } from '../api'
import { DebugPanel } from './debug-panel'
import type { PlanUiState } from './plan-debug'
import '../../test/helpers/ui-matchers'
import type * as ApiModule from '../api'

const api = vi.hoisted(() => ({ fetchPartDebug: vi.fn() }))
vi.mock('../api', async (original) => ({
  ...(await original<typeof ApiModule>()),
  fetchPartDebug: api.fetchPartDebug,
}))

const part = {
  id: 'p1',
  stage: 'setup',
  state: { kind: 'priced', review: 'new', edited: false },
  plan: 'available',
  estimate: 'available',
  planned: false,
  directionsPending: false,
  stockVersion: 0,
} as unknown as PartSummary
const ui = {
  view: 'constraints',
  openId: 'f1',
  openFolder: 'Folder 1',
  historyLength: 2,
} as unknown as PlanUiState
const at = (search: string) =>
  render(
    <MemoryRouter
      initialEntries={[`/quotes/q1/assemblies/a1/plan?part=p1${search.replace('?', '&')}`]}
    >
      <DebugPanel part={part} ui={ui} />
    </MemoryRouter>,
  )
const panel = () => screen.queryByRole('complementary', { name: 'Debug' })

beforeEach(() => {
  localStorage.clear()
  api.fetchPartDebug.mockReset().mockResolvedValue({
    stage: 'setup',
    fingerprints: { current: 'fp-current', run: 'fp-run' },
  })
})

describe('DebugPanel', () => {
  it('is nothing without ?debug=true', () => {
    at('')
    expect(panel()).toBeNull()
    expect(api.fetchPartDebug).not.toHaveBeenCalled()
  })

  it('starts as a Debug pill, reads the server’s facts, and expands to the snapshot’s keys', async () => {
    at('?debug=true')
    const toggle = screen.getByRole('button', { name: 'Debug' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(panel()).not.toHaveTextContent('fingerprints')
    await waitFor(() => expect(api.fetchPartDebug).toHaveBeenCalledWith('p1'))
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await waitFor(() => expect(panel()).toHaveTextContent('fp-current'))
    for (const key of [
      '"part"',
      '"server"',
      '"ui"',
      '"openFolder"',
      '"Folder 1"',
      '"historyLength"',
    ]) {
      expect(panel()).toHaveTextContent(key)
    }
    expect(screen.getByRole('button', { name: 'Copy as JSON' })).toBeInTheDocument()
    // Remembered: it opens expanded next time.
    expect(localStorage.getItem('toolpath.debugPanel')).toBe('expanded')
    fireEvent.click(toggle)
    expect(localStorage.getItem('toolpath.debugPanel')).toBe('collapsed')
  })

  it('opens expanded where it was left so, and says why a read failed', async () => {
    localStorage.setItem('toolpath.debugPanel', 'expanded')
    api.fetchPartDebug.mockRejectedValue(new Error('Offline'))
    at('?debug=true')
    expect(screen.getByRole('button', { name: 'Debug' })).toHaveAttribute('aria-expanded', 'true')
    await waitFor(() => expect(panel()).toHaveTextContent('"error": "Offline"'))
  })

  it('reads the facts again every five seconds while it is up', async () => {
    vi.useFakeTimers()
    try {
      at('?debug=true')
      expect(api.fetchPartDebug).toHaveBeenCalledTimes(1)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000)
      })
      expect(api.fetchPartDebug).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })
})
