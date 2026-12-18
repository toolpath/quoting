import { describe, expect, it } from 'vitest'
import type { ActionToolpath } from '../api'
import type { PlanSetup } from '../estimate/adapter'
import {
  AT_REST,
  CLOCK_PUBLISH_MS,
  FIRST_FRAME_SECONDS,
  INITIAL_PLAYBACK,
  MAX_FRAME_SECONDS,
  PLAYBACK_SPEEDS,
  playbackLookahead,
  adjacentAction,
  advancePlayback,
  createPlaybackClock,
  formatClock,
  machiningOrder,
  nothingToPlay,
  reachableOrder,
  startAction,
  updatePlayback,
  type FrameCarry,
  type PlaybackSpeed,
  type PlaybackState,
} from './playback'

describe('formatClock', () => {
  it('writes minutes and seconds, and hours once there are any', () => {
    expect(formatClock(5)).toBe('0:05')
    expect(formatClock(631)).toBe('10:31')
    expect(formatClock(3723)).toBe('1:02:03')
  })

  it('rounds to the second, as the machining time is written', () => {
    expect(formatClock(59.6)).toBe('1:00')
    expect(formatClock(0.4)).toBe('0:00')
  })

  it('reads nothing sensible as zero', () => {
    expect(formatClock(-3)).toBe('0:00')
    expect(formatClock(Number.NaN)).toBe('0:00')
  })
})

describe('adjacentAction', () => {
  const order = ['a', 'b', 'c']

  it('steps forward and back', () => {
    expect(adjacentAction(order, 'b', 1)).toBe('c')
    expect(adjacentAction(order, 'b', -1)).toBe('a')
  })

  it('is null at either end', () => {
    expect(adjacentAction(order, 'c', 1)).toBeNull()
    expect(adjacentAction(order, 'a', -1)).toBeNull()
  })

  it('is null for an action it does not know', () => {
    expect(adjacentAction(order, 'z', 1)).toBeNull()
  })
})

const action = (actionId: string, machiningTime: number | null) => ({
  actionId,
  idx: 0,
  toolName: 'T',
  machiningTime,
})

const row = (sourceKey: string, actionId: string) => ({
  type: 'action' as const,
  sourceKey,
  metadata: { actionId },
})

describe('machiningOrder', () => {
  const setups: Array<PlanSetup> = [
    { idx: 0, actions: [action('a1', 10), action('a2', null)] },
    { idx: 1, actions: [action('b1', 20)] },
  ]

  it('follows the plan’s setups and actions, not the table’s order', () => {
    // The table shows b1 first — a person moved it — but the machine still cuts a1, a2, then b1.
    const lines = [row('action:1:0', 'b1'), row('action:0:1', 'a2'), row('action:0:0', 'a1')]
    expect(machiningOrder(setups, lines)).toEqual([
      { actionId: 'a1', sourceKey: 'action:0:0', total: 10 },
      { actionId: 'a2', sourceKey: 'action:0:1', total: null },
      { actionId: 'b1', sourceKey: 'action:1:0', total: 20 },
    ])
  })

  it('finds a re-parented row by the action id it carries', () => {
    const moved = { ...row('action:1:0', 'b1'), parentSourceKey: 'setup:0' }
    const lines = [row('action:0:0', 'a1'), row('action:0:1', 'a2'), moved]
    expect(machiningOrder(setups, lines).map(({ sourceKey }) => sourceKey)).toEqual([
      'action:0:0',
      'action:0:1',
      'action:1:0',
    ])
  })

  it('leaves out an action with no row, and rows that are not actions', () => {
    const lines = [
      row('action:0:0', 'a1'),
      { type: 'setup' as const, sourceKey: 'setup:1', metadata: { actionId: 'b1' } },
    ]
    expect(machiningOrder(setups, lines).map(({ actionId }) => actionId)).toEqual(['a1'])
  })
})

describe('reachableOrder', () => {
  const order = [
    { actionId: 'a', sourceKey: 'ra', total: 10 },
    { actionId: 'refused', sourceKey: 'rr', total: null },
    { actionId: 'empty', sourceKey: 're', total: 5 },
    { actionId: 'b', sourceKey: 'rb', total: 7 },
  ]
  const isEmpty = (actionId: string) => actionId === 'empty'

  it('skips refused actions and actions whose toolpath came back empty', () => {
    expect(reachableOrder(order, 'a', isEmpty)).toEqual(['a', 'b'])
    expect(adjacentAction(reachableOrder(order, 'a', isEmpty), 'a', 1)).toBe('b')
  })

  it('keeps the action on the bar, so there is somewhere to step from', () => {
    expect(reachableOrder(order, 'empty', isEmpty)).toEqual(['a', 'empty', 'b'])
    expect(reachableOrder(order, 'refused', isEmpty)).toEqual(['a', 'refused', 'b'])
  })

  it('keeps an action whose toolpath has not been fetched yet', () => {
    expect(reachableOrder(order, 'a', () => false)).toEqual(['a', 'empty', 'b'])
  })
})

