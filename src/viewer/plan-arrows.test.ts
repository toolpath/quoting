import { describe, expect, it } from 'vitest'
import { UNANALYZED_ARROW_COLOR, planArrows } from './plan-arrows'

const up = { x: 0, y: 0, z: 1 }
const down = { x: 0, y: 0, z: -1 }
const side = { x: 1, y: 0, z: 0 }

describe('planArrows', () => {
  it('keeps the analyzed as candidates and draws the rest gray, indexed past them', () => {
    expect(planArrows([up, down], [up, down, side], null)).toEqual({
      directions: [up, down],
      shown: null,
      unanalyzed: [{ direction: side, color: UNANALYZED_ARROW_COLOR, index: 2 }],
      bouncing: null,
    })
  })

  it('draws an unanalyzed direction in a colour chosen for it, which it keeps (D-56)', () => {
    expect(
      planArrows([up, down], [up, down, side], null, [{ direction: side, color: 0x123456 }])
        .unanalyzed,
    ).toEqual([{ direction: side, color: 0x123456, index: 2 }])
  })

  it('lists only the unanalyzed arrows that are shown', () => {
    const plannable = [up, down, side]
    expect(planArrows([up], plannable, [0, 2]).unanalyzed.map((named) => named.index)).toEqual([2])
    expect(planArrows([up], plannable, 1).unanalyzed.map((named) => named.index)).toEqual([1])
    expect(planArrows([up], plannable, -1).unanalyzed).toEqual([])
  })

  it('has nothing gray when every detected direction is analyzed', () => {
    expect(planArrows([up, down], [up, down], null).unanalyzed).toEqual([])
  })

  it('draws a recoloured direction as a named arrow in its colour, out of the candidates shown', () => {
    const colors = [{ direction: { ...down }, color: 0xff0000 }]
    expect(planArrows([up, down], [up, down, side], null, colors)).toEqual({
      directions: [up, down],
      shown: [0],
      unanalyzed: [
        { direction: down, color: 0xff0000, index: 1 },
        { direction: side, color: UNANALYZED_ARROW_COLOR, index: 2 },
      ],
      bouncing: null,
    })
  })

  it('draws a recoloured direction only where it is shown, and none of the candidates where only it is', () => {
    const colors = [{ direction: down, color: 0xff0000 }]
    expect(planArrows([up, down], [up, down], 0, colors)).toEqual({
      directions: [up, down],
      shown: [0],
      unanalyzed: [],
      bouncing: null,
    })
    expect(planArrows([up, down], [up, down], 1, colors)).toEqual({
      directions: [up, down],
      shown: -1,
      unanalyzed: [{ direction: down, color: 0xff0000, index: 1 }],
      bouncing: null,
    })
  })

  describe('bounce', () => {
    const colorOf = (index: number) => 0x100 + index

    it('takes a drawn candidate out of the shown, to be drawn moving in its colour', () => {
      expect(planArrows([up, down], [up, down], null, [], { index: 1, colorOf })).toEqual({
        directions: [up, down],
        shown: [0],
        unanalyzed: [],
        bouncing: { direction: down, color: 0x101, index: 1 },
      })
    })

    it('moves a recoloured or a gray arrow in its own colour', () => {
      const colors = [{ direction: down, color: 0xff0000 }]
      expect(
        planArrows([up, down], [up, down], null, colors, { index: 1, colorOf }).bouncing,
      ).toEqual({ direction: down, color: 0xff0000, index: 1 })
      const gray = planArrows([up], [up, side], null, [], { index: 1, colorOf })
      expect(gray.bouncing).toEqual({ direction: side, color: UNANALYZED_ARROW_COLOR, index: 1 })
      expect(gray.unanalyzed).toEqual([])
    })

    it('leaves out arrows still in the air from an earlier jump', () => {
      const result = planArrows([up, down], [up, down, side], null, [], null, [0, 2])
      expect(result.shown).toEqual([1])
      expect(result.unanalyzed).toEqual([])
    })

    it('moves nothing that is not drawn', () => {
      const result = planArrows([up, down], [up, down], 0, [], { index: 1, colorOf })
      expect(result.bouncing).toBeNull()
      expect(result.shown).toBe(0)
    })
  })
})
