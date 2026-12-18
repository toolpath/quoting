import {
  frameIdOf,
  frameDirectionsOf,
  framesOf,
  sameDirection,
  type DraftSetup,
  type PlanDirection,
  type SetupProcess,
} from '@toolpath/plan'
import {
  chosenColor,
  withRowColor,
  type DirectionColor,
  type RowColor,
} from '../common/direction-colors'
import { UNANALYZED_ARROW_COLOR } from '../viewer/plan-arrows'
import type { ColorAt } from './face-colors'
import { directionPaletteColor } from './plan-paint'

/*
  The colour of each setup and frame row of a part's plan, one rule wherever a row is drawn: the
  trees, the cards, the arrows and frame pointers, the paint, the dots, the Holes box, the exploded
  view. Every row has a colour of its own from the palette, unique across the part while the
  palette lasts; a 3+2 setup shares its colour with its frame facing the way it is held, and both
  are one entry (the setup's id). Pure: the page hands it the rows and the part's colours as kept
  (`parts.rowColors`, and before them `parts.directionColors`).
*/

/** A setup as its rows are coloured: its id, how it is held, and its frames' directions. */
export interface RowSetup {
  id: string
  process: SetupProcess
  direction: PlanDirection
  /** A 3+2 setup's frames' directions; none on a 3 axis setup. */
  frames: ReadonlyArray<PlanDirection>
  /**
   * In Review Plan, a stated 3+2 setup's ways Toolpath tilted it to that it states no frame for:
   * coloured as its frames, after every stated row.
   */
  tilted?: ReadonlyArray<PlanDirection>
  /** A setup Toolpath added, none stated: coloured after every stated row and tilt. */
  added?: boolean
}

/** A setup of a draft as its rows are coloured: its frames as `frameDirectionsOf` reads them. */
export const rowSetupFrom = (setup: DraftSetup): RowSetup => ({
  id: setup.id,
  process: setup.process,
  direction: setup.direction,
  frames: frameDirectionsOf(setup),
})

/** What the part keeps of its colours: those picked for rows, and those picked before for directions. */
export interface PickedColors {
  rows: ReadonlyArray<RowColor>
  directions: ReadonlyArray<DirectionColor>
}

/** One colour to give: a row, the setup it is in, the way it faces, and that way's place. */
interface Slot {
  id: string
  setupId: string
  /** A setup's hold, a frame's tool direction. */
  direction: PlanDirection
  /** The palette's colour this row takes where it is free: its direction's index, else -1. */
  index: number
}

/**
 * The key a row's colour is kept and picked under: a setup's id for the setup and, in a 3+2 setup,
 * for its frame facing the way it is held, which shares it; else the frame's id (`frameIdOf`).
 */
export const rowColorKey = (
  setup: Pick<RowSetup, 'id' | 'process' | 'direction'>,
  frame?: PlanDirection,
): string =>
  setup.process === '3+2' && frame && !sameDirection(frame, setup.direction)
    ? frameIdOf(setup.id, frame)
    : setup.id

/**
 * Each row to colour, in the order rows take colours: each stated setup in tree order, then its
 * frames but the one sharing its colour — so a row stated is coloured as Plan Part colours it —
 * then the ways Toolpath tilted stated setups to, then each setup Toolpath added with its frames.
 */
const slotsOf = (
  setups: ReadonlyArray<RowSetup>,
  directionIndex: (direction: PlanDirection) => number,
): Array<Slot> => {
  const frameSlots = (setup: RowSetup, frames: ReadonlyArray<PlanDirection>): Array<Slot> =>
    setup.process === '3+2'
      ? frames
          .filter((frame) => !sameDirection(frame, setup.direction))
          .map((frame) => ({
            id: frameIdOf(setup.id, frame),
            setupId: setup.id,
            direction: frame,
            index: directionIndex(frame),
          }))
      : []
  const rows = (setup: RowSetup): Array<Slot> => [
    {
      id: setup.id,
      setupId: setup.id,
      direction: setup.direction,
      index: directionIndex(setup.direction),
    },
    ...frameSlots(setup, setup.frames),
  ]
  const stated = setups.filter((setup) => !setup.added)
  return [
    ...stated.flatMap(rows),
    ...stated.flatMap((setup) => frameSlots(setup, setup.tilted ?? [])),
    ...setups.filter((setup) => setup.added).flatMap(rows),
  ]
}

/**
 * Every row's colour, by its key (`rowColorKey`):
 *
 * 1. A colour picked for a row (`picked.rows`) is its own. A colour an earlier release picked for a
 *    direction (`picked.directions`) is the first row's, in tree order, facing that way with none
 *    picked of its own; another row facing it is coloured as any other. No row takes a picked
 *    colour automatically.
 * 2. Then each other row in tree order takes its direction's own colour (`palette[index]`, as a
 *    part's directions have always been drawn) while no row has it yet — so a part of 3 axis setups
 *    facing different ways looks as it always has, and a row keeps it whatever is added after.
 * 3. Then each row left, in tree order, takes the first colour of the palette no row has.
 * 4. With none left (more rows than colours) it takes the first no other row of its setup has, so a
 *    3+2 setup's frames stay apart where they can; else the palette's by its place, wrapping.
 */
