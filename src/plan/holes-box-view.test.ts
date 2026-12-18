import type { HoleGroup, HoleShape, PlanDirection } from '@toolpath/plan'
import { describe, expect, it } from 'vitest'
import type { HolesBoxRow } from './hole-groups'
import {
  holeFolderOf,
  folderChoicesOf,
  holesRowViewsOf,
  readingsByFaces,
  threadLockOf,
  THREADS_IN_PLAN_PART,
  type FolderContext,
  type HolesRowsContext,
} from './holes-box-view'
import type { SessionFrame, SessionReading } from './region-session'

const up: PlanDirection = { x: 0, y: 0, z: 1 }
const down: PlanDirection = { x: 0, y: 0, z: -1 }
const side: PlanDirection = { x: 1, y: 0, z: 0 }

const reading = (key: string, regions: Array<number>, direction: PlanDirection) =>
  ({ key, regions, direction, type: 'hole', label: 'Hole' }) satisfies SessionReading

const folder = (id: string, direction: PlanDirection, tools = true): SessionFrame => ({
  id,
  name: id,
  direction,
  tools,
  held: [],
})

const context = (over: Partial<FolderContext> = {}): FolderContext => ({
  inResults: false,
  resultSetupOf: () => null,
  resultSetups: [],
  homes: new Map(),
  folders: [
    {
      id: 'top',
      setupId: 'top',
      isFrame: false,
      orientations: [{ direction: up, directionIndex: 0 }],
    },
    {
      id: 'bottom',
      setupId: 'bottom',
      isFrame: false,
      orientations: [{ direction: down, directionIndex: 1 }],
    },
  ],
  pathOf: (id) => `Folder ${id}`,
  colorOf: (row) => (row.orientations[0]?.directionIndex === 0 ? 0xff0000 : 0x0000ff),
  readings: readingsByFaces([
    reading('a-up', [2, 1], up),
    reading('a-down', [1, 2], down),
    reading('b-up', [5], up),
  ]),
  sessionFolders: [folder('top', up), folder('bottom', down), folder('side', side)],
  ...over,
})

describe('threadLockOf', () => {
  it('names the first reason threads can’t be set: a lock, Review Plan, no analysis', () => {
    expect(threadLockOf('Locked', true, null)).toBe('Locked')
    expect(threadLockOf(null, true, null)).toBe(THREADS_IN_PLAN_PART)
    expect(threadLockOf(null, false, null)).toBe('Analyze the part again to set threads.')
    expect(threadLockOf(null, false, 'p1')).toBeNull()
  })
})

describe('folderChoicesOf', () => {
  it('offers the folders facing each way a hole is read, by its faces in any order, and Toolpath', () => {
    expect(folderChoicesOf([1, 2], context())?.map((each) => [each.id, each.name])).toEqual([
      ['top', 'Folder top'],
      ['bottom', 'Folder bottom'],
      [null, 'Toolpath decides'],
    ])
  })

  it('offers nothing for a hole read one way, or in Review Plan', () => {
    expect(folderChoicesOf([5], context())).toBeNull()
    expect(folderChoicesOf([1, 2], context({ inResults: true }))).toBeNull()
  })
})

describe('holeFolderOf', () => {
  it('numbers a hole’s folder in tree order, named by its path', () => {
    const at = holeFolderOf('Hole1', context({ homes: new Map([['hole1', { id: 'bottom' }]]) }))
    expect(at).toMatchObject({ id: 'bottom', name: 'Folder bottom', number: '2' })
  })

  it('is null for a hole left to Toolpath', () => {
    expect(holeFolderOf('Hole1', context())).toBeNull()
  })

  it('dots Toolpath’s setup in Review Plan by its whole row, as the tree draws it', () => {
    // A 3+2 setup, its first way +X: the row's colour, not its first orientation's.
    const setup = {
      id: 's1',
      setupId: 's1',
      isFrame: false,
      orientations: [{ direction: side, directionIndex: 1 }],
    }
    const at = holeFolderOf(
      'Hole1',
      context({
        inResults: true,
        resultSetupOf: () => ({ id: 's1', name: 'Folder 1' }),
        resultSetups: [setup],
        colorOf: (row) => (row.id === 's1' && !row.isFrame ? 0x00ff00 : 0x0000ff),
      }),
    )
    expect(at).toMatchObject({ id: 's1', number: '1', color: '#00ff00' })
  })
})

describe('holesRowViewsOf', () => {
  const hole: HoleShape = { kind: 'through', diameter: 6, depth: 10, direction: up, thread: null }
  const group: HoleGroup = {
    key: 'g',
    holes: [
      { tag: 'Hole1', regions: [1, 2], hole, place: 'open' },
      { tag: 'Hole2', regions: [5], hole, place: 'open' },
    ],
  }
  const rows: Array<HolesBoxRow> = [{ key: 'hole1', group, regions: [1, 2, 5] }]
  const rowsContext = (over: Partial<HolesRowsContext> = {}): HolesRowsContext => ({
    units: 'mm',
    locked: false,
    nameOf: (each) => `${each.holes.length}× Through hole`,
    drawnHoleOf: () => hole,
    splitTipOf: () => null,
    thread: { statedOn: () => undefined, stale: false, locked: null },
    folder: context(),
    ...over,
  })

  it('makes a row of a group, named, measured and placed by its first hole', () => {
    const [view] = holesRowViewsOf(rows, rowsContext())
    expect(view).toMatchObject({
      key: 'hole1',
      name: '2× Through hole',
      count: 2,
      diameter: '6',
      depth: '10',
      folder: null,
      split: null,
    })
    expect(view?.folders?.map((each) => each.id)).toEqual(['top', 'bottom', null])
  })

  it('leaves out a group whose first hole is not drawn yet, and moves nothing while locked', () => {
    expect(holesRowViewsOf(rows, rowsContext({ drawnHoleOf: () => null }))).toEqual([])
    expect(holesRowViewsOf(rows, rowsContext({ locked: true }))[0]?.folders).toBeNull()
  })
})
