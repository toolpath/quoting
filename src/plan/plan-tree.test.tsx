import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState, type FC } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { dragTo, layOutRows, waitOutClickBlock } from './drag-test-support'
import {
  featureKey,
  lookUpRows,
  rowTagsIn,
  parseRowKey,
  PartGroupBlock,
  PlanTree,
  type PartGroupView,
  type PartTray,
  type PlanEdits,
  type RowKey,
} from './plan-tree'
import { frameIdOf, type DraftSetup, type PlanPart, type PlanSetupView } from '@toolpath/plan'
import { draftView } from '@toolpath/plan/parts'
import { Menu } from '@toolpath/ui'
import { DIRECTION_COLORS, directionColor } from '@toolpath/viewer'
import { PART_ROW, treeSummaries } from './tree-rows'
import '../../test/helpers/ui-matchers'

const up = { x: 0, y: 0, z: 1 }

const folder = (overrides: Partial<PlanSetupView> = {}): PlanSetupView => ({
  id: 's-top',
  name: 'Top',
  process: '3axis',
  orientations: [
    {
      id: 's-top-0',
      direction: up,
      directionIndex: 0,
      features: [
        { tag: 'a', label: 'Pocket A' },
        { tag: 'b', label: 'Hole B' },
      ],
    },
  ],
  depth: 0,
  setupId: 's-top',
  parentId: null,
  isFrame: false,
  frames: [],
  ...overrides,
})

const edits: PlanEdits = {
  onRemove: vi.fn(),
  onRemoveAll: vi.fn(),
  onMove: vi.fn(),
  onDrop: vi.fn(),
  dropCheck: () => null,
  onRename: vi.fn(),
  onRecolor: vi.fn(),
  onTakeOut: vi.fn(),
}

const renderTree = (
  setups: Array<PlanSetupView>,
  withEdits = true,
  groups?: ReadonlyArray<PartGroupView>,
  tray?: PartTray,
  picked: ReadonlySet<RowKey> = new Set(),
) =>
  render(
    <PlanTree
      partName="Bracket"
      setups={setups}
      openId="s-top"
      selection={null}
      colorOf={() => 0x3366ff}
      onOpenPart={vi.fn()}
      onOpen={vi.fn()}
      onSelect={vi.fn()}
      picked={picked}
      onPick={vi.fn()}
      edits={withEdits ? edits : undefined}
      groups={groups}
      tray={tray}
    />,
  )

const rowOf = (label: string) => screen.getByRole('button', { name: label }).closest('li')!

/* Each folder's row is given a band of the window to be dropped on: Top, then Side. */
const BANDS: Record<string, number> = { 's-top': 0, 's-side': 100 }

const twoFolders = () => [folder(), folder({ id: 's-side', name: 'Side', setupId: 's-side' })]

describe('parseRowKey', () => {
  it('reads a folder’s own feature’s key, colons and all, as the row’s tag', () => {
    expect(parseRowKey(featureKey('top', 'custom:top:2'))).toEqual({
      kind: 'feature',
      setupId: 'top',
      tag: 'custom:top:2',
    })
  })
})