describe('startAction', () => {
  const order = [
    { actionId: 'refused', sourceKey: 'rr', total: null },
    { actionId: 'empty', sourceKey: 're', total: 5 },
    { actionId: 'a', sourceKey: 'ra', total: 10 },
    { actionId: 'b', sourceKey: 'rb', total: 7 },
    { actionId: 'c', sourceKey: 'rc', total: 3 },
  ]
  const isEmpty = (actionId: string) => actionId === 'empty'

  it('starts at the plan’s first playable action while the selection covers none', () => {
    expect(startAction(order, [], isEmpty)?.sourceKey).toBe('ra')
  })

  it('starts at the selection’s first in machining order, not the order given', () => {
    expect(startAction(order, ['c', 'b'], isEmpty)?.sourceKey).toBe('rb')
    expect(startAction(order, ['b'], isEmpty)?.sourceKey).toBe('rb')
  })

  it('passes over the selection’s refused and empty actions', () => {
    expect(startAction(order, ['refused', 'empty', 'c'], isEmpty)?.sourceKey).toBe('rc')
  })

  it('starts at an action whose toolpath has not arrived', () => {
    expect(startAction(order, ['empty'], () => false)?.sourceKey).toBe('re')
  })

  it('has nowhere to start in a selection with nothing to play, or a plan without', () => {
    expect(startAction(order, ['refused', 'empty'], isEmpty)).toBeNull()
    expect(startAction([], [], isEmpty)).toBeNull()
    expect(startAction(order.slice(0, 2), [], isEmpty)).toBeNull()
  })
})

