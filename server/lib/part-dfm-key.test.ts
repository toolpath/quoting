import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { makeRule, type DfmRuleRef } from '../../src/common/dfm-rule-sets'
import { rulesKey } from './part-dfm'

const rule = (overrides: Partial<DfmRuleRef> = {}): DfmRuleRef =>
  ({
    ...makeRule('feature', 'hole', 'ld', 'mm', {
      id: 'deep',
      value: 8,
      time: { kind: 'multiply', factor: 1.5 },
    }),
    setId: 's',
    ...overrides,
  }) as DfmRuleRef

describe('rulesKey', () => {
  it('changes when only a rule’s time adjustment does', () => {
    expect(rulesKey([rule({ time: { kind: 'multiply', factor: 2 } })])).not.toBe(rulesKey([rule()]))
    expect(rulesKey([rule({ time: { kind: 'add', seconds: 60 } })])).not.toBe(rulesKey([rule()]))
  })

  it('D-30: changes when only a rule’s note does', () => {
    expect(rulesKey([rule({ note: 'Needs the long drill' })])).not.toBe(rulesKey([rule()]))
    expect(rulesKey([rule({ note: 'Needs the long drill' })])).not.toBe(
      rulesKey([rule({ note: 'Needs the longer drill' })]),
    )
  })

  it('changes when only a rule’s colour does', () => {
    expect(rulesKey([rule({ color: 'red' })])).not.toBe(rulesKey([rule({ color: 'yellow' })]))
  })

  it('is the same for the same rules, in any order of rules or of their fields', () => {
    const a = rule()
    const b = rule({ id: 'other', value: 3 })
    const shuffled = Object.fromEntries(Object.entries(a).reverse()) as DfmRuleRef
    expect(rulesKey([b, shuffled])).toBe(rulesKey([a, b]))
  })

  it('differs from a key of the check before this version, so its checks read as stale', () => {
    // Before, no rules hashed nothing.
    const before = createHash('sha256').update('').digest('base64url').slice(0, 16)
    expect(rulesKey([])).not.toBe(before)
  })

  it('F-5: differs from a key of check 7, before rules had colours, so every check reads as stale', () => {
    const before = createHash('sha256').update('v7').digest('base64url').slice(0, 16)
    expect(rulesKey([])).not.toBe(before)
  })

  it('differs from a key of check 5, which still flagged features of invalid geometry', () => {
    const before = createHash('sha256').update('v5').digest('base64url').slice(0, 16)
    expect(rulesKey([])).not.toBe(before)
  })
})