describe('PlanTree', () => {
  it('gives the part’s row no menu with no setups and no actions of its own', () => {
    renderTree([])
    expect(screen.queryByRole('button', { name: 'Actions for Bracket' })).toBeNull()
  })

  it('offers the part’s own actions with no setups, with no divider', async () => {
    render(
      <PlanTree
        partName="Bracket"
        setups={[]}
        openId={PART_ROW}
        selection={null}
        colorOf={() => 0x3366ff}
        onOpenPart={vi.fn()}
        onOpen={vi.fn()}
        onSelect={vi.fn()}
        picked={new Set()}
        onPick={vi.fn()}
        edits={edits}
        partActions={<Menu.Item onClick={vi.fn()}>Unmark</Menu.Item>}
      />,
    )
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Actions for Bracket' }))
    expect(await screen.findByRole('menuitem', { name: 'Unmark' })).toBeInTheDocument()
    expect(screen.queryByRole('separator')).toBeNull()
    expect(screen.queryByRole('menuitem', { name: 'Delete all setups' })).toBeNull()
  })

  it('offers Take … out on every row: each is a pin', async () => {
    renderTree([folder()])
    const takeOut = within(rowOf('Hole B')).getByRole('button', { name: 'Take Hole B out' })
    expect(
      within(rowOf('Pocket A')).getByRole('button', { name: 'Take Pocket A out' }),
    ).toBeTruthy()
    await userEvent.setup().click(takeOut)
    expect(edits.onTakeOut).toHaveBeenCalledWith('s-top', ['b'])
  })

  describe('Shift click', () => {
    const features = ['a', 'b', 'c'].map((tag) => ({ tag, label: `Feature ${tag.toUpperCase()}` }))
    const renderPicking = (setups: Array<PlanSetupView>) => {
      const onOpen = vi.fn()
      const onPick = vi.fn()
      render(
        <PlanTree
          partName="Bracket"
          setups={setups}
          openId="s-top"
          selection={null}
          colorOf={() => 0x3366ff}
          onOpenPart={vi.fn()}
          onOpen={onOpen}
          onSelect={vi.fn()}
          picked={new Set()}
          onPick={onPick}
          edits={edits}
        />,
      )
      return { onOpen, onPick }
    }
    const shiftClick = async (user: ReturnType<typeof userEvent.setup>, label: string) => {
      await user.keyboard('{Shift>}')
      await user.click(screen.getByRole('button', { name: label }))
      await user.keyboard('{/Shift}')
    }

    it('with no anchor picks the row alone and leaves a folded folder folded', async () => {
      const { onOpen, onPick } = renderPicking(twoFolders())
      await shiftClick(userEvent.setup(), 'Side')
      expect(onPick).toHaveBeenCalledWith(new Set(['s:s-side']))
      expect(onOpen).not.toHaveBeenCalled()
    })

    it('picks from the clicked row to each Shift-clicked row, not on from the last', async () => {
      const { onPick } = renderPicking([
        folder({ orientations: [{ ...folder().orientations[0]!, features }] }),
      ])
      const user = userEvent.setup()
      await user.click(screen.getByRole('button', { name: 'Feature A' }))
      await shiftClick(user, 'Feature C')
      expect(onPick).toHaveBeenLastCalledWith(new Set(['f:s-top:a', 'f:s-top:b', 'f:s-top:c']))
      await shiftClick(user, 'Feature B')
      expect(onPick).toHaveBeenLastCalledWith(new Set(['f:s-top:a', 'f:s-top:b']))
    })
  })

  describe('feature groups', () => {
    // Identical holes read alike, as the part's features name them (`holeName`).
    const hole = (tag: string, diameter: number, shaped = true) => ({
      tag,
      label: `Blind hole Ø${diameter} mm ↧5 mm`,
      type: 'blind_hole',
      bore: {
        diameter,
        label: `Blind hole Ø${diameter} mm ↧5 mm`,
        ...(shaped
          ? {
              hole: {
                kind: 'blind' as const,
                diameter,
                depth: 5,
                thread: null,
                direction: { x: 0, y: 0, z: 1 },
              },
            }
          : {}),
      },
    })
    const grouped = () =>
      folder({
        orientations: [
          {
            ...folder().orientations[0]!,
            features: [
              hole('h1', 6),
              { tag: 'p', label: 'Pocket A', type: 'pocket' },
              hole('h2', 3),
              hole('h3', 6),
            ],
          },
        ],
      })
    const sixes = '2× Blind hole Ø6 mm ↧5 mm'
    const three = 'Blind hole Ø3 mm ↧5 mm'

    it('lists each type under a header, identical holes as one row named for the group', () => {
      renderTree([grouped()])
      expect(screen.getByRole('button', { name: 'Blind holes, 3' })).toBeTruthy()
      expect(screen.getByRole('button', { name: 'Pockets, 1' })).toBeTruthy()
      expect(
        screen
          .getAllByRole('button', { name: /^(\d× )?Blind hole Ø/ })
          .map((row) => row.textContent),
      ).toEqual([three, sixes])
      // No header of its own over a group: its row is the group.
      expect(screen.queryByRole('button', { name: /^Blind holes ⌀/ })).toBeNull()
    })

    it('numbers each row in the type it is listed under, smallest holes first', () => {
      renderTree([grouped()])
      const numberOf = (label: string) => rowOf(label).textContent.replace(label, '')
      expect(numberOf(three)).toBe('1')
      expect(numberOf(sixes)).toBe('2')
      expect(numberOf('Pocket A')).toBe('1')
    })

    it('shows a group’s whole name once the pointer rests on it', async () => {
      renderTree([grouped()])
      await userEvent.setup().hover(screen.getByRole('button', { name: sixes }))
      // The row's own name, and the tooltip's, after its delay.
      await waitFor(() => expect(screen.getAllByText(sixes)).toHaveLength(2), { timeout: 2000 })
    })

    it('takes every hole of a group out with its row’s ✕', async () => {
      vi.mocked(edits.onTakeOut).mockClear()
      renderTree([grouped()])
      await userEvent.setup().click(screen.getByRole('button', { name: `Take ${sixes} out` }))
      expect(edits.onTakeOut).toHaveBeenCalledWith('s-top', ['h1', 'h3'])
    })

    it('presses a group’s row while any hole of it is selected', () => {
      render(
        <PlanTree
          partName="Bracket"
          setups={[grouped()]}
          openId="s-top"
          selection={{ setupId: 's-top', tag: 'h3' }}
          colorOf={() => 0x3366ff}
          onOpenPart={vi.fn()}
          onOpen={vi.fn()}
          onSelect={vi.fn()}
          picked={new Set()}
          onPick={vi.fn()}
          edits={edits}
        />,
      )
      expect(screen.getByRole('button', { name: sixes })).toHaveAttribute('aria-pressed', 'true')
      expect(screen.getByRole('button', { name: three })).toHaveAttribute('aria-pressed', 'false')
    })

    it('picks a group’s row along when a hole of it is selected and another row Cmd-clicked', () => {
      const onPick = vi.fn()
      render(
        <PlanTree
          partName="Bracket"
          setups={[grouped()]}
          openId="s-top"
          selection={{ setupId: 's-top', tag: 'H3' }}
          colorOf={() => 0x3366ff}
          onOpenPart={vi.fn()}
          onOpen={vi.fn()}
          onSelect={vi.fn()}
          picked={new Set()}
          onPick={onPick}
          edits={edits}
        />,
      )
      fireEvent.click(screen.getByRole('button', { name: 'Pocket A' }), { metaKey: true })
      expect(onPick).toHaveBeenLastCalledWith(
        new Set([featureKey('s-top', 'h1'), featureKey('s-top', 'p')]),
      )
    })

    it('offers Edit regions on a lone hole’s row, not on a group’s', () => {
      render(
        <PlanTree
          partName="Bracket"
          setups={[grouped()]}
          openId="s-top"
          selection={null}
          colorOf={() => 0x3366ff}
          onOpenPart={vi.fn()}
          onOpen={vi.fn()}
          onSelect={vi.fn()}
          picked={new Set()}
          onPick={vi.fn()}
          edits={{ ...edits, onEditFeature: vi.fn() }}
        />,
      )
      expect(within(rowOf(three)).getByRole('button', { name: `Edit ${three}` })).toBeTruthy()
      expect(within(rowOf(sixes)).queryByRole('button', { name: /^Edit / })).toBeNull()
    })

    it('folds a type away and back', async () => {
      renderTree([grouped()])
      const user = userEvent.setup()
      const holes = () => screen.queryAllByRole('button', { name: /^(\d× )?Blind hole Ø/ })
      expect(holes()).toHaveLength(2)
      await user.click(screen.getByRole('button', { name: 'Collapse Blind holes' }))
      expect(holes()).toHaveLength(0)
      await user.click(screen.getByRole('button', { name: 'Expand Blind holes' }))
      expect(holes()).toHaveLength(2)
    })

    it('takes every feature of a type out at once', async () => {
      vi.mocked(edits.onTakeOut).mockClear()
      renderTree([grouped()])
      await userEvent
        .setup()
        .click(screen.getByRole('button', { name: 'Take every Blind holes out' }))
      expect(edits.onTakeOut).toHaveBeenCalledWith('s-top', ['h2', 'h1', 'h3'])
    })

    it('offers no ✕ on a plan that can’t be edited', () => {
      renderTree([grouped()], false)
      expect(screen.queryByRole('button', { name: /^Take / })).toBeNull()
    })

    it('carries every hole of a group when its row is dragged', async () => {
      vi.mocked(edits.onDrop).mockClear()
      layOutRows(BANDS, 's-side')
      renderTree([grouped(), folder({ id: 's-side', name: 'Side', setupId: 's-side' })])
      await dragTo(screen.getByRole('button', { name: sixes }), 5, { y: 115 })
      expect(edits.onDrop).toHaveBeenCalledWith(
        [
          { kind: 'row', setupId: 's-top', tag: 'h1', name: sixes },
          { kind: 'row', setupId: 's-top', tag: 'h3', name: sixes },
        ],
        { id: 's-side', zone: 'inside' },
      )
      vi.restoreAllMocks()
    })

    it('carries every hole of a group picked with other rows', async () => {
      vi.mocked(edits.onDrop).mockClear()
      layOutRows(BANDS, 's-side')
      renderTree(
        [grouped(), folder({ id: 's-side', name: 'Side', setupId: 's-side' })],
        true,
        undefined,
        undefined,
        new Set([featureKey('s-top', 'h1'), featureKey('s-top', 'p')]),
      )
      await dragTo(screen.getByRole('button', { name: sixes }), 5, { y: 115 })
      expect(edits.onDrop).toHaveBeenCalledWith(
        [
          { kind: 'row', setupId: 's-top', tag: 'h1', name: sixes },
          { kind: 'row', setupId: 's-top', tag: 'h3', name: sixes },
          { kind: 'row', setupId: 's-top', tag: 'p', name: 'Pocket A' },
        ],
        { id: 's-side', zone: 'inside' },
      )
      vi.restoreAllMocks()
    })

    it('lists holes of one bore apart where their shapes are not read', () => {
      const unread = folder({
        orientations: [
          {
            ...folder().orientations[0]!,
            features: [hole('h1', 6, false), hole('h3', 6, false)],
          },
        ],
      })
      renderTree([unread])
      expect(screen.getAllByRole('button', { name: 'Blind hole Ø6 mm ↧5 mm' })).toHaveLength(2)
    })
  })

  describe('rowTagsIn and lookUpRows', () => {
    const shaped = (tag: string) => ({
      tag,
      label: 'Blind hole Ø6 mm',
      type: 'blind_hole',
      bore: {
        diameter: 6,
        label: 'Blind hole Ø6 mm',
        hole: {
          kind: 'blind' as const,
          diameter: 6,
          depth: 5,
          thread: null,
          direction: { x: 0, y: 0, z: 1 },
        },
      },
    })
    const setups = [
      folder({
        orientations: [
          {
            ...folder().orientations[0]!,
            features: [shaped('h1'), { tag: 'p', label: 'Pocket A', type: 'pocket' }, shaped('H3')],
          },
        ],
      }),
    ]

    it('is every hole of the group a tag is in, the tag in any case', () => {
      expect(rowTagsIn(lookUpRows(setups), 's-top', 'H1')).toEqual(['h1', 'H3'])
      expect(rowTagsIn(lookUpRows(setups), 's-top', 'h3')).toEqual(['h1', 'H3'])
    })

    it('is a row’s own tag where it stands for no group, or its folder is gone', () => {
      expect(rowTagsIn(lookUpRows(setups), 's-top', 'p')).toEqual(['p'])
      expect(rowTagsIn(lookUpRows(setups), 'gone', 'h1')).toEqual(['h1'])
    })
  })

  it('says which folder the pointer is on, and none as it leaves the row or the tree', () => {
    const onHoverFolder = vi.fn()
    render(
      <PlanTree
        partName="Bracket"
        setups={[folder()]}
        openId="s-top"
        selection={null}
        colorOf={() => 0x3366ff}
        onOpenPart={vi.fn()}
        onOpen={vi.fn()}
        onSelect={vi.fn()}
        picked={new Set()}
        onPick={vi.fn()}
        onHoverFolder={onHoverFolder}
      />,
    )
    const row = document.querySelector<HTMLElement>('[data-folder-row="s-top"]')!
    fireEvent.pointerEnter(row)
    expect(onHoverFolder).toHaveBeenLastCalledWith('s-top')
    fireEvent.pointerLeave(row)
    expect(onHoverFolder).toHaveBeenLastCalledWith(null)
    fireEvent.pointerEnter(row)
    fireEvent.pointerLeave(document.querySelector('[data-plan-tree]')!)
    expect(onHoverFolder).toHaveBeenLastCalledWith(null)
  })

  it('keeps the keys on a row its click presses, and never takes them from its other controls', () => {
    renderTree(twoFolders())
    const top = screen.getByRole('button', { name: 'Top' })
    // A browser that focuses no button it clicks (Safari) still leaves the row with the keys.
    fireEvent.click(top)
    expect(document.activeElement).toBe(top)
    for (const name of ['Colour of Side', 'Actions for Side', 'Expand Side']) {
      const control = screen.getByRole('button', { name })
      control.focus()
      fireEvent.click(control)
      expect(document.activeElement).not.toBe(screen.getByRole('button', { name: 'Side' }))
    }
    fireEvent.doubleClick(screen.getByRole('button', { name: 'Side' }))
    const rename = screen.getByRole('textbox')
    fireEvent.click(rename)
    expect(document.activeElement).toBe(rename)
  })

  describe('folder colour', () => {
    it('offers the direction colours from the folder’s icon, and chooses one', async () => {
      vi.mocked(edits.onRecolor).mockClear()
      renderTree([folder()])
      const user = userEvent.setup()
      await user.click(screen.getByRole('button', { name: 'Colour of Top' }))
      expect(screen.getAllByRole('button', { name: /^Colour #/ })).toHaveLength(
        DIRECTION_COLORS.length,
      )
      await user.click(screen.getByRole('button', { name: 'Colour #4338ca' }))
      expect(edits.onRecolor).toHaveBeenLastCalledWith('s-top', 0x4338ca)
      // Chosen, the colours close.
      expect(screen.queryByRole('button', { name: 'Colour #4338ca' })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Default colour' })).toBeNull()
    })

    it('presses the colour the folder is drawn in', async () => {
      render(
        <PlanTree
          partName="Bracket"
          setups={[folder()]}
          openId="s-top"
          selection={null}
          colorOf={() => 0x4338ca}
          onOpenPart={vi.fn()}
          onOpen={vi.fn()}
          onSelect={vi.fn()}
          picked={new Set()}
          onPick={vi.fn()}
          edits={edits}
        />,
      )
      await userEvent.setup().click(screen.getByRole('button', { name: 'Colour of Top' }))
      expect(
        screen.getByRole('button', { name: 'Colour #4338ca' }).getAttribute('aria-pressed'),
      ).toBe('true')
      expect(
        screen.getByRole('button', { name: 'Colour #3b82f6' }).getAttribute('aria-pressed'),
      ).toBe('false')
    })

    it('marks the colours other directions are drawn in, which can still be chosen', async () => {
      const side = folder({
        id: 's-side',
        name: 'Side',
        orientations: [
          { id: 's-side-0', direction: { x: 1, y: 0, z: 0 }, directionIndex: 1, features: [] },
        ],
      })
      render(
        <PlanTree
          partName="Bracket"
          setups={[folder(), side]}
          openId="s-top"
          selection={null}
          colorOf={(view) => directionColor(view.orientations[0]!.directionIndex)}
          onOpenPart={vi.fn()}
          onOpen={vi.fn()}
          onSelect={vi.fn()}
          picked={new Set()}
          onPick={vi.fn()}
          edits={edits}
        />,
      )
      vi.mocked(edits.onRecolor).mockClear()
      const user = userEvent.setup()
      await user.click(screen.getByRole('button', { name: 'Colour of Top' }))
      expect(
        screen.getByRole('button', { name: 'Colour #3b82f6' }).getAttribute('aria-pressed'),
      ).toBe('true')
      expect(screen.getByRole('button', { name: 'Colour #db2777' })).toBeTruthy()
      await user.click(
        screen.getByRole('button', { name: 'Colour #a3e635, used by another setup or frame' }),
      )
      expect(edits.onRecolor).toHaveBeenLastCalledWith('s-top', 0xa3e635)
    })

    it('offers a frame’s colour on its row, as a setup’s, by the same picker', async () => {
      const frame = folder({
        id: 'f-side',
        name: 'Frame 1',
        process: '3+2',
        orientations: [
          {
            id: 'f-side-0',
            direction: { x: 1, y: 0, z: 0 },
            directionIndex: 1,
            features: [{ tag: 'a', label: 'Pocket A' }],
          },
        ],
        depth: 1,
        parentId: 's-top',
        isFrame: true,
      })
      const tilting = folder({ process: '3+2', orientations: [], frames: [frame] })
      // As the page reads it: a colour of its own for the setup and for the frame.
      const colorOf = (view: PlanSetupView) => (view.isFrame ? 0x4338ca : 0x3b82f6)
      vi.mocked(edits.onRecolor).mockClear()
      render(
        <PlanTree
          partName="Bracket"
          setups={[tilting]}
          openId="s-top"
          selection={null}
          colorOf={colorOf}
          onOpenPart={vi.fn()}
          onOpen={vi.fn()}
          onSelect={vi.fn()}
          picked={new Set()}
          onPick={vi.fn()}
          edits={edits}
        />,
      )
      const glyph = document
        .querySelector('[data-folder-row="f-side"]')!
        .querySelector<SVGElement>('svg[style]')!
      expect(glyph.style.color).toBe('rgb(67, 56, 202)')
      const user = userEvent.setup()
      await user.click(screen.getByRole('button', { name: 'Colour of Frame 1' }))
      // Its own pressed; the setup's marked as another row's.
      expect(
        screen.getByRole('button', { name: 'Colour #4338ca' }).getAttribute('aria-pressed'),
      ).toBe('true')
      await user.click(
        screen.getByRole('button', { name: 'Colour #3b82f6, used by another setup or frame' }),
      )
      expect(edits.onRecolor).toHaveBeenLastCalledWith('f-side', 0x3b82f6)
      await user.click(screen.getByRole('button', { name: 'Colour of Top' }))
      await user.click(screen.getByRole('button', { name: 'Colour #a3e635' }))
      expect(edits.onRecolor).toHaveBeenLastCalledWith('s-top', 0xa3e635)
    })

    it('offers no colours on a plan that can’t be edited', () => {
      renderTree([folder()], false)
      expect(screen.queryByRole('button', { name: 'Colour of Top' })).toBeNull()
    })
  })

  it('offers no Take … out on a plan that can’t be edited', () => {
    renderTree([folder()], false)
    expect(screen.queryByRole('button', { name: /^Take / })).toBeNull()
  })

  it('unfolds the folders a selected feature is in, to show its row', () => {
    const inner = folder({
      id: 's-inner',
      name: 'Inner',
      parentId: 's-top',
      depth: 1,
      isFrame: false,
      orientations: [
        {
          id: 's-inner-0',
          direction: up,
          directionIndex: 0,
          features: [{ tag: 'n', label: 'Nested pocket' }],
        },
      ],
    })
    render(
      <PlanTree
        partName="Bracket"
        setups={[folder({ frames: [inner] })]}
        openId={PART_ROW}
        selection={{ setupId: 's-inner', tag: 'n' }}
        colorOf={() => 0x3366ff}
        onOpenPart={vi.fn()}
        onOpen={vi.fn()}
        onSelect={vi.fn()}
        picked={new Set()}
        onPick={vi.fn()}
      />,
    )
    expect(screen.getByRole('button', { name: 'Nested pocket' })).toBeTruthy()
  })

  it('says an empty read-only setup has nothing in it yet', () => {
    renderTree(
      [folder({ depth: 1, orientations: [{ ...folder().orientations[0]!, features: [] }] })],
      false,
    )
    expect(screen.getByText('Nothing here yet')).toBeTruthy()
  })

  it('says an empty setup has nothing yet, but not one holding frames', () => {
    const own = { ...folder().orientations[0]!, features: [] }
    const empty = renderTree([folder({ orientations: [own] })])
    expect(screen.getByText('Nothing here yet')).toBeTruthy()
    empty.unmount()
    const inner = folder({ id: 's-inner', name: 'Inner', parentId: 's-top', depth: 1 })
    const parent = folder({ orientations: [own], frames: [inner] })
    const holding = renderTree([parent])
    expect(screen.queryByText(/^Nothing here yet/)).toBeNull()
    holding.unmount()
    renderTree([parent], false)
    expect(screen.queryByText(/^Nothing here yet/)).toBeNull()
  })

  describe('the part’s own groups', () => {
    const notMachined = (overrides: Partial<PartGroupView> = {}): PartGroupView => ({
      kind: 'notMachined',
      rows: [
        { key: '2', label: 'Pocket', type: 'pocket' },
        { key: '5', label: 'Face 5', type: undefined },
      ],
      active: false,
      ...overrides,
    })
    const ignored = (overrides: Partial<PartGroupView> = {}): PartGroupView => ({
      kind: 'ignored',
      rows: [],
      active: false,
      ...overrides,
    })

    it('lists each first under the part, counted, before the folders and set apart from them', () => {
      renderTree([folder()], true, [notMachined(), ignored()])
      const order = [...document.querySelectorAll('[data-part-group], [data-setup-row]')].map(
        (each) => each.getAttribute('data-part-group') ?? each.getAttribute('data-setup-row'),
      )
      expect(order).toEqual(['notMachined', 'ignored', 's-top'])
      expect(screen.getByRole('button', { name: 'Ignore, 0' })).toBeTruthy()
      expect(screen.getByRole('button', { name: 'Not machined by Toolpath, 2' })).toBeTruthy()
    })

    it('marks what is left unmachined with a red icon, the count plain; nothing left is grey', () => {
      const { unmount } = renderTree([folder()], true, [notMachined(), ignored({ rows: [] })])
      const count = (name: string) => screen.getByRole('button', { name }).lastElementChild!
      const icon = (name: string) =>
        screen
          .getByRole('button', { name })
          .closest('[data-part-group]')!
          .firstElementChild!.querySelector('span[aria-hidden] > *')!
      // The not-machined red, as jsdom reads a style's colour back.
      const RED = 'rgb(185, 28, 28)'
      const octagon = (name: string) => icon(name).querySelector('svg')?.style.color
      expect(octagon('Not machined by Toolpath, 2')).toBe(RED)
      expect(count('Not machined by Toolpath, 2')).not.toHaveClass('text-not-machined')
      expect(octagon('Ignore, 0')).not.toBe(RED)
      unmount()
      renderTree([folder()], true, [notMachined({ rows: [] })])
      expect(octagon('Not machined by Toolpath, 0')).not.toBe(RED)
      expect(icon('Not machined by Toolpath, 0')).toHaveClass('text-gray-300')
    })

    it('turns its tool on from its row, and is pressed while it is on', () => {
      const onToggleList = vi.fn()
      renderTree([folder()], true, [notMachined({ active: true })], { onToggleList })
      const button = screen.getByRole('button', { name: 'Not machined by Toolpath, 2' })
      expect(button).toHaveAttribute('aria-pressed', 'true')
      fireEvent.click(button)
      expect(onToggleList).toHaveBeenCalled()
    })

    it('opens the Not machined list only with something left in it, but closes it at 0', () => {
      const onToggleList = vi.fn()
      const { unmount } = renderTree([folder()], true, [notMachined({ rows: [] })], {
        onToggleList,
      })
      expect(screen.getByRole('button', { name: 'Not machined by Toolpath, 0' })).toBeDisabled()
      unmount()
      renderTree([folder()], true, [notMachined({ rows: [], active: true })], { onToggleList })
      fireEvent.click(screen.getByRole('button', { name: 'Not machined by Toolpath, 0' }))
      expect(onToggleList).toHaveBeenCalled()
    })

    it('is pressed while Ignore is open, and closes it from there', () => {
      const onToggleIgnoring = vi.fn()
      renderTree([folder()], true, [ignored({ active: true })], { onToggleIgnoring })
      const button = screen.getByRole('button', { name: 'Ignore, 0' })
      expect(button).toHaveAttribute('aria-pressed', 'true')
      fireEvent.click(button)
      expect(onToggleIgnoring).toHaveBeenCalled()
    })

    it('says what Ignore is for in Plan Part, and Review Plan’s own tip where it only shows (D-65)', async () => {
      const user = userEvent.setup()
      const { unmount } = renderTree([folder()], true, [ignored()], { onToggleIgnoring: vi.fn() })
      await user.hover(screen.getByRole('button', { name: 'Ignore, 0' }))
      expect(
        await screen.findByText(
          'Choose what is already at its final surface, so no setup cuts it.',
          {},
          { timeout: 2000 },
        ),
      ).toBeInTheDocument()
      unmount()
      renderTree([folder()], true, [ignored({ tip: 'Ignored regions, read-only here' })], {
        onToggleIgnoring: vi.fn(),
      })
      await user.hover(screen.getByRole('button', { name: 'Ignore, 0' }))
      expect(
        await screen.findByText('Ignored regions, read-only here', {}, { timeout: 2000 }),
      ).toBeInTheDocument()
      expect(screen.queryByText(/final surface/)).toBeNull()
    })

    it('offers Clear ignored faces from Ignore’s menu only where they can be cleared', async () => {
      const onClearIgnored = vi.fn()
      const { unmount } = renderTree([folder()], true, [ignored()])
      expect(screen.queryByRole('button', { name: 'Actions for Ignore' })).toBeNull()
      unmount()
      renderTree([folder()], true, [ignored()], { onClearIgnored })
      fireEvent.click(screen.getByRole('button', { name: 'Actions for Ignore' }))
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Clear ignored faces' }))
      expect(onClearIgnored).toHaveBeenCalled()
    })

    it('cannot be pressed without a tool to turn on, but still opens to its features', () => {
      renderTree([folder()], true, [notMachined()])
      expect(screen.getByRole('button', { name: 'Not machined by Toolpath, 2' })).toBeDisabled()
      expect(screen.queryByText('Pocket')).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Expand Not machined by Toolpath' }))
      expect(screen.getByText('Pocket')).toBeTruthy()
      expect(screen.getByText('Face 5')).toBeTruthy()
    })

    it('opens its tool at a feature pressed in it', () => {
      const onShowNotMachined = vi.fn()
      renderTree([folder()], true, [notMachined()], { onShowNotMachined })
      fireEvent.click(screen.getByRole('button', { name: 'Expand Not machined by Toolpath' }))
      fireEvent.click(screen.getByRole('button', { name: 'Face 5' }))
      expect(onShowNotMachined).toHaveBeenCalledWith(1)
    })

    it('selects an ignored region pressed in Ignore, and takes it out by its ✕ where it can', () => {
      const regions = ignored({
        rows: [{ key: '5', label: 'Region 5', type: 'face', region: 5 }],
      })
      const onShowIgnored = vi.fn()
      const onUnignore = vi.fn()
      const { unmount } = renderTree([folder()], true, [regions], { onShowIgnored })
      fireEvent.click(screen.getByRole('button', { name: 'Expand Ignore' }))
      expect(screen.queryByRole('button', { name: 'Take Region 5 out' })).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Region 5' }))
      expect(onShowIgnored).toHaveBeenCalledWith(5)
      unmount()
      renderTree([folder()], true, [regions], { onShowIgnored, onUnignore })
      fireEvent.click(screen.getByRole('button', { name: 'Expand Ignore' }))
      fireEvent.click(screen.getByRole('button', { name: 'Take Region 5 out' }))
      expect(onUnignore).toHaveBeenCalledWith(5)
    })

    it('offers no ✕ on what Toolpath does not machine', () => {
      renderTree([folder()], true, [notMachined()], { onUnignore: vi.fn() })
      fireEvent.click(screen.getByRole('button', { name: 'Expand Not machined by Toolpath' }))
      const group = document.querySelector<HTMLElement>('[data-part-group="notMachined"]')!
      expect(within(group).queryByRole('button', { name: /^Take .* out$/ })).toBeNull()
    })

    it('folds with the part, its folders and all, and comes back as the part unfolds', () => {
      renderTree([folder()], true, [notMachined(), ignored()])
      fireEvent.click(screen.getByRole('button', { name: 'Collapse Bracket' }))
      expect(screen.queryByRole('button', { name: 'Top' })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Not machined by Toolpath, 2' })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Ignore, 0' })).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Expand Bracket' }))
      expect(screen.getByRole('button', { name: 'Top' })).toBeTruthy()
      expect(screen.getByRole('button', { name: 'Not machined by Toolpath, 2' })).toBeTruthy()
      expect(screen.getByRole('button', { name: 'Ignore, 0' })).toBeTruthy()
    })

    it('shows no count, lists nothing and opens nothing, before what it holds is known', () => {
      renderTree([folder()], true, [notMachined({ rows: null })], { onToggleList: vi.fn() })
      expect(screen.getByRole('button', { name: 'Not machined by Toolpath' })).toBeDisabled()
      fireEvent.click(screen.getByRole('button', { name: 'Expand Not machined by Toolpath' }))
      // The coverage bar is the one wait for it: the group says nothing meanwhile.
      expect(screen.queryByText('Checking coverage…')).toBeNull()
      expect(screen.queryByText('None.')).toBeNull()
    })

    it('says None. when opened with nothing in it', () => {
      renderTree([folder()], true, [ignored({ rows: [] })])
      fireEvent.click(screen.getByRole('button', { name: 'Expand Ignore' }))
      expect(screen.getByText('None.')).toBeTruthy()
    })

    it('is passed by the arrow keys, which move between the folders', () => {
      renderTree([folder()], true, [notMachined()], { onToggleList: vi.fn() })
      const part = screen.getByRole('button', { name: 'Bracket' })
      part.focus()
      fireEvent.keyDown(part, { key: 'ArrowDown' })
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Top' }))
    })
  })

  describe('dragging', () => {
    beforeEach(() => {
      vi.mocked(edits.onDrop).mockClear()
      layOutRows(BANDS, 's-side')
    })
    afterEach(() => {
      vi.restoreAllMocks()
    })

    it('drops a feature’s row into the folder under the middle of the pointer', async () => {
      renderTree(twoFolders())
      await dragTo(screen.getAllByRole('button', { name: 'Pocket A' })[0]!, 5, { y: 115 })
      expect(edits.onDrop).toHaveBeenCalledWith(
        [{ kind: 'row', setupId: 's-top', tag: 'a', name: 'Pocket A' }],
        {
          id: 's-side',
          zone: 'inside',
        },
      )
    })

    it('carries every row picked when one of them is dragged, and only the one dragged otherwise', async () => {
      // Side's Pocket A goes with Side.
      renderTree(
        twoFolders(),
        true,
        undefined,
        undefined,
        new Set(['s:s-side', 'f:s-side:a', 'f:s-top:b']),
      )
      await dragTo(screen.getByRole('button', { name: 'Hole B' }), 5, { y: 115 })
      expect(edits.onDrop).toHaveBeenLastCalledWith(
        [
          { kind: 'folder', id: 's-side', name: 'Side' },
          { kind: 'row', setupId: 's-top', tag: 'b', name: 'Hole B' },
        ],
        { id: 's-side', zone: 'inside' },
      )
      await dragTo(screen.getByRole('button', { name: 'Pocket A' }), 5, { y: 115 })
      expect(edits.onDrop).toHaveBeenLastCalledWith(
        [{ kind: 'row', setupId: 's-top', tag: 'a', name: 'Pocket A' }],
        {
          id: 's-side',
          zone: 'inside',
        },
      )
    })

    it('sorts a folder carried up above another to before it', async () => {
      renderTree(twoFolders())
      await dragTo(screen.getByRole('button', { name: 'Side' }), 115, { y: 10 })
      expect(edits.onDrop).toHaveBeenLastCalledWith(
        [{ kind: 'folder', id: 's-side', name: 'Side' }],
        { id: 's-top', zone: 'before' },
      )
    })

    it('nests a folder in the one above when it is dragged a level right', async () => {
      renderTree(twoFolders())
      await dragTo(screen.getByRole('button', { name: 'Side' }), 115, { x: 25, y: 115 })
      expect(edits.onDrop).toHaveBeenLastCalledWith(
        [{ kind: 'folder', id: 's-side', name: 'Side' }],
        { id: 's-top', zone: 'inside' },
      )
    })

    it('drops nothing where a folder is let go where it already is', async () => {
      renderTree(twoFolders())
      await dragTo(screen.getByRole('button', { name: 'Side' }), 115, { y: 118 })
      expect(edits.onDrop).not.toHaveBeenCalled()
    })

    it('does not pick a row up from its own controls, or on a plan that can’t be edited', async () => {
      const { unmount } = renderTree(twoFolders())
      await dragTo(screen.getByRole('button', { name: 'Rename Side' }), 115, { y: 10 })
      expect(edits.onDrop).not.toHaveBeenCalled()
      unmount()
      renderTree(twoFolders(), false)
      await dragTo(screen.getByRole('button', { name: 'Side' }), 115, { y: 10 })
      expect(edits.onDrop).not.toHaveBeenCalled()
    })

    it('puts a folder back when it is let go off the tree', async () => {
      renderTree(twoFolders())
      // Off to the right, over where the model is.
      await dragTo(screen.getByRole('button', { name: 'Side' }), 115, { x: 600, y: 10 })
      expect(edits.onDrop).not.toHaveBeenCalled()
    })

    describe('onto a 3+2 setup’s row', () => {
      /** Top 3+2, with one frame; Side 3 axis. */
      const tilted = () => {
        const top = folder({ process: '3+2' })
        return [
          { ...top, frames: [{ ...top, id: frameIdOf('s-top', up), isFrame: true, depth: 1 }] },
          folder({ id: 's-side', name: 'Side', setupId: 's-side' }),
        ]
      }
      /** Side carried and held over `y`, not let go. */
      const holdSideAt = async (y: number) => {
        const side = screen.getByRole('button', { name: 'Side' })
        await act(async () => {
          fireEvent.mouseDown(side, { button: 0, clientX: 10, clientY: 115 })
        })
        await act(async () => {
          fireEvent.mouseMove(document, { clientX: 10, clientY: 123 })
        })
        await act(async () => {
          fireEvent.mouseMove(document, { clientX: 10, clientY: y })
        })
      }
      const letGo = async (y: number) => {
        await act(async () => {
          fireEvent.mouseUp(document, { clientX: 10, clientY: y })
        })
        await waitOutClickBlock()
      }
      const topRow = () => document.querySelector<HTMLElement>('[data-folder-row="s-top"]')!

      it('says on the row what the drop adds, as the page checks it, and drops it there', async () => {
        const dropCheck = vi.fn(() => ({ joins: 'Add as Frame 2' }))
        render(
          <PlanTree
            partName="Bracket"
            setups={tilted()}
            openId="s-top"
            selection={null}
            colorOf={() => 0x3366ff}
            onOpenPart={vi.fn()}
            onOpen={vi.fn()}
            onSelect={vi.fn()}
            picked={new Set()}
            onPick={vi.fn()}
            edits={{ ...edits, dropCheck }}
          />,
        )
        await holdSideAt(15)
        expect(topRow()).toHaveTextContent('Add as Frame 2')
        // Kept whole, as the row's summary is not: the name gives way before it. Capped, so an
        // "Add to" with a long name is cut and the row's ⋯ stays in the row.
        const joins = within(topRow()).getByText('Add as Frame 2')
        expect(joins).toHaveClass('shrink-0', 'max-w-[70%]', 'truncate')
        expect(joins).not.toHaveClass('shrink-[1000000]')
        expect(dropCheck).toHaveBeenLastCalledWith(
          [{ kind: 'folder', id: 's-side', name: 'Side' }],
          { id: 's-top', zone: 'inside' },
        )
        await letGo(15)
        expect(edits.onDrop).toHaveBeenLastCalledWith(
          [{ kind: 'folder', id: 's-side', name: 'Side' }],
          { id: 's-top', zone: 'inside' },
        )
        expect(topRow()).not.toHaveTextContent('Add as Frame')
      })

      it('says why on the row where the drop is refused', async () => {
        render(
          <PlanTree
            partName="Bracket"
            setups={tilted()}
            openId="s-top"
            selection={null}
            colorOf={() => 0x3366ff}
            onOpenPart={vi.fn()}
            onOpen={vi.fn()}
            onSelect={vi.fn()}
            picked={new Set()}
            onPick={vi.fn()}
            edits={{ ...edits, dropCheck: () => ({ refused: 'Top can’t reach −Z.' }) }}
          />,
        )
        await holdSideAt(15)
        const why = within(topRow()).getByText('Top can’t reach −Z.')
        expect(why).toHaveClass('text-danger')
        expect(topRow()).not.toHaveTextContent('Add as Frame')
        await letGo(15)
      })

      it('still sorts it between rows, and never onto a 3 axis setup’s row', async () => {
        renderTree(tilted())
        // Its top quarter is a gap: a place among the setups.
        await dragTo(screen.getByRole('button', { name: 'Side' }), 115, { y: 2 })
        expect(edits.onDrop).toHaveBeenLastCalledWith(
          [{ kind: 'folder', id: 's-side', name: 'Side' }],
          expect.objectContaining({ zone: 'before' }),
        )
        vi.mocked(edits.onDrop).mockClear()
        cleanup()
        renderTree(twoFolders())
        await dragTo(screen.getByRole('button', { name: 'Side' }), 115, { y: 15 })
        expect(edits.onDrop).toHaveBeenLastCalledWith(
          [{ kind: 'folder', id: 's-side', name: 'Side' }],
          { id: 's-top', zone: 'before' },
        )
      })
    })

    it('cancels a drag on Escape without the page taking the key as well', async () => {
      const page = vi.fn((event: KeyboardEvent) => event.defaultPrevented)
      window.addEventListener('keydown', page)
      renderTree(twoFolders())
      const side = screen.getByRole('button', { name: 'Side' })
      await act(async () => {
        fireEvent.mouseDown(side, { button: 0, clientX: 10, clientY: 115 })
      })
      await act(async () => {
        fireEvent.mouseMove(document, { clientX: 10, clientY: 60 })
      })
      await act(async () => {
        fireEvent.keyDown(document, { key: 'Escape', code: 'Escape' })
      })
      await act(async () => {
        fireEvent.mouseUp(document, { clientX: 10, clientY: 10 })
      })
      await waitOutClickBlock()
      window.removeEventListener('keydown', page)
      // The page saw it already taken, and the drag dropped nothing.
      expect(page).toHaveReturnedWith(true)
      expect(edits.onDrop).not.toHaveBeenCalled()
    })
  })
})

/** Two folders that Alt with an arrow really moves, as the page does: the row is drawn again. */
const MovingFolders: FC = () => {
  const [setups, setSetups] = useState(twoFolders)
  const onMove = (setupId: string, by: number) =>
    setSetups((current) => {
      const at = current.findIndex((setup) => setup.id === setupId)
      const moved = [...current]
      const [row] = moved.splice(at, 1)
      moved.splice(at + by, 0, row!)
      return moved
    })
  return (
    <PlanTree
      partName="Bracket"
      setups={setups}
      openId="s-top"
      selection={null}
      colorOf={() => 0x3366ff}
      onOpenPart={vi.fn()}
      onOpen={vi.fn()}
      onSelect={vi.fn()}
      picked={new Set()}
      onPick={vi.fn()}
      edits={{ ...edits, onMove }}
    />
  )
}

describe('PlanTree, renaming a folder', () => {
  it('focuses the name field it opens, and saves the name as it is left', () => {
    vi.mocked(edits.onRename).mockClear()
    renderTree(twoFolders())
    fireEvent.doubleClick(screen.getByRole('button', { name: 'Side' }))

    const field = screen.getByRole('textbox', { name: 'Rename Side' })
    expect(document.activeElement).toBe(field)
    fireEvent.change(field, { target: { value: 'Left' } })
    fireEvent.blur(field)
    expect(edits.onRename).toHaveBeenCalledWith('s-side', 'Left')
  })
})

describe('PlanTree, moving a folder from the keyboard', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('keeps the moved folder’s row the one with the keys, in its new place', () => {
    render(<MovingFolders />)
    const frames: Array<FrameRequestCallback> = []
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((frame) => {
      frames.push(frame)
      return frames.length
    })
    const top = screen.getByRole('button', { name: 'Top' })
    top.focus()

    fireEvent.keyDown(top, { key: 'ArrowDown', altKey: true })

    const rows = screen.getAllByRole('button', { name: /^(Top|Side)$/ })
    expect(rows.map((row) => row.textContent)).toEqual(['Side', 'Top'])
    // A browser lets go of a focused row React moves; jsdom keeps it, so it is let go of here.
    top.blur()
    act(() => frames.forEach((frame) => frame(0)))
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Top' }))
  })
})