export const rowColorsOf = (
  setups: ReadonlyArray<RowSetup>,
  picked: PickedColors,
  palette: ReadonlyArray<number>,
  directionIndex: (direction: PlanDirection) => number,
): Map<string, number> => {
  const slots = slotsOf(setups, directionIndex)
  const colors = new Map<string, number>()
  if (palette.length === 0) {
    return colors
  }
  const taken = new Set<number>()
  const give = (slot: Slot, color: number) => {
    colors.set(slot.id, color)
    taken.add(color)
  }
  const rowPicks = new Map(picked.rows.map(({ row, color }) => [row, color]))
  for (const slot of slots) {
    const color = rowPicks.get(slot.id)
    if (color !== undefined) {
      give(slot, color)
    }
  }
  for (const { direction, color } of picked.directions) {
    const first = slots.find(
      (slot) =>
        !colors.has(slot.id) && chosenColor([{ direction, color }], slot.direction) !== undefined,
    )
    if (first) {
      give(first, color)
    }
  }
  for (const slot of slots) {
    const own = slot.index >= 0 ? palette[slot.index % palette.length]! : undefined
    if (!colors.has(slot.id) && own !== undefined && !taken.has(own)) {
      give(slot, own)
    }
  }
  slots.forEach((slot, at) => {
    if (colors.has(slot.id)) {
      return
    }
    const free = palette.find((color) => !taken.has(color))
    const siblings = new Set(
      slots.flatMap((each) => {
        const color = each.setupId === slot.setupId ? colors.get(each.id) : undefined
        return color === undefined ? [] : [color]
      }),
    )
    give(
      slot,
      free ?? palette.find((color) => !siblings.has(color)) ?? palette[at % palette.length]!,
    )
  })
  return colors
}

/**
 * The colours of the part's directions where no row states what is cut from them — a feature left
 * to Toolpath, an arrow of a way nothing is held — by index, so none reads as a row's: each its own
 * (`palette[index]`) where no row and no direction before it has it; then each left, in order, the
 * first no row and no direction has; with none left, its own.
 */
export const looseColorsOf = (
  count: number,
  rowColors: Iterable<number>,
  palette: ReadonlyArray<number>,
): Array<number> => {
  if (palette.length === 0) {
    return []
  }
  const taken = new Set(rowColors)
  const own = Array.from({ length: count }, (_, index) => palette[index % palette.length]!)
  const kept = own.map((color) => {
    if (taken.has(color)) {
      return undefined
    }
    taken.add(color)
    return color
  })
  return kept.map((color, index) => {
    if (color !== undefined) {
      return color
    }
    const free = palette.find((each) => !taken.has(each)) ?? own[index]!
    taken.add(free)
    return free
  })
}

/** A setup of Toolpath's plan, as far as its rows' colours read it. */
interface ResultSetup {
  id: string
  process: SetupProcess
  /** The saved setup it was planned from; null for one Toolpath added. */
  fromSetup: string | null
  orientations: ReadonlyArray<{ direction: PlanDirection }>
}

/**
 * The setups the rows' colours are read from in Review Plan, in tree order: the saved ones the
 * Results tree lists (`listed`; none where the plan is not of them) — each 3+2 setup with the ways
 * Toolpath tilted it to (`tilted`), coloured after every stated row — then each setup Toolpath added
 * (`added`), held along its first direction.
 */
export const reviewRowSetups = (
  saved: ReadonlyArray<DraftSetup>,
  listed: ReadonlySet<string>,
  resultSetups: ReadonlyArray<ResultSetup>,
): Array<RowSetup> => {
  const stated = saved.flatMap((setup): Array<RowSetup> => {
    if (!listed.has(setup.id)) {
      return []
    }
    const own = rowSetupFrom(setup)
    const tilted = resultSetups
      .filter((each) => each.fromSetup === setup.id)
      .flatMap((each) => each.orientations.map((orientation) => orientation.direction))
      .filter(
        (direction, at, all) =>
          !own.frames.some((frame) => sameDirection(frame, direction)) &&
          all.findIndex((each) => sameDirection(each, direction)) === at,
      )
    return [setup.process === '3+2' ? { ...own, tilted } : own]
  })
  const added = resultSetups.flatMap((setup): Array<RowSetup> => {
    const first = setup.orientations[0]
    return setup.fromSetup === null && first
      ? [
          {
            id: setup.id,
            process: setup.process,
            direction: first.direction,
            added: true,
            frames:
              setup.process === '3+2'
                ? setup.orientations.map((orientation) => orientation.direction)
                : [],
          },
        ]
      : []
  })
  return [...stated, ...added]
}

