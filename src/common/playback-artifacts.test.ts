import { describe, expect, it } from 'vitest'
import {
  baselineRun,
  isPlaybackArtifacts,
  stockCandidates,
  type PlaybackArtifacts,
} from './playback-artifacts'

const run = { planId: 'plan', jobId: 'accepted-job' }
const manifest: PlaybackArtifacts = {
  run,
  initialStock: true,
  actions: [
    { actionId: 'setup0-a', stock: true, toolpath: true },
    { actionId: 'setup0-empty', stock: false, toolpath: false },
    { actionId: 'setup1-refused', stock: false, toolpath: false },
    { actionId: 'setup1-b', stock: true, toolpath: true },
  ],
}

describe('stock source resolution', () => {
  it('rejects malformed availability and duplicate identities instead of inventing a stock sequence', () => {
    expect(isPlaybackArtifacts(manifest)).toBe(true)
    expect(isPlaybackArtifacts({ ...manifest, run: null })).toBe(false)
    expect(isPlaybackArtifacts({ ...manifest, initialStock: 'yes' })).toBe(false)
    expect(
      isPlaybackArtifacts({ ...manifest, actions: [manifest.actions[0], manifest.actions[0]] }),
    ).toBe(false)
    expect(
      isPlaybackArtifacts({
        ...manifest,
        actions: [{ actionId: 'a', stock: 'yes', toolpath: true }],
      }),
    ).toBe(false)
  })
  it('reads the setups with a fixture model, and none from a manifest stored before them', () => {
    expect(isPlaybackArtifacts({ ...manifest, fixtures: [0, 2] })).toBe(true)
    expect(isPlaybackArtifacts({ ...manifest, fixtures: [] })).toBe(true)
    expect(isPlaybackArtifacts({ ...manifest, fixtures: [-1] })).toBe(false)
    expect(isPlaybackArtifacts({ ...manifest, fixtures: ['0'] })).toBe(false)
    expect(isPlaybackArtifacts({ ...manifest, fixtures: null })).toBe(false)
  })
  it('carries the preceding IPG across empty/refused actions and setup boundaries', () => {
    expect(stockCandidates(manifest, ['setup1-refused'])).toEqual(['setup0-a', null])
    expect(stockCandidates(manifest, [])).toEqual([null])
  })
  it('chooses the furthest selected action regardless of selection/table order, with deterministic fallbacks', () => {
    expect(stockCandidates(manifest, ['setup1-b', 'setup0-a'])).toEqual([
      'setup1-b',
      'setup0-a',
      null,
    ])
    expect(stockCandidates(manifest, ['setup0-a', 'setup1-b'])).toEqual([
      'setup1-b',
      'setup0-a',
      null,
    ])
    expect(stockCandidates({ ...manifest, initialStock: false }, ['setup1-refused'])).toEqual([
      'setup0-a',
    ])
  })
})

describe('accepted calculation provenance', () => {
  it('reads the accepted run directly from the displayed baseline', () => {
    expect(baselineRun({ artifactRun: run })).toEqual(run)
  })
  it('requires explicit accepted provenance even for a legacy baseline with a plan ID', () => {
    expect(baselineRun({ planId: 'plan' })).toBeNull()
    expect(baselineRun({ artifactRun: { planId: 'plan' } })).toBeNull()
    expect(baselineRun(null)).toBeNull()
  })
})
