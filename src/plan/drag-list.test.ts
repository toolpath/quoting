import { describe, expect, it } from 'vitest'

import { depthDraggedTo, flattenFolders, gapAt } from './drag-list'

/*
  Two rows, the first holding a row that holds another:

    A
      A1
        A1a
    B
*/
const tree = [
  {
    id: 'A',
    parentId: null,
    depth: 0,
    frames: [
      {
        id: 'A1',
        parentId: 'A',
        depth: 1,
        frames: [{ id: 'A1a', parentId: 'A1', depth: 2, frames: [] }],
      },
    ],
  },
  { id: 'B', parentId: null, depth: 0, frames: [] },
]
const open = () => true

describe('flattenFolders', () => {
  it('lists the folders shown in tree order, with how deep each one carries', () => {
    expect(flattenFolders(tree, open)).toEqual([
      { id: 'A', parentId: null, depth: 0, height: 2 },
      { id: 'A1', parentId: 'A', depth: 1, height: 1 },
      { id: 'A1a', parentId: 'A1', depth: 2, height: 0 },
      { id: 'B', parentId: null, depth: 0, height: 0 },
    ])
  })

  it('leaves out what a closed folder holds, and what the carried one does', () => {
    expect(flattenFolders(tree, (id) => id !== 'A1').map((item) => item.id)).toEqual([
      'A',
      'A1',
      'B',
    ])
    expect(flattenFolders(tree, open, 'A').map((item) => item.id)).toEqual(['A', 'B'])
  })
})

describe('gapAt', () => {
  it('counts the rows above the pointer, leaving the carried one out', () => {
    const centres = [
      { id: 'A', centreY: 15 },
      { id: 'B', centreY: 45 },
      { id: 'C', centreY: 75 },
    ]
    expect(gapAt(centres, 'B', 50)).toBe(1)
    expect(gapAt(centres, 'B', 5)).toBe(0)
    expect(gapAt(centres, 'B', 90)).toBe(2)
  })
})

describe('depthDraggedTo', () => {
  const items = flattenFolders(tree, open)

  it('adds a level for each indent dragged right, nearest whole level', () => {
    expect(depthDraggedTo(items, 'A1', 0, 25)).toBe(1)
    expect(depthDraggedTo(items, 'A1', 40, 25)).toBe(3)
  })

  it('takes a level away for each indent dragged left', () => {
    expect(depthDraggedTo(items, 'A1a', -50, 25)).toBe(0)
  })
})