describe('updatePlayback', () => {
  const at = (over: Partial<PlaybackState>): PlaybackState => ({
    ...INITIAL_PLAYBACK,
    actionId: 'a',
    total: 60,
    ...over,
  })

  it('opens paused at the start, even after partial or completed playback', () => {
    expect(updatePlayback(at({ seconds: 12, playing: true }), { type: 'open' })).toMatchObject({
      open: true,
      playing: false,
      seconds: 0,
    })
    expect(updatePlayback(at({ seconds: 60 }), { type: 'open' }).seconds).toBe(0)
  })

  it('plays on from where it stands', () => {
    expect(updatePlayback(at({ seconds: 12 }), { type: 'play' })).toMatchObject({
      playing: true,
      seconds: 12,
    })
  })

  it('starts over when play is pressed at the end', () => {
    expect(updatePlayback(at({ seconds: 60 }), { type: 'play' })).toMatchObject({
      playing: true,
      seconds: 0,
    })
  })

  it('pauses on a seek, within the action', () => {
    const playing = at({ seconds: 5, playing: true })
    expect(updatePlayback(playing, { type: 'seek', seconds: 30 })).toMatchObject({
      playing: false,
      seconds: 30,
    })
    expect(updatePlayback(playing, { type: 'seek', seconds: 90 }).seconds).toBe(60)
    expect(updatePlayback(playing, { type: 'seek', seconds: -4 }).seconds).toBe(0)
  })

  it('starts a person’s new action at zero, paused, regardless of autoplay or prior completion', () => {
    for (const autoplay of [true, false]) {
      for (const seconds of [20, 60]) {
        const playing = at({ open: true, seconds, playing: true, autoplay })
        expect(updatePlayback(playing, { type: 'select', actionId: 'b', total: 45 })).toMatchObject(
          {
            open: true,
            actionId: 'b',
            total: 45,
            seconds: 0,
            playing: false,
          },
        )
      }
    }
  })
  it('keeps a selected action at zero when its duration arrives late', () => {
    const waiting = updatePlayback(INITIAL_PLAYBACK, { type: 'select', actionId: 'a', total: 0 })
    const opened = updatePlayback(waiting, { type: 'open' })
    expect(updatePlayback(opened, { type: 'select', actionId: 'a', total: 60 })).toMatchObject({
      open: true,
      actionId: 'a',
      total: 60,
      seconds: 0,
      playing: false,
    })
    expect(
      updatePlayback(at({ seconds: 0 }), { type: 'select', actionId: 'a', total: 90 }).seconds,
    ).toBe(0)
  })

  it('closes when the selection is no longer one action', () => {
    expect(
      updatePlayback(at({ open: true, playing: true }), {
        type: 'select',
        actionId: null,
        total: 0,
      }),
    ).toMatchObject({ open: false, playing: false, actionId: null })
  })

  it('keeps its place when the same action is re-timed', () => {
    const next = updatePlayback(at({ seconds: 50, playing: true }), {
      type: 'select',
      actionId: 'a',
      total: 40,
    })
    expect(next).toMatchObject({ seconds: 40, total: 40, playing: true })
    expect(
      updatePlayback(at({ seconds: 30 }), { type: 'select', actionId: 'a', total: 90 }),
    ).toMatchObject({ seconds: 30, total: 90 })
  })

  it('stays at the end, with the whole path showing, when an action there is re-timed', () => {
    // Paused at the end is the whole path. Left at the old length, a longer action would lose the
    // part of its path past that point.
    const atEnd = at({ seconds: 60 })
    expect(updatePlayback(atEnd, { type: 'select', actionId: 'a', total: 90 })).toMatchObject({
      seconds: 90,
      total: 90,
    })
    expect(updatePlayback(atEnd, { type: 'select', actionId: 'a', total: 40 })).toMatchObject({
      seconds: 40,
      total: 40,
    })
  })

  it('sets any offered speed from any other, and changes nothing else', () => {
    // Down as readily as up — 50× straight to 1× — and a pick never pauses or seeks.
    for (const from of PLAYBACK_SPEEDS) {
      for (const to of PLAYBACK_SPEEDS) {
        const playing = at({ speed: from, playing: true, seconds: 12 })
        expect(updatePlayback(playing, { type: 'speed', speed: to })).toEqual({
          ...playing,
          speed: to,
        })
      }
    }
  })

  const B = { actionId: 'b', total: 45 }

  describe('with autoplay on', () => {
    it('is on until someone turns it off', () => {
      expect(INITIAL_PLAYBACK.autoplay).toBe(true)
    })

    it('carries on into the next action from its start, still playing', () => {
      expect(
        updatePlayback(at({ open: true, seconds: 60, playing: true }), { type: 'end', next: B }),
      ).toMatchObject({ open: true, actionId: 'b', total: 45, seconds: 0, playing: true })
    })

    it('stops at the end of the last action', () => {
      expect(
        updatePlayback(at({ seconds: 59.99, playing: true }), { type: 'end', next: null }),
      ).toMatchObject({ actionId: 'a', playing: false, seconds: 60 })
    })
  })

  describe('with autoplay off', () => {
    const ending = at({ autoplay: false, seconds: 60, playing: true })

    it('stops where the action runs out, paused, though another follows it', () => {
      expect(updatePlayback(ending, { type: 'end', next: B })).toMatchObject({
        actionId: 'a',
        total: 60,
        seconds: 60,
        playing: false,
      })
    })

    it('starts the same action over when play is pressed at its end', () => {
      const stopped = updatePlayback(ending, { type: 'end', next: B })
      expect(updatePlayback(stopped, { type: 'play' })).toMatchObject({
        actionId: 'a',
        seconds: 0,
        playing: true,
      })
    })
  })

  describe('turning autoplay on and off', () => {
    it('flips the switch and nothing else', () => {
      const playing = at({ seconds: 12, playing: true })
      const off = updatePlayback(playing, { type: 'autoplay' })
      expect(off).toEqual({ ...playing, autoplay: false })
      expect(updatePlayback(off, { type: 'autoplay' })).toEqual(playing)
    })

    it('does not advance when turned on while paused at the end', () => {
      const stopped = at({ autoplay: false, seconds: 60, playing: false })
      expect(updatePlayback(stopped, { type: 'autoplay' })).toMatchObject({
        autoplay: true,
        actionId: 'a',
        seconds: 60,
        playing: false,
      })
    })

    it('leaves the action playing, and decides only how it ends', () => {
      // Turned off mid-action: this action still plays out, then stops at its end.
      const turnedOff = updatePlayback(at({ seconds: 30, playing: true }), { type: 'autoplay' })
      expect(turnedOff).toMatchObject({ playing: true, seconds: 30 })
      expect(updatePlayback({ ...turnedOff, seconds: 60 }, { type: 'end', next: B })).toMatchObject(
        { actionId: 'a', seconds: 60, playing: false },
      )

      // Turned on mid-action: this action carries on into the next when it runs out.
      const turnedOn = updatePlayback(at({ autoplay: false, seconds: 30, playing: true }), {
        type: 'autoplay',
      })
      expect(updatePlayback({ ...turnedOn, seconds: 60 }, { type: 'end', next: B })).toMatchObject({
        actionId: 'b',
        seconds: 0,
        playing: true,
      })
    })
  })

  it('closes paused', () => {
    expect(updatePlayback(at({ open: true, playing: true }), { type: 'close' })).toMatchObject({
      open: false,
      playing: false,
    })
  })

  it('does nothing about an end heard while paused', () => {
    // A stale end, from a render that had not yet seen a person's click pause the clock on the row
    // they chose. Carrying on from it would move playback, and the selection, somewhere else.
    const chosen = at({ open: true, actionId: 'refused', seconds: 0, total: 0, playing: false })
    expect(updatePlayback(chosen, { type: 'end', next: B })).toBe(chosen)
    const stopped = at({ autoplay: false, seconds: 20, playing: false })
    expect(updatePlayback(stopped, { type: 'end', next: null })).toBe(stopped)
  })
})