describe('PartGroupBlock, Not machined', () => {
  it('names a reason’s features on its tooltip, alike ones counted, dozens cut to a few lines', async () => {
    const holes = Array.from({ length: 24 }, () => 'Blind hole ⌀3 mm, 9 mm deep')
    const others = Array.from({ length: 12 }, (_, at) => `Pocket ${at + 1}`)
    const group: PartGroupView = {
      kind: 'notMachined',
      active: false,
      count: 36,
      rows: [
        {
          key: 'library',
          label: 'No tool in your libraries fits',
          type: undefined,
          count: 36,
          features: [...others, ...holes],
        },
      ],
    }
    const onShow = vi.fn()
    render(
      <PartGroupBlock group={group} tray={{ onShowNotMachined: onShow }} open onToggle={vi.fn()} />,
    )
    const reason = screen.getByRole('button', { name: 'No tool in your libraries fits' })
    await userEvent.setup().hover(reason)
    const tip = await screen.findByText('Blind hole ⌀3 mm, 9 mm deep', {}, { timeout: 2000 })
    const lines = [...tip.closest('ul')!.children].map((each) => each.textContent)
    // The most shared name first, then seven more, then the rest as one count.
    expect(lines).toHaveLength(9)
    expect(lines[0]).toBe('Blind hole ⌀3 mm, 9 mm deep × 24')
    expect(lines[8]).toBe('+5 more')
    fireEvent.click(reason)
    expect(onShow).toHaveBeenCalledWith(0)
  })

  it('gives a tray row’s tip from its caret as well as its name: the whole row answers', async () => {
    render(
      <PartGroupBlock
        group={{ kind: 'open', active: false, count: 6, rows: [] }}
        tray={{ onToggleOpen: vi.fn() }}
        open={false}
        onToggle={vi.fn()}
      />,
    )
    await userEvent.setup().hover(screen.getByRole('button', { name: 'Expand Toolpath Decides' }))
    expect(
      await screen.findByText(
        'Choose what to leave to Toolpath, out of every frame.',
        {},
        {
          timeout: 2000,
        },
      ),
    ).toBeInTheDocument()
  })
})

