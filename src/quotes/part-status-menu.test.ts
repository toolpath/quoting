import { describe, expect, it } from 'vitest'
import type { PartState } from '@toolpath/quoting'
import { moveWords } from './part-status-menu'

const priced = (review: 'new' | 'approved', edited = false): PartState => ({
  kind: 'priced',
  review,
  edited,
})

describe('what a move says before it is made', () => {
  it('says times that arrive later are set aside, for an estimate without times', () => {
    expect(
      moveWords(
        { kind: 'withoutTimes' },
        { stage: 'setup', state: { kind: 'planning' } },
        'estimate',
      ),
    ).toEqual({
      label: 'Estimate without times',
      note: 'Times that arrive later are set aside',
    })
  })

  it('says a signed-off part loses its approval when moved out of Quote', () => {
    expect(
      moveWords({ kind: 'move' }, { stage: 'quote', state: priced('approved') }, 'estimate'),
    ).toEqual({ label: 'Back to Estimate', note: 'Takes its approval back, off the quote' })
  })

  it('says nothing of an approval a part in Quote does not have', () => {
    expect(
      moveWords({ kind: 'move' }, { stage: 'quote', state: priced('new', true) }, 'setup'),
    ).toEqual({ label: 'Back to Plan Part' })
  })

  it('says the estimate is of the earlier plan when an edited plan moves to Estimate', () => {
    expect(
      moveWords({ kind: 'move' }, { stage: 'review', state: priced('new', true) }, 'estimate'),
    ).toEqual({ label: 'Move to Estimate', note: 'Its estimate is of the earlier plan' })
    expect(
      moveWords({ kind: 'move' }, { stage: 'review', state: priced('new') }, 'estimate'),
    ).toEqual({ label: 'Move to Estimate' })
  })

  it('keeps the reason of a refused move', () => {
    expect(
      moveWords(
        { kind: 'refused', reason: 'The model is still being read.' },
        { stage: 'quote', state: priced('approved') },
        'estimate',
      ),
    ).toEqual({ label: 'Back to Estimate', note: 'The model is still being read.' })
  })
})