describe('nothingToPlay', () => {
  const PATH: ActionToolpath = {
    points: [0, 0, 0, 1, 0, 0],
    sections: [{ start: 0, end: 2, kind: 'Cutting' }],
  }
  const playingA = { playing: true, actionId: 'a' }

  it('ends a playing action whose toolpath came back empty', () => {
    expect(nothingToPlay(playingA, 'a', null, false)).toBe('end')
  })

  it('pauses on a playing action whose toolpath failed to load, rather than passing it over', () => {
    expect(nothingToPlay(playingA, 'a', undefined, true)).toBe('pause')
  })

  it('waits for a toolpath on its way, and leaves one that is here to play', () => {
    expect(nothingToPlay(playingA, 'a', undefined, false)).toBeNull()
    expect(nothingToPlay(playingA, 'a', PATH, false)).toBeNull()
  })

  it('does nothing once the clock is paused, whatever the render asking still saw', () => {
    // A person clicked a refused row while playing. The clock paused before paint; the effects of
    // the render that saw playback playing run after, and an end from them would move the row.
    expect(
      nothingToPlay({ playing: false, actionId: 'refused' }, 'refused', null, false),
    ).toBeNull()
    expect(nothingToPlay({ playing: false, actionId: 'a' }, 'a', undefined, true)).toBeNull()
  })

  it('does nothing about an action that is not the clock’s', () => {
    expect(nothingToPlay(playingA, 'b', null, false)).toBeNull()
    expect(nothingToPlay(playingA, null, null, false)).toBeNull()
  })
})