describe('PlanTree, setups and frames', () => {
  const side = { x: 1, y: 0, z: 0 }
  const setups: Array<DraftSetup> = [
    {
      id: 'top',
      name: 'Top',
      machineProfileId: 'dmu',
      toolCrib: [],
      workholding: 'syntheticVise',
      process: '3axis',
      direction: up,
      features: [{ tag: 'a' }],
    },
    {
      id: 'end',
      name: 'On end',
      machineProfileId: 'dmu',
      toolCrib: [],
      workholding: 'syntheticVise',
      process: '3+2',
      direction: side,
      features: [{ tag: 'b', direction: up }],
    },
    {
      id: 'empty',
      name: 'Empty',
      machineProfileId: 'dmu',
      toolCrib: [],
      workholding: 'syntheticVise',
      process: '3+2',
      direction: { x: 0, y: 1, z: 0 },
      features: [],
    },
  ]
  const tilted = frameIdOf('end', up)
  const part: PlanPart = {
    directionIndex: () => 0,
    featureLabel: (tag) => (tag === 'a' ? 'Pocket A' : 'Hole B'),
  }
  const rows = draftView({ setups }, part)
  const summaries = treeSummaries(setups, { machine: () => 'DMU 50' })
  const tree = (openId = 'top') =>
    render(
      <PlanTree
        partName="Bracket"
        partSummary="Flat bar · Aluminium"
        setups={rows}
        summaries={summaries}
        openId={openId}
        selection={null}
        colorOf={() => 0x3366ff}
        onOpenPart={vi.fn()}
        onOpen={vi.fn()}
        onSelect={vi.fn()}
        picked={new Set()}
        onPick={vi.fn()}
        edits={edits}
      />,
    )
  const rowNamed = (name: string) =>
    screen.getByRole('button', { name }).closest('[data-folder-row]') as HTMLElement

  it('lists the part, its setups and a 3+2 setup’s frames, each with its summary', () => {
    tree(tilted)
    expect(screen.getByText('Flat bar · Aluminium')).toBeInTheDocument()
    expect(within(rowNamed('Top')).getByText('DMU 50 · Vise')).toBeInTheDocument()
    expect(within(rowNamed('On end')).getByText('DMU 50 · Vise · 3+2')).toBeInTheDocument()
    expect(within(rowNamed('Frame 1')).getByText('1 feature')).toBeInTheDocument()
    // A 3+2 setup of no features has no frame rows.
    expect(screen.getAllByRole('button', { name: /^Frame / })).toHaveLength(1)
    // No job rows, no folders: the level is the row's.
    expect(screen.queryByText(/\bjobs?\b/i)).not.toBeInTheDocument()
  })

  it('shows no frame under a 3 axis setup: its features list under the setup', () => {
    tree()
    const top = rowNamed('Top').closest('li')!
    expect(within(top).queryByRole('button', { name: /^Frame / })).not.toBeInTheDocument()
    expect(within(top).getByRole('button', { name: 'Pocket A' })).toBeInTheDocument()
  })

  it('neither moves nor renames a frame: its menu only deletes it', async () => {
    tree(tilted)
    const frame = rowNamed('Frame 1')
    expect(within(frame).queryByRole('button', { name: 'Rename Frame 1' })).toBeNull()
    const user = userEvent.setup()
    await user.click(within(frame).getByRole('button', { name: 'Actions for Frame 1' }))
    expect(await screen.findByRole('menuitem', { name: 'Delete frame' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: /Rename/ })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: /Machine earlier/ })).toBeNull()
    await user.dblClick(within(frame).getByRole('button', { name: 'Frame 1' }))
    expect(within(frame).queryByRole('textbox')).toBeNull()
  })

  it('names a row’s menu for its level: rename, reorder or delete it', async () => {
    tree()
    const user = userEvent.setup()
    await user.click(within(rowNamed('On end')).getByRole('button', { name: 'Actions for On end' }))
    expect(await screen.findByRole('menuitem', { name: /Rename/ })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: /Machine earlier/ })).toBeInTheDocument()
    await user.click(screen.getByRole('menuitem', { name: 'Delete setup' }))
    expect(edits.onRemove).toHaveBeenCalledWith('end')
  })

  it('offers Delete all setups on the part’s menu, and no Add job', async () => {
    tree()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Actions for Bracket' }))
    expect(screen.queryByRole('menuitem', { name: 'Add job' })).not.toBeInTheDocument()
    await user.click(await screen.findByRole('menuitem', { name: 'Delete all setups' }))
    expect(edits.onRemoveAll).toHaveBeenCalled()
  })
})

