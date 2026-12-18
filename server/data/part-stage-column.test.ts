import { describe, expect, it } from 'vitest'
import { PART_STAGES } from '@toolpath/quoting'
import { PART_STAGE_COLUMN } from './part-stage-column'

describe('the parts.stage column', () => {
  it('reads each of the four stages as itself, and any other value as Plan Part', () => {
    for (const stage of PART_STAGES) {
      expect(PART_STAGE_COLUMN.from(stage)).toBe(stage)
    }
    expect(PART_STAGE_COLUMN.from('')).toBe('setup')
    expect(PART_STAGE_COLUMN.from('shipped')).toBe('setup')
  })

  it('writes a stage as it is', () => {
    expect(PART_STAGE_COLUMN.to('review')).toBe('review')
  })
})
