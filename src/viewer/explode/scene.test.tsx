import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type {
  ExplodeAssignment,
  ExplodedPartProps,
  ExplodeMotion,
  ExplodePick,
  PartModel,
} from '@toolpath/viewer'
import type { ExplodePreview } from './input'
import { ExplodeScene } from './scene'

/*
  The part's model as `<EnginePart>` supplies it, and the viewer's layout and pieces as markup:
  what is under test is which pieces the app asks for, how it spells their tags and paint, and
  what it does with a pick. The real package comes with three.js and its camera.
*/
const state = vi.hoisted(() => ({
  props: null as ExplodedPartProps | null,
  fits: true,
  laidOut: [] as Array<ReadonlyArray<ExplodeAssignment>>,
}))
const MODEL = {
  features: [
    { tag: 'Pocket1', regionIdxs: [0, 1] },
    { tag: 'Wall2', regionIdxs: [2] },
    { tag: 'Hole3', regionIdxs: [3] },
  ],
} as unknown as PartModel
/** The part's mesh, the same object every render as `<EnginePart>` gives it. */
const GEOMETRY = {}
vi.mock('@toolpath/viewer', () => ({
  usePartContext: () => ({ model: MODEL, geometry: GEOMETRY }),
  explodeLayout: (_model: unknown, _geometry: unknown, pieces: Array<ExplodeAssignment>) => {
    state.laidOut.push(pieces)
    // Travel that depends on the whole set, as the real layout's stacking does: a layout of
    // fewer pieces would place them differently.
    return pieces.map(({ direction, ...piece }) => ({
      ...piece,
      direction,
      offset: direction
        ? {
            x: direction.x * pieces.length,
            y: direction.y * pieces.length,
            z: direction.z * pieces.length,
          }
        : { x: 0, y: 0, z: 0 },
    }))
  },
  explodeFits: () => state.fits,
  ExplodedPart: (props: ExplodedPartProps) => {
    state.props = props
    return null
  },
}))
afterEach(() => {
  cleanup()
  state.props = null
  state.fits = true
  state.laidOut = []
})

const MOTION = { value: 0 } as ExplodeMotion
const previewOf = (rules: ReadonlyArray<string> | undefined, more: Partial<ExplodePreview> = {}) =>
  ({
    motion: MOTION,
    active: true,
    plan: {
      key: 'plan/run',
      regionHighlights: [{ region: 3, color: 0x999999 }],
      orientations: [
        { id: '0/top', direction: { x: 0, y: 0, z: 1 }, featureTags: ['pocket1'], color: 1 },
        { id: '1/side', direction: { x: 1, y: 0, z: 0 }, featureTags: ['WALL2'], color: 2 },
      ],
    },
    ...(rules === undefined ? {} : { ruleFeatureTags: rules }),
    ruleHighlights: [{ tag: 'POCKET1', color: 0xff0000, weight: 0.85 }],
    onProblem: vi.fn(),
    ...more,
  }) satisfies ExplodePreview
const PAINT = {
  highlights: [{ tag: 'wall2', color: 0x00ff00 }],
  regionHighlights: [{ region: 1, color: 0x0000ff }],
}

it('explodes the calculated plan, its tags and paint spelled as the model spells them', () => {
  render(
    <ExplodeScene
      preview={previewOf(undefined)}
      paint={PAINT}
      selection={['POCKET1', 'missing']}
      hoveredFeatures={['wall2']}
      hover
    />,
  )
  const props = state.props!
  expect(props.explode.amount).toBe(MOTION)
  expect(props.visible).toBe(true)
  expect(props.hover).toBe(true)
  expect(
    props.explode.groups.map((group) => [group.id, group.featureTags, group.direction]),
  ).toEqual([
    ['plan:0/top:pocket1', ['Pocket1'], { x: 0, y: 0, z: 1 }],
    ['plan:1/side:wall2', ['Wall2'], { x: 1, y: 0, z: 0 }],
  ])
  expect(props.selectedFeatures).toEqual(['Pocket1'])
  expect(props.hoveredFeatures).toEqual(['Wall2'])
  // Plan: the page's feature paint over the plan's ignored and not-machined faces.
  expect(props.highlights).toEqual([{ tag: 'Wall2', color: 0x00ff00 }])
  expect(props.regionHighlights).toEqual([{ region: 3, color: 0x999999 }])
  expect(props.theme).toBeUndefined()
})