describe('a 3+2 setup’s frames', () => {
  const side = { x: 1, y: 0, z: 0 }
  const tilted = { x: 0.5, y: 0, z: Math.sqrt(3) / 2 }
  const frame = (name: string, direction: typeof up, directionIndex: number) =>
    folder({
      id: frameIdOf('s-top', direction),
      name,
      parentId: 's-top',
      depth: 1,
      isFrame: true,
      orientations: [
        {
          id: frameIdOf('s-top', direction),
          direction,
          directionIndex,
          features: [{ tag: `${name}-f`, label: `${name} feature` }],
        },
      ],
    })

  it('marks a frame of an analyzed or added direction as its analysis stands, a tilt one never', () => {
    render(
      <PlanTree
        partName="Bracket"
        setups={[
          folder({
            process: '3+2',
            frames: [frame('Frame 1', side, 1), frame('Frame 2', tilted, -1)],
          }),
        ]}
        openId={PART_ROW}
        selection={null}
        colorOf={() => 0x3366ff}
        onOpenPart={vi.fn()}
        onOpen={vi.fn()}
        onSelect={vi.fn()}
        picked={new Set()}
        onPick={vi.fn()}
        analysisOf={() => 'undetected'}
        failedOf={(direction) => direction !== up}
      />,
    )
    // Frame 1's direction reads failed and is marked; the tilt direction's Frame 2 is not.
    expect(rowOf('Frame 1').querySelector('[aria-label="Analysis failed"]')).not.toBeNull()
    expect(rowOf('Frame 2').querySelector('[aria-label="Analysis failed"]')).toBeNull()
  })
})
