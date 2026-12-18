import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createPlaybackClock } from '../../viewer/playback'
import type { Playback } from '../../viewer/use-playback'
import type { ProgramOperation } from './catalog'
import { ProgramTimeline } from './program-timeline'

afterEach(cleanup)

const operation = (key: string, seconds: number): ProgramOperation =>
  ({
    sourceKey: key,
    folder: 'setup:0',
    seconds,
    toolChange: false,
    line: { name: key, enabled: true, metadata: { setupNumber: 1, operationNumber: 1 } },
  }) as unknown as ProgramOperation

const OPERATIONS = [operation('a', 10), operation('b', 30)]

const shown = (open: boolean, seconds: number, total: number) => {
  const clock = createPlaybackClock()
  clock.seconds = seconds
  clock.total = total
  clock.publish()
  const playback = {
    open,
    playing: false,
    speed: 1,
    autoplay: true,
    clock,
    actionId: 'a',
    toolpath: {},
    failed: false,
    total,
    playable: true,
    canStepBack: false,
    canStepForward: true,
    onOpen: vi.fn(),
    onClose: vi.fn(),
    onPlayPause: vi.fn(),
    onSeek: vi.fn(),
    onSpeed: vi.fn(),
    onAutoplay: vi.fn(),
    onStep: vi.fn(),
    onEnded: vi.fn(),
  } as unknown as Playback
  const pick = vi.fn()
  const view = render(
    <ProgramTimeline
      playback={playback}
      operations={OPERATIONS}
      current={OPERATIONS[0]}
      members={new Set()}
      label={null}
      colorOf={() => '#2563eb'}
      cycle={40}
      removal={false}
      removalStatus={null}
      pick={pick}
      clearFocus={() => undefined}
      whole={() => undefined}
      changeRemoval={() => undefined}
    />,
  )
  return { playback, pick, view }
}

describe('Program timeline', () => {
  it('is one row: no slider, no native select, no time left on the operation', () => {
    const { view } = shown(true, 5, 20)
    expect(view.container.querySelector('input[type="range"]')).toBeNull()
    expect(view.container.querySelector('select')).toBeNull()
    expect(screen.queryByText(/0:05/)).toBeNull()
    expect(screen.getByRole('combobox', { name: 'Playback speed' })).toBeTruthy()
  })

  it('marks where the clock stands in the operation on its block', () => {
    shown(true, 5, 20)
    expect(screen.getByTestId('timeline-position').style.left).toBe('25%')
  })

  it('has no mark before the toolpath is playing', () => {
    shown(false, 0, 0)
    expect(screen.queryByTestId('timeline-position')).toBeNull()
  })

  it('seeks within the operation shown and picks any other', () => {
    const { playback, pick } = shown(true, 5, 20)
    const current = screen.getByRole('button', { name: /Inspect a,/ })
    current.getBoundingClientRect = () => ({ left: 100, width: 200 }) as DOMRect
    fireEvent.click(current, { clientX: 150 })
    expect(playback.onSeek).toHaveBeenCalledWith(5)
    expect(pick).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /Inspect b,/ }))
    expect(pick).toHaveBeenCalledWith('b')
  })

  it('keeps both toggles named and reachable after the speed picker', () => {
    const { view } = shown(true, 5, 20)
    const names = [...view.container.querySelectorAll('button, [role="combobox"]')].map((each) =>
      each.getAttribute('aria-label'),
    )
    const speed = names.indexOf('Playback speed')
    expect(names.indexOf('Autoplay next operation')).toBe(speed + 1)
    expect(names.indexOf('Material Removal')).toBe(speed + 2)
  })
})
