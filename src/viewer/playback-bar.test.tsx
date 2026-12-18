// @vitest-environment jsdom
import { act, type ComponentProps, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PlaybackBar } from './playback-bar'
import { createPlaybackClock, type PlaybackClock } from './playback'
import { REMOVAL_BUSY, REMOVAL_FAILED, type RemovalStatus } from './removal/types'
import type { Playback } from './use-playback'
import type * as UiModule from '@toolpath/ui'

// Supply a clock reading without a browser subscription. Test bar wiring/labels, not kit behavior.
vi.mock('./use-playback', () => ({
  useClockReading: (clock: PlaybackClock) => ({ seconds: clock.seconds, total: clock.total }),
}))

// The kit's tip inline, as the toolbar's tests read it, rather than portalled on hover; and its
// slider as a plain range, which measures itself after mounting, outside the test's act.
vi.mock('@toolpath/ui', async (original) => ({
  ...(await original<typeof UiModule>()),
  Tooltip: ({ tip, children }: { tip: ReactNode; children?: ReactNode }) => (
    <span>
      <span data-tip>{tip}</span>
      {children}
    </span>
  ),
  Slider: ({ 'aria-label': label }: ComponentProps<'input'>) => (
    <input type="range" aria-label={label} />
  ),
}))

let host: HTMLDivElement
let root: Root
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const playbackOf = (): Playback => {
  const clock = createPlaybackClock()
  clock.actionId = 'a'
  clock.total = 10
  return {
    open: true,
    playing: false,
    speed: 1,
    autoplay: true,
    clock,
    actionId: 'a',
    toolpath: { points: [0, 0, 0, 1, 0, 0], sections: [{ start: 0, end: 2, kind: 'Cutting' }] },
    failed: false,
    total: 10,
    playable: true,
    canStepBack: true,
    canStepForward: true,
    onOpen: vi.fn(),
    onClose: vi.fn(),
    onPlayPause: vi.fn(),
    onSeek: vi.fn(),
    onSpeed: vi.fn(),
    onAutoplay: vi.fn(),
    onStep: vi.fn(),
    onEnded: vi.fn(),
  }
}

const mount = (props: Partial<ComponentProps<typeof PlaybackBar>> = {}) => {
  const playback = playbackOf()
  const onRemovalPreview = vi.fn()
  act(() =>
    root.render(
      <PlaybackBar
        playback={playback}
        onClose={playback.onClose}
        removalPreview
        onRemovalPreview={onRemovalPreview}
        {...props}
      />,
    ),
  )
  return { onRemovalPreview }
}

const removal = () => host.querySelector<HTMLButtonElement>('[aria-label="Material Removal"]')!
const tipOf = (element: Element) =>
  element.closest('span:has(> [data-tip])')?.querySelector('[data-tip]')?.textContent
const describedBy = (element: Element) =>
  (element.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .filter(Boolean)
    .map((id) => document.getElementById(id)?.textContent)

describe('playback bar controls and feedback', () => {
  it('has no stock-visibility button and says nothing while removal is ready', () => {
    mount({ removalStatus: null })
    expect(host.querySelector('[aria-label="Stock"]')).toBeNull()
    expect(host.textContent).not.toContain('Hide stock')
    expect(host.querySelector('[role="status"]')).toBeNull()
    expect(host.querySelector('[role="alert"]')).toBeNull()
    expect(host.textContent).not.toContain('IPG-anchored')
    for (const label of [
      'Material Removal',
      'Play',
      'Playback position',
      'Playback speed',
      'Autoplay next operation',
      'Previous operation',
      'Next operation',
      'Close simulation',
    ]) {
      expect(host.querySelector(`[aria-label="${label}"]`)).not.toBeNull()
    }
    expect(removal().getAttribute('aria-busy')).toBeNull()
    expect(removal().getAttribute('aria-pressed')).toBe('true')
  })

  it('explains that material removal is an approximate visual preview', () => {
    mount()
    expect(tipOf(removal())).toBe(
      'Material RemovalApproximate visual preview only, not CAM verification.',
    )
    expect(host.textContent).not.toContain('Experimental material removal')
  })

  it('marks Material Removal busy while it prepares or seeks, with no sentence', () => {
    mount({ removalStatus: REMOVAL_BUSY })
    expect(removal().getAttribute('aria-busy')).toBe('true')
    expect(host.querySelector('[role="status"]')).toBeNull()
    expect(host.textContent).not.toMatch(/preparing|seeking/i)
  })

  it('greys Material Removal where the operation cannot be previewed, saying why, and keeps it focusable', () => {
    const reason = 'Needs the stock models before and after this operation'
    const status: RemovalStatus = { kind: 'unavailable', reason }
    const { onRemovalPreview } = mount({ removalStatus: status })
    const button = removal()
    expect(button.getAttribute('aria-disabled')).toBeNull()
    expect(button.disabled).toBe(false)
    expect(button.getAttribute('aria-pressed')).toBe('false')
    expect(tipOf(button)).toBe(reason)
    expect(describedBy(button)).toEqual([reason])
    // Greyed while on, so a press is how it is turned off: it cannot be stranded on.
    act(() => button.click())
    expect(onRemovalPreview).toHaveBeenCalledExactlyOnceWith(false)
    expect(host.querySelector('[role="alert"]')).toBeNull()
  })

  it('keeps an unavailable Material Removal off, telling why, when it is off', () => {
    const reason = 'Needs the stock models before and after this operation'
    const { onRemovalPreview } = mount({
      removalPreview: false,
      removalStatus: { kind: 'unavailable', reason },
    })
    expect(removal().getAttribute('aria-disabled')).toBe('true')
    act(() => removal().click())
    expect(onRemovalPreview).not.toHaveBeenCalled()
    expect(tipOf(removal())).toBe(reason)
  })

  it('says a failed preview in an alert beside the bar, which the button points at', () => {
    mount({ removalStatus: REMOVAL_FAILED })
    const alert = host.querySelector('[role="alert"]')!
    expect(alert.textContent).toBe('Removal preview failed for this operation.')
    expect(removal().getAttribute('aria-describedby')).toBe(alert.id)
    // Still a switch: turning it off is how to leave the failure.
    expect(removal().getAttribute('aria-disabled')).toBeNull()
  })

  it('says, over the bar, that stock shows its planned size while its model did not load', () => {
    mount({ stockMissing: true })
    expect(host.textContent).toContain('Showing the planned stock size: its model did not load')
    expect(host.querySelector('[role="status"]')).toBeNull()
    mount({ stockMissing: false })
    expect(host.textContent).not.toContain('planned stock size')
  })
})
