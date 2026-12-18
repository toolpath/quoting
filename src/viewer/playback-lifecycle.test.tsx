// @vitest-environment jsdom
import { StrictMode, act, useEffect, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ActionToolpath } from '../api'
import { useActionToolpaths } from '../estimate/use-action-toolpaths'
import { runKey, type CalculationRun } from '../common/playback-artifacts'
import { usePlayback, type Playback } from './use-playback'
import { useRemovalPreview } from './use-removal-preview'
import { useStockArtifacts } from './use-stock-artifacts'

const api = vi.hoisted(() => ({
  path: vi.fn(),
  manifest: vi.fn(),
  stock: vi.fn(),
}))
vi.mock('../api', () => ({
  fetchActionToolpath: api.path,
  fetchPlaybackArtifacts: api.manifest,
  fetchStockMeshBytes: api.stock,
}))
const run = { planId: 'plan', jobId: 'accepted' }
const path: ActionToolpath = {
  points: [0, 0, 0, 1, 0, 0],
  sections: [{ start: 0, end: 2, kind: 'Cutting' }],
}
const order = ['a', 'b'].map((actionId) => ({ actionId, sourceKey: actionId, total: 10 }))
let playback: Playback
let removal: ReturnType<typeof useRemovalPreview>
let stock: ReturnType<typeof useStockArtifacts>
let root: Root
let container: HTMLDivElement

// Real React state/effects and the production fetching/playback hooks, with only the network
// boundary faked. The canvas frame loop is outside this test; clock/end events stand in for it.
const Session = ({ partId = 'part', run }: { partId?: string; run: CalculationRun }) => {
  const [selected, select] = useState<string | null>('a')
  // The actions under a selected setup row, while no one action is selected.
  const [setup, setSetup] = useState<Array<string>>([])
  const [prefetch, setPrefetch] = useState<Array<string>>([])
  const selectedIds = selected ? [selected] : []
  const paths = useActionToolpaths(partId, selectedIds, prefetch, run)
  const scope = `${partId}:${runKey(run)}`
  const shownPlayback = usePlayback({
    actionId: selected,
    selection: selected ? selectedIds : setup,
    order,
    toolpathOf: paths.toolpathOf,
    failedOf: paths.failedOf,
    scope,
    select,
    prefetch: setPrefetch,
  })
  const shownRemoval = useRemovalPreview(shownPlayback.open, scope)
  const shownStock = useStockArtifacts(
    partId,
    run,
    selectedIds,
    prefetch,
    shownRemoval.enabled ? selected : null,
  )
  // Handed to the tests once committed.
  useEffect(() => {
    playback = shownPlayback
    removal = shownRemoval
    stock = shownStock
  })
  return (
    <>
      <button onClick={shownPlayback.onOpen}>Open</button>
      <button onClick={shownPlayback.onClose}>Close</button>
      <button onClick={() => shownRemoval.change(!shownRemoval.enabled)}>Removal</button>
      <button onClick={() => select(null)}>Setup</button>
      <button
        onClick={() => {
          select(null)
          setSetup(['b'])
        }}
      >
        Setup B
      </button>
      <button onClick={() => select('a')}>Action A</button>
      <button onClick={() => select('b')}>Action B</button>
      <button onClick={shownPlayback.onPlayPause}>Play</button>
    </>
  )
}
const click = async (label: string) => {
  const button = [...container.querySelectorAll('button')].find(
    (button) => button.textContent === label,
  )
  expect(button).toBeDefined()
  await act(async () => button!.click())
}
const render = async (nextRun = run, partId = 'part') =>
  act(async () =>
    root.render(
      <StrictMode>
        <Session run={nextRun} partId={partId} />
      </StrictMode>,
    ),
  )

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.resetAllMocks()
  api.path.mockResolvedValue(path)
  api.manifest.mockImplementation(async (_part, run) => ({
    run,
    initialStock: true,
    actions: ['a', 'b'].map((actionId) => ({ actionId, stock: true, toolpath: true })),
  }))
  api.stock.mockImplementation(
    async (_part, _run, actionId) => new ArrayBuffer(actionId === null ? 16 : 24),
  )
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

describe('mounted playback sessions', () => {
  it('opens on the plan’s first action while no action is selected', async () => {
    await render()
    await click('Setup')
    expect(playback.playable).toBe(true)
    await click('Open')
    expect(playback.actionId).toBe('a')
    expect(playback.open).toBe(true)
    expect(playback.playing).toBe(false)
    expect(playback.clock.seconds).toBe(0)
  })
  it('opens on a selected setup’s first action', async () => {
    await render()
    await click('Setup B')
    await click('Open')
    expect(playback.actionId).toBe('b')
    expect(playback.open).toBe(true)
  })
  it('resets removal after explicit close and does not fetch its before checkpoint while closed', async () => {
    await render()
    await click('Open')
    await click('Removal')
    expect(removal.enabled).toBe(true)
    expect(stock.checkpoints.status).toBe('ready')
    await click('Close')
    api.stock.mockClear()
    await click('Action B')
    expect(playback.open).toBe(false)
    expect(removal.enabled).toBe(false)
    expect(stock.checkpoints.actionId).toBeNull()
    expect(api.stock.mock.calls.every((call) => call[2] === 'b')).toBe(true)
    await click('Open')
    expect(removal.enabled).toBe(false)
    expect(playback.clock.seconds).toBe(0)
  })
  it('resets removal when selecting a non-action closes playback, even after reopening the same action', async () => {
    await render()
    await click('Open')
    await click('Removal')
    await click('Setup')
    expect(playback.open).toBe(false)
    expect(removal.enabled).toBe(false)
    await click('Action A')
    await click('Open')
    expect(removal.enabled).toBe(false)
    expect(stock.checkpoints.actionId).toBeNull()
  })
  it('closes and drops the opt-in on run/part changes before fetching removal checkpoints', async () => {
    await render()
    await click('Open')
    await click('Removal')
    api.stock.mockClear()
    const next = { ...run, jobId: 'recalculated' }
    await render(next)
    expect(playback.open).toBe(false)
    expect(removal.enabled).toBe(false)
    expect(stock.checkpoints.actionId).toBeNull()
    expect(api.stock.mock.calls.some((call) => call[2] === null)).toBe(false)
    await click('Open')
    await click('Removal')
    await render(next, 'another-part')
    expect(playback.open).toBe(false)
    expect(removal.enabled).toBe(false)
  })
  it('preserves the opt-in across manual action changes and autoplay within an open session', async () => {
    await render()
    await click('Open')
    await click('Removal')
    await click('Action B')
    expect(playback.open).toBe(true)
    expect(playback.playing).toBe(false)
    expect(playback.clock.seconds).toBe(0)
    expect(removal.enabled).toBe(true)
    await click('Action A')
    await click('Play')
    await act(async () => playback.onEnded())
    expect(playback.actionId).toBe('b')
    expect(playback.playing).toBe(true)
    expect(removal.enabled).toBe(true)
    expect(stock.checkpoints.actionId).toBe('b')
  })
})
