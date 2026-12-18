import { describe, expect, it } from 'vitest'
import { removalCheckpoints, type PlaybackArtifacts } from './playback-artifacts'
const manifest: PlaybackArtifacts = {
  run: { planId: 'p', jobId: 'j' },
  initialStock: true,
  actions: [
    { actionId: 'setup0-last', stock: true, toolpath: true },
    { actionId: 'setup1-first', stock: true, toolpath: true },
  ],
}
describe('published removal checkpoint provenance', () => {
  it('uses authoritative initial stock for the first action, not its own endpoint', () => {
    expect(removalCheckpoints(manifest, 'setup0-last')).toEqual({
      before: null,
      after: 'setup0-last',
    })
    expect(removalCheckpoints({ ...manifest, initialStock: false }, 'setup0-last')).toBeNull()
  })
  it('uses the immediate predecessor across setup boundaries', () => {
    expect(removalCheckpoints(manifest, 'setup1-first')).toEqual({
      before: 'setup0-last',
      after: 'setup1-first',
    })
  })
  it('never skips a missing cutting checkpoint or missing endpoint/toolpath', () => {
    for (const index of [0, 1]) {
      const actions = manifest.actions.map((action, i) =>
        i === index ? { ...action, stock: false } : action,
      )
      expect(removalCheckpoints({ ...manifest, actions }, 'setup1-first')).toBeNull()
    }
    expect(removalCheckpoints(manifest, 'unknown')).toBeNull()
    expect(
      removalCheckpoints(
        { ...manifest, actions: [{ ...manifest.actions[0]!, toolpath: false }] },
        'setup0-last',
      ),
    ).toBeNull()
  })
  it('carries the nearest published stock across consecutive artifactless actions and setup boundaries', () => {
    const actions = [
      { actionId: 'older-stock', stock: true, toolpath: true },
      manifest.actions[0]!,
      { actionId: 'setup0-artifactless', stock: false, toolpath: false },
      { actionId: 'setup1-artifactless', stock: false, toolpath: false },
      manifest.actions[1]!,
    ]
    expect(removalCheckpoints({ ...manifest, actions }, 'setup1-first')).toEqual({
      before: 'setup0-last',
      after: 'setup1-first',
    })
    expect(removalCheckpoints({ ...manifest, actions }, 'setup1-artifactless')).toBeNull()
    // Resolving another action cannot change the next action's source (no selection-history state).
    expect(removalCheckpoints({ ...manifest, actions }, 'older-stock')?.before).toBeNull()
    expect(removalCheckpoints({ ...manifest, actions }, 'setup1-first')?.before).toBe('setup0-last')
  })
  it('uses initial stock after leading artifactless actions, but never the selected endpoint', () => {
    const actions = [
      { actionId: 'empty-first', stock: false, toolpath: false },
      { actionId: 'empty-second', stock: false, toolpath: false },
      manifest.actions[1]!,
    ]
    expect(removalCheckpoints({ ...manifest, actions }, 'setup1-first')).toEqual({
      before: null,
      after: 'setup1-first',
    })
    expect(
      removalCheckpoints({ ...manifest, actions, initialStock: false }, 'setup1-first'),
    ).toBeNull()
  })
  it.each([false, true])(
    'never crosses a published path with missing stock even with initial stock available=%s',
    (initialStock) => {
      const actions = [
        manifest.actions[0]!,
        { actionId: 'missing-cut-stock', stock: false, toolpath: true },
        { actionId: 'artifactless', stock: false, toolpath: false },
        manifest.actions[1]!,
      ]
      expect(removalCheckpoints({ ...manifest, actions, initialStock }, 'setup1-first')).toBeNull()
    },
  )
  it('uses a published stock even when that predecessor has no toolpath', () => {
    const actions = [
      manifest.actions[0]!,
      { actionId: 'stock-only', stock: true, toolpath: false },
      { actionId: 'artifactless', stock: false, toolpath: false },
      manifest.actions[1]!,
    ]
    expect(removalCheckpoints({ ...manifest, actions }, 'setup1-first')).toEqual({
      before: 'stock-only',
      after: 'setup1-first',
    })
  })
})
