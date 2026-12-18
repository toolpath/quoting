import { describe, expect, it } from 'vitest'
import { failed, succeeded } from './toast-message'

describe('how long a toast stays', () => {
  it('keeps a failure until it is closed, with a button or without', () => {
    expect(failed('Not saved', 'Could not save.')).toMatchObject({ type: 'error', timeout: 0 })
    expect(
      failed('Not saved', 'Could not save.', { label: 'Retry', onClick: () => undefined }),
    ).toMatchObject({ type: 'error', timeout: 0 })
  })

  it('leaves a success to go by itself', () => {
    expect(succeeded('Saved', 'Profile saved.')).not.toHaveProperty('timeout')
  })
})
