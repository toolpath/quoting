import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { type PlanRules, readingOf } from '@toolpath/plan'
import { FeaturePicker, pickerView, type PickerInput, type PickerPart } from './feature-picker'
import { NO_DEFAULTS } from './part-rules'
import '../../test/helpers/ui-matchers'

const regions: Record<string, Array<number>> = { pocket: [2, 3], floor: [3], wall: [2, 3, 7] }
const context: PlanRules = {
  regionsOf: (tag) => regions[tag] ?? [],
  kernel: 'k1',
  defaults: NO_DEFAULTS,
}
const part: PickerPart = {
  featureLabel: (tag) => tag[0]!.toUpperCase() + tag.slice(1),
}
const inputOf = (feature: PickerInput['feature'], partOf: PickerPart = part): PickerInput => ({
  feature,
  now: readingOf([], null),
  context,
  part: partOf,
})
const selected = (tag: string | null, readings: Array<string>) => ({ tag, readings })

describe('pickerView', () => {
  it('offers a selection’s readings as the features on the face, the one selected pressed', () => {
    const view = pickerView(
      inputOf(selected('floor', ['pocket', 'floor']), {
        ...part,
        colorOf: (tag) => (tag === 'floor' ? '#123456' : undefined),
      }),
    )
    expect(view?.label).toBe('Features on this face')
    expect(view?.options.map((option) => [option.label, option.on, option.color])).toEqual([
      ['Pocket', false, undefined],
      ['Floor', true, '#123456'],
    ])
    // One reading offers no choice.
    expect(pickerView(inputOf(selected('pocket', ['pocket'])))).toBeNull()
  })
})

describe('FeaturePicker', () => {
  const view = pickerView(inputOf(selected('pocket', ['pocket', 'floor'])))!

  it('offers the readings as pressable options, lit on the part while the pointer is on one', () => {
    const onPick = vi.fn()
    const onHover = vi.fn()
    render(<FeaturePicker {...view} onPick={onPick} onHover={onHover} />)
    const options = screen.getByRole('group', { name: 'Features on this face' })
    expect(within(options).getByRole('button', { name: /^Pocket/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    const floor = within(options).getByRole('button', { name: /^Floor/ })
    expect(floor).toHaveAttribute('aria-pressed', 'false')
    expect(floor).toHaveTextContent('1 face · Toolpath Decides')
    fireEvent.mouseEnter(floor)
    expect(onHover).toHaveBeenLastCalledWith('floor')
    fireEvent.click(floor)
    expect(onPick).toHaveBeenCalledExactlyOnceWith('floor')
    fireEvent.focus(floor)
    fireEvent.blur(floor)
    expect(onHover).toHaveBeenLastCalledWith(null)
    fireEvent.mouseEnter(floor)
    fireEvent.mouseLeave(options)
    expect(onHover).toHaveBeenLastCalledWith(null)
  })

  it('compact, is a row of chips with no detail', () => {
    render(<FeaturePicker {...view} compact onPick={() => undefined} onHover={() => undefined} />)
    const options = screen.getByRole('group', { name: 'Features on this face' })
    expect(options).toHaveClass('flex-row')
    expect(within(options).getByRole('button', { name: /^Floor/ })).not.toHaveTextContent('1 face')
  })
})