it('explodes only the violations in Rules, in their rule colours over the page’s face paint', () => {
  render(<ExplodeScene preview={previewOf(['pocket1', 'hole3'])} paint={PAINT} hover={false} />)
  const props = state.props!
  expect(props.explode.groups.map((group) => [group.id, group.direction])).toEqual([
    ['plan:0/top:pocket1', { x: 0, y: 0, z: 1 }],
    // Not machined: no approach, so it stays where it is.
    ['unassigned:hole3', null],
  ])
  expect(props.highlights).toEqual([{ tag: 'Pocket1', color: 0xff0000, weight: 0.85 }])
  expect(props.regionHighlights).toBe(PAINT.regionHighlights)
  expect(props.hover).toBe(false)
})

it('keeps each Rules piece where Plan placed it, laying out only the unmachined violations apart', () => {
  // The page hands down the same plan in either mode.
  const planned = previewOf(undefined)
  const view = render(<ExplodeScene preview={planned} paint={{}} hover />)
  const plan = new Map(state.props!.explode.groups.map((group) => [group.id, group]))
  expect(plan.get('plan:0/top:pocket1')!.offset).toEqual({ x: 0, y: 0, z: 2 })
  state.laidOut = []
  view.rerender(
    <ExplodeScene
      preview={{ ...planned, ruleFeatureTags: ['pocket1', 'hole3'] }}
      paint={{}}
      hover
    />,
  )
  const [violated, unassigned] = state.props!.explode.groups
  // The same group as in Plan, with Plan's offset, not one laid out among the violations alone.
  expect(violated).toBe(plan.get('plan:0/top:pocket1'))
  expect(violated!.offset).toEqual(plan.get(violated!.id)!.offset)
  expect(unassigned).toMatchObject({ id: 'unassigned:hole3', offset: { x: 0, y: 0, z: 0 } })
  expect(state.laidOut.map((pieces) => pieces.map((piece) => piece.id))).toEqual([
    ['unassigned:hole3'],
  ])
})

it('inspects a clicked piece, but not a double click or a secondary click', () => {
  const onInspect = vi.fn()
  render(<ExplodeScene preview={previewOf(undefined, { onInspect })} paint={{}} hover />)
  const pick = (more: object) =>
    ({
      explodeGroupId: 'plan:0/top:pocket1',
      best: 'Pocket1',
      ranked: ['Pocket1'],
      explodeDirection: { x: 0, y: 0, z: 1 },
      doubled: false,
      modifiers: { secondary: false },
      ...more,
    }) as unknown as ExplodePick
  state.props!.onPick!(pick({ doubled: true }))
  state.props!.onPick!(pick({ modifiers: { secondary: true } }))
  expect(onInspect).not.toHaveBeenCalled()
  const clicked = pick({})
  state.props!.onPick!(clicked)
  expect(onInspect).toHaveBeenCalledExactlyOnceWith(clicked)
})

it.each([
  {
    case: 'too complex',
    fits: false,
    rules: undefined,
    message: 'Too complex to explode',
  },
  {
    case: 'no assigned surfaces',
    fits: true,
    rules: undefined,
    plan: { key: 'plan/run', orientations: [] },
    message: 'Nothing assigned to explode',
  },
  {
    case: 'no rule violations',
    fits: true,
    rules: [],
    message: 'No rule violations to explode',
  },
])('says why it draws nothing: $case', ({ fits, rules, plan, message }) => {
  state.fits = fits
  const onProblem = vi.fn()
  const preview = previewOf(rules, { onProblem, ...(plan ? { plan } : {}) })
  const view = render(<ExplodeScene preview={preview} paint={{}} hover />)
  expect(onProblem).toHaveBeenLastCalledWith(message)
  expect(state.props).toBeNull()
  // Pieces it can draw clear the problem.
  state.fits = true
  view.rerender(<ExplodeScene preview={previewOf(undefined, { onProblem })} paint={{}} hover />)
  expect(onProblem).toHaveBeenLastCalledWith(null)
  expect(state.props).not.toBeNull()
})
