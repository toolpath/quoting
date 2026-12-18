import { describe, expect, it } from 'vitest'
import { expediteLabel, toLeadTime, type LeadTime } from './lead-time'

const LEAD_TIME: LeadTime = {
  businessDays: 15,
  expedite: [
    { daysFaster: 3, markupPercent: 20 },
    { daysFaster: 5, markupPercent: 35 },
  ],
}

describe('toLeadTime', () => {
  it('reads a lead time, fastest option last', () => {
    expect(
      toLeadTime({
        businessDays: 15,
        expedite: [
          { daysFaster: 5, markupPercent: 35 },
          { daysFaster: 3, markupPercent: 20 },
        ],
      }),
    ).toEqual(LEAD_TIME)
  })

  it('reads a lead time with no faster options', () => {
    expect(toLeadTime({ businessDays: 10, expedite: [] })).toEqual({
      businessDays: 10,
      expedite: [],
    })
  })

  it('rounds a markup to two places', () => {
    expect(
      toLeadTime({ businessDays: 10, expedite: [{ daysFaster: 1, markupPercent: 12.345 }] })
        ?.expedite[0]!.markupPercent,
    ).toBe(12.35)
  })

  it.each([
    ['nothing', null],
    ['no standard lead time', { expedite: [] }],
    ['part of a day', { businessDays: 2.5, expedite: [] }],
    ['no days', { businessDays: 0, expedite: [] }],
    ['more than a year of days', { businessDays: 366, expedite: [] }],
    ['an option not faster', { businessDays: 5, expedite: [{ daysFaster: 5, markupPercent: 10 }] }],
    [
      'two options for the same day',
      {
        businessDays: 15,
        expedite: [
          { daysFaster: 3, markupPercent: 10 },
          { daysFaster: 3, markupPercent: 20 },
        ],
      },
    ],
    [
      'a sixth option',
      {
        businessDays: 15,
        expedite: [1, 2, 3, 4, 5, 6].map((daysFaster) => ({ daysFaster, markupPercent: 10 })),
      },
    ],
    ['a negative markup', { businessDays: 5, expedite: [{ daysFaster: 1, markupPercent: -5 }] }],
    [
      'a markup past 1000%',
      { businessDays: 5, expedite: [{ daysFaster: 1, markupPercent: 1001 }] },
    ],
  ])('reads %s as no lead time', (_, value) => {
    expect(toLeadTime(value)).toBeNull()
  })
})

describe('words', () => {
  it('names an expedite ordered', () => {
    expect(expediteLabel({ businessDays: 12, markupPercent: 20 })).toBe(
      'Expedited to 12 business days (+20%)',
    )
  })
})