describe('advancePlayback', () => {
  const playing = { seconds: 0, playing: true, speed: 1 as PlaybackSpeed }
  const running: FrameCarry = { running: true, reported: false }

  it('moves nothing while paused, asks for no frame, and forgets an end it said', () => {
    const paused = { ...playing, seconds: 12, playing: false }
    expect(advancePlayback(paused, 60, 0.5, { running: true, reported: true })).toEqual({
      seconds: 12,
      report: false,
      again: false,
      carry: AT_REST,
    })
  })

  it('steps the first frame after a rest one ordinary frame, however long the rest', () => {
    // A minute paused: the frame that wakes the canvas reports every second of it.
    const woken = advancePlayback({ ...playing, seconds: 10 }, 60, 60, AT_REST)
    expect(woken.seconds).toBeCloseTo(10 + FIRST_FRAME_SECONDS)
    expect(woken).toMatchObject({ report: false, again: true, carry: running })
  })

  it('plays in real time on a slow canvas, rather than slowing down with it', () => {
    // Twenty frames a second, after the first: a second of them is a second of machining at 1×.
    let seconds = 0
    let carry = running
    for (let frame = 0; frame < 20; frame += 1) {
      const step = advancePlayback({ ...playing, seconds }, 60, 1 / 20, carry)
      seconds = step.seconds
      carry = step.carry
    }
    expect(seconds).toBeCloseTo(1)
  })

  it('caps a frame that stalled, so a tab in the background does not send the tool far', () => {
    expect(advancePlayback({ ...playing, seconds: 10 }, 60, 5, running).seconds).toBeCloseTo(
      10 + MAX_FRAME_SECONDS,
    )
  })

  it.each(PLAYBACK_SPEEDS)('moves at the speed picked (%s×)', (speed) => {
    expect(advancePlayback({ ...playing, speed }, 60, 0.02, running).seconds).toBeCloseTo(
      0.02 * speed,
    )
  })

  it('takes a frame that reports no time as no step', () => {
    expect(advancePlayback({ ...playing, seconds: 5 }, 60, Number.NaN, running).seconds).toBe(5)
    expect(advancePlayback({ ...playing, seconds: 5 }, 60, -1, running).seconds).toBe(5)
  })

  it('stops at the end, says so once, and asks for no more frames', () => {
    const last = advancePlayback({ ...playing, seconds: 59.99 }, 60, 0.05, running)
    expect(last).toEqual({
      seconds: 60,
      report: true,
      again: false,
      carry: { running: false, reported: true },
    })
    expect(advancePlayback({ ...playing, seconds: 60 }, 60, 0.05, last.carry)).toMatchObject({
      seconds: 60,
      report: false,
      again: false,
    })
  })

  it('says the end of an action whose first frame runs past it', () => {
    // A 0.2 s spot drill, reached by autoplay at 10×: the first frame's step is past its
    // whole length. The canvas starts every action at rest, so its end is said like any other.
    expect(advancePlayback({ ...playing, speed: 10 }, 0.2, 0.2, AT_REST)).toEqual({
      seconds: 0.2,
      report: true,
      again: false,
      carry: { running: false, reported: true },
    })
  })

  it('says the end of an action with no length at once, and once', () => {
    const first = advancePlayback(playing, 0, 0.016, AT_REST)
    expect(first).toMatchObject({ seconds: 0, report: true, again: false })
    expect(advancePlayback(playing, 0, 0.016, first.carry).report).toBe(false)
  })

  it('says the end again after a pause, when the action is played to it again', () => {
    const ended = advancePlayback({ ...playing, seconds: 59.99 }, 60, 0.05, running)
    const paused = advancePlayback(
      { ...playing, seconds: 60, playing: false },
      60,
      0.05,
      ended.carry,
    )
    // Play from the start, and on to the end.
    let step = advancePlayback({ ...playing, seconds: 0 }, 60, 0.05, paused.carry)
    step = advancePlayback({ ...playing, seconds: 59.99 }, 60, 0.05, step.carry)
    expect(step.report).toBe(true)
  })
})

describe('bounded autoplay lookahead', () => {
  it('prepares two nearest actions in machining order, including across setup boundaries', () => {
    const order = ['setup-1:a', 'setup-1:b', 'setup-2:c', 'setup-2:d']
    expect(playbackLookahead(order, 'setup-1:a')).toEqual(['setup-1:b', 'setup-2:c'])
    expect(playbackLookahead(order, 'setup-1:b')).toEqual(['setup-2:c', 'setup-2:d'])
    expect(playbackLookahead(order, 'setup-2:c')).toEqual(['setup-2:d'])
    expect(playbackLookahead(order, 'setup-2:d')).toEqual([])
    expect(playbackLookahead(order, 'missing')).toEqual([])
    expect(playbackLookahead(order, null)).toEqual([])
  })
  it('offers 1×, 2×, 5×, 10× and 25×', () => {
    expect(PLAYBACK_SPEEDS).toEqual([1, 2, 5, 10, 25])
  })
})

describe('createPlaybackClock', () => {
  it('passes a running time on at most ten times a second', () => {
    let now = 0
    const clock = createPlaybackClock(() => now)
    let heard = 0
    clock.subscribe(() => {
      heard += 1
    })

    // Sixty frames a second for one second.
    for (let frame = 0; frame < 60; frame += 1) {
      now = (frame * 1000) / 60
      clock.seconds = frame / 60
      clock.tick()
    }
    expect(heard).toBeLessThanOrEqual(1000 / CLOCK_PUBLISH_MS)
    expect(heard).toBeGreaterThan(0)
  })

  it('tells every listener when asked, and keeps one reading until the time moves', () => {
    const clock = createPlaybackClock(() => 0)
    const heard: Array<string> = []
    clock.subscribe(() => heard.push('bar'))
    clock.subscribe(() => heard.push('canvas'))

    clock.seconds = 3
    clock.total = 10
    clock.publish()
    const reading = clock.read()
    expect(reading).toEqual({ seconds: 3, total: 10 })
    clock.publish()
    expect(clock.read()).toBe(reading)
    expect(heard).toEqual(['bar', 'canvas', 'bar', 'canvas'])
  })

  it('stops telling a listener that has gone', () => {
    const clock = createPlaybackClock(() => 0)
    let heard = 0
    const unsubscribe = clock.subscribe(() => {
      heard += 1
    })
    unsubscribe()
    clock.publish()
    expect(heard).toBe(0)
  })
})
