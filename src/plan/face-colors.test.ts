import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { ShownFace } from '@toolpath/plan'
import { NOT_MACHINED_COLOR } from '@toolpath/rules'

import { faceHatches, facePaints, unreachablePaints } from './face-colors'

/*
  The Plan page's colour for each face kind `@toolpath/plan` gives. The values are the ones the
  package painted with before it gave kinds, so the part looks as it did.
*/

const up = { direction: { x: 0, y: 0, z: 1 }, directionIndex: 0 }
const side = { direction: { x: 1, y: 0, z: 0 }, directionIndex: 1 }
const colorOf = () => 0x123456

const faces: Array<ShownFace> = [
  { region: 1, kind: 'direction', ...up },
  { region: 2, kind: 'otherDirection' },
  { region: 3, kind: 'done' },
  { region: 4, kind: 'notMachined' },
  { region: 5, kind: 'atShape' },
]

describe('facePaints', () => {
  it('colours each kind as before, with no folder open', () => {
    expect(facePaints(faces, colorOf, false)).toEqual([
      { region: 1, color: 0x123456, weight: 0.85 },
      { region: 2, color: 0x525252, weight: 0.75 },
      { region: 3, color: 0x64748b, weight: 0.6 },
      { region: 4, color: 0xb91c1c, weight: 0.6 },
      { region: 5, color: 0x7dd3fc, weight: 0.6 },
    ])
  })

  it('paints a direction’s own faces a little lighter with a folder open', () => {
    expect(facePaints(faces.slice(0, 1), colorOf, true)).toEqual([
      { region: 1, color: 0x123456, weight: 0.8 },
    ])
  })
})

describe('faceHatches', () => {
  it('hatches each shared face in its direction’s colour', () => {
    expect(faceHatches([{ region: 5, ...up }], colorOf)).toEqual([{ region: 5, color: 0x123456 }])
  })

  it('hatches a face once per colour, and not in the colour it is painted', () => {
    const front = { direction: { x: 0, y: 1, z: 0 }, directionIndex: 2 }
    const byIndex = ({ directionIndex }: { directionIndex: number }) => directionIndex
    const shared = [
      { region: 5, ...up },
      { region: 5, ...front },
      { region: 5, ...side },
      { region: 5, ...front },
    ]
    expect(faceHatches(shared, byIndex, [{ region: 5, kind: 'direction', ...up }])).toEqual([
      { region: 5, color: 2 },
      { region: 5, color: 1 },
    ])
  })
})

describe('unreachablePaints', () => {
  it('paints each face the open folder’s direction can’t reach in the other folders’ gray (D-70)', () => {
    expect(unreachablePaints([5, 9])).toEqual([
      { region: 5, color: 0x525252, weight: 0.75 },
      { region: 9, color: 0x525252, weight: 0.75 },
    ])
  })
})

describe('the not-machined colour', () => {
  it('marks not machined in the theme as the part is painted: one red, the package’s', () => {
    const styles = readFileSync(join(import.meta.dirname, '..', 'styles.css'), 'utf8')
    expect(styles).toContain(`--color-not-machined: ${NOT_MACHINED_COLOR};`)
  })
})