/** Every colour the page reads, by one rule: a row's, a direction's where no row states it. */
export interface RowColorReader {
  /** The setup a row's colour is read in, by its id or — in Review Plan — Toolpath's setup's. */
  rowSetupOf: ReadonlyMap<string, RowSetup>
  rowColors: ReadonlyMap<string, number>
  /** The colours of the part's directions where no row states what is cut (`looseColorsOf`), by index. */
  looseColors: ReadonlyArray<number>
  /** A row's colour: the setup's, or in a 3+2 setup the frame's cut from `direction`; undefined for none. */
  rowColor: (setupId: string, direction?: PlanDirection) => number | undefined
  /**
   * The colour of what is cut from a direction — a frame, a feature, a face: its row's, where it
   * names the setup it is in (`setupId`); else, stated nowhere, its direction's loose colour, grey
   * for a direction that is none of the part's.
   */
  colorOf: (at: ColorAt) => number
}

export const rowColorReader = ({
  rowSetups,
  resultSetups,
  picks,
  palette,
  directionIndex,
  directionCount,
}: {
  rowSetups: ReadonlyArray<RowSetup>
  /** Toolpath's setups, each read as the saved setup it was planned from (`fromSetup`). */
  resultSetups: ReadonlyArray<ResultSetup>
  picks: PickedColors
  palette: ReadonlyArray<number>
  directionIndex: (direction: PlanDirection) => number
  directionCount: number
}): RowColorReader => {
  const rowSetupOf = new Map(rowSetups.map((setup) => [setup.id, setup]))
  for (const setup of resultSetups) {
    const from = setup.fromSetup === null ? undefined : rowSetupOf.get(setup.fromSetup)
    if (from) {
      rowSetupOf.set(setup.id, from)
    }
  }
  const rowColors = rowColorsOf(rowSetups, picks, palette, directionIndex)
  const looseColors = looseColorsOf(directionCount, rowColors.values(), palette)
  const rowColor = (setupId: string, direction?: PlanDirection): number | undefined => {
    const setup = rowSetupOf.get(setupId)
    return setup ? rowColors.get(rowColorKey(setup, direction)) : undefined
  }
  const colorOf = (at: ColorAt): number =>
    (at.setupId === undefined ? undefined : rowColor(at.setupId, at.direction)) ??
    (at.directionIndex >= 0
      ? (looseColors[at.directionIndex] ?? directionPaletteColor(at.directionIndex))
      : UNANALYZED_ARROW_COLOR)
  return { rowSetupOf, rowColors, looseColors, rowColor, colorOf }
}

/** A change to a row's picked colour, as `PUT /api/parts/:id/row-color` takes it. */
export interface PickMove {
  row: string
  color: number | null
  /** The row whose colour this one takes, cleared in the same write. */
  from?: string
}

/**
 * The empty frames turned between two versions of a draft — by Pick on part, or by Undo, Redo or
 * Discard of it: a 3+2 setup in both whose frames are as many, one place apart, the frame there
 * empty in both — each as its setup and the directions it was and is.
 */
const turnedFrames = (
  before: ReadonlyArray<DraftSetup>,
  after: ReadonlyArray<DraftSetup>,
): Array<{ setup: DraftSetup; from: PlanDirection; to: PlanDirection }> =>
  after.flatMap((setup) => {
    const was = before.find((each) => each.id === setup.id)
    if (!was || setup.process !== '3+2' || was.process !== '3+2') {
      return []
    }
    const old = framesOf(was)
    const now = framesOf(setup)
    const apart = now.flatMap((frame, at) =>
      old[at] && !sameDirection(old[at].direction, frame.direction) ? [at] : [],
    )
    const at = apart[0]
    if (old.length !== now.length || apart.length !== 1 || at === undefined) {
      return []
    }
    const [from, to] = [old[at]!, now[at]!]
    return from.features.length === 0 && to.features.length === 0
      ? [{ setup, from: from.direction, to: to.direction }]
      : []
  })

/**
 * What a turned empty frame's picked colour becomes (`turnedFrames`): it moves to the frame's new
 * id; turned to face the way its setup is held, it becomes the setup's (which that frame shares)
 * where the setup has none picked, else it goes. A frame turned away from the setup's way leaves
 * the setup its colour.
 */
export const pickMovesOf = (
  before: ReadonlyArray<DraftSetup>,
  after: ReadonlyArray<DraftSetup>,
  picks: ReadonlyArray<RowColor>,
): Array<PickMove> =>
  turnedFrames(before, after).flatMap(({ setup, from, to }): Array<PickMove> => {
    const was = rowColorKey(setup, from)
    const picked = picks.find((each) => each.row === was)
    if (was === setup.id || !picked) {
      return []
    }
    const now = rowColorKey(setup, to)
    if (now !== setup.id) {
      return [{ row: now, color: picked.color, from: was }]
    }
    return picks.some((each) => each.row === setup.id)
      ? [{ row: was, color: null }]
      : [{ row: setup.id, color: picked.color, from: was }]
  })

/** The picked colours with one change made, as the server makes it (`setRowColor`). */
export const withPickMove = (colors: ReadonlyArray<RowColor>, move: PickMove): Array<RowColor> =>
  withRowColor(
    move.from === undefined ? colors : colors.filter((each) => each.row !== move.from),
    move.row,
    move.color,
  )
