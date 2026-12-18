import { describe, expect, it } from 'vitest'
import { ConsoleMailer } from './console-mailer'
import { PostmarkMailer } from './postmark-mailer'

describe('delivers', () => {
  it('is false for a mailer that only logs and true for one that sends', () => {
    expect(new ConsoleMailer().delivers).toBe(false)
    expect(new PostmarkMailer('token', 'quotes@shop.example').delivers).toBe(true)
  })
})
