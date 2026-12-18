import { describe, expect, it } from 'vitest'
import type { ActionToolpath } from '../api'
import {
  EMPTY_CACHE,
  hasFailed,
  wantedKey,
  withAnswer,
  withFailure,
  withoutFailure,
} from './use-action-toolpaths'

const PATH: ActionToolpath = {
  points: [0, 0, 0, 1, 0, 0],
  sections: [{ start: 0, end: 2, kind: 'Cutting' }],
}

describe('the toolpath cache', () => {
  /** Action `a` selected, then the same while playback fetches `b` ahead of it. */
  const selected = wantedKey(['a'], [])
  const playing = wantedKey(['a'], ['b'])

  it('keeps a failure out of the answers, so the path stays unknown rather than none', () => {
    // Playback reads a null path as "nothing to play" and passes over it: a server error must not.
    const failed = withFailure(EMPTY_CACHE, 'a', selected)
    expect(failed.paths.has('a')).toBe(false)
    expect(hasFailed(failed, 'a', selected)).toBe(true)
  })

  it('holds a failure only until what is wanted changes, which is when it is asked for again', () => {
    // Waiting again from that render on, before the effect that asks has run.
    const failed = withFailure(EMPTY_CACHE, 'a', selected)
    expect(hasFailed(failed, 'a', playing)).toBe(false)
    expect(hasFailed(failed, 'b', selected)).toBe(false)
  })

  it('takes the 404’s null as an answer, and lets any answer end a failure', () => {
    const none = withAnswer(withFailure(EMPTY_CACHE, 'a', selected), 'a', null)
    expect(none.paths.get('a')).toBeNull()
    expect(hasFailed(none, 'a', selected)).toBe(false)
    const retried = withAnswer(withFailure(EMPTY_CACHE, 'a', selected), 'a', PATH)
    expect(retried.paths.get('a')).toBe(PATH)
    expect(hasFailed(retried, 'a', selected)).toBe(false)
  })

  it('forgets a failure once the action is asked for again', () => {
    const failed = withFailure(withFailure(EMPTY_CACHE, 'a', selected), 'b', playing)
    const asked = withoutFailure(failed, 'a')
    expect(hasFailed(asked, 'a', selected)).toBe(false)
    expect(hasFailed(asked, 'b', playing)).toBe(true)
  })

  it('is the same cache when there is no failure to forget, so nothing renders for it', () => {
    const answered = withAnswer(EMPTY_CACHE, 'a', PATH)
    expect(withoutFailure(answered, 'a')).toBe(answered)
  })

  it('leaves the cache it was given alone', () => {
    const failed = withFailure(EMPTY_CACHE, 'a', selected)
    withAnswer(failed, 'a', PATH)
    withoutFailure(failed, 'a')
    expect(failed.paths.size).toBe(0)
    expect(hasFailed(failed, 'a', selected)).toBe(true)
    expect(EMPTY_CACHE.paths.size + EMPTY_CACHE.failed.size).toBe(0)
  })

  it('tells what is selected from what is fetched ahead', () => {
    expect(wantedKey(['a'], [])).not.toBe(wantedKey([], ['a']))
    expect(wantedKey(['a', 'b'], [])).not.toBe(wantedKey(['a'], ['b']))
    expect(wantedKey(['a'], ['b'])).toBe(wantedKey(['a'], ['b']))
  })
})
