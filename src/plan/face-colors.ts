import type { FaceDirection, SharedFace, ShownFace } from '@toolpath/plan'
import { NOT_MACHINED_COLOR } from '@toolpath/rules'
import type { RegionHighlight } from '@toolpath/viewer'

import type { RegionHatchInput } from '../viewer/region-hatch'

/*
  How the Plan page colours the part. `@toolpath/plan` says how each face shows, as a kind
  (`details.faces`): a direction's, another direction's, at shape in stock, done, or not machined. This module gives
  each kind its colour and strength, and each shared face its hatch.
*/

/** The colour ignored faces are painted, and Ignore's mark: slate — finished, so left alone. */
export const DONE_COLOR = 0x64748b
/** The sky blue faces at shape in stock are painted: the stock body leaves them finished. */
export const AT_SHAPE_COLOR = 0x7dd3fc
/**
 * The red the faces nothing machines are painted, on every part viewer: the rules' rank-1 red,
 * told apart from a rule of that colour by its own line and its octagon.
 */
export const UNMACHINED_FACE_COLOR = Number.parseInt(NOT_MACHINED_COLOR.slice(1), 16)
/**
 * With a folder open, what only the others take: a dark neutral gray under their hatching (Tailwind
 * neutral-600), darker than ignored faces' slate, which is lighter and blue. Bare, it is also what
 * the open folder's direction can't reach (D-70).
 */
export const OTHER_FOLDER_COLOR = 0x525252

const DONE_WEIGHT = 0.6
/** Not machined: as strong as ignored, a state rather than a folder. */
const NOT_MACHINED_WEIGHT = 0.6
const OTHER_FOLDER_WEIGHT = 0.75
/** Every folder painted at the part level; with one open, it and its insides a little lighter. */
const PART_WEIGHT = 0.85
const OPEN_WEIGHT = 0.8

const otherFolderPaint = (region: number): RegionHighlight => ({
  region,
  color: OTHER_FOLDER_COLOR,
  weight: OTHER_FOLDER_WEIGHT,
})

/**
 * What a colour is read for — a frame, a feature, a face — by its direction and the setup whose
 * row states it (`setupId`), where one does.
 */
export type ColorAt = FaceDirection & { setupId?: string | undefined }

/** A colour by where it is read: its row's (`row-colors.ts`), else its direction's. */
export type DirectionColorOf = (at: ColorAt) => number

/** Each face as the viewer paints it, from its kind; `folderOpen` lightens a direction's own. */
export const facePaints = (
  faces: ReadonlyArray<ShownFace>,
  colorOf: DirectionColorOf,
  folderOpen: boolean,
): Array<RegionHighlight> => faces.map((face) => paintOf(face, colorOf, folderOpen))

/**
 * The holes in their directions' colours, as the Holes box shows them under Directions (D-15):
 * each hole's faces in its colour, nothing else painted.
 */
export const holePaints = (
  holes: ReadonlyArray<{ regions: ReadonlyArray<number>; color: number }>,
): Array<RegionHighlight> =>
  holes.flatMap(({ regions, color }) =>
    regions.map((region) => ({ region, color, weight: PART_WEIGHT })),
  )

const paintOf = (
  face: ShownFace,
  colorOf: DirectionColorOf,
  folderOpen: boolean,
): RegionHighlight => {
  switch (face.kind) {
    case 'direction':
      return {
        region: face.region,
        color: colorOf(face),
        weight: folderOpen ? OPEN_WEIGHT : PART_WEIGHT,
      }
    case 'otherDirection':
      return otherFolderPaint(face.region)
    case 'atShape':
      return { region: face.region, color: AT_SHAPE_COLOR, weight: DONE_WEIGHT }
    case 'done':
      return { region: face.region, color: DONE_COLOR, weight: DONE_WEIGHT }
    case 'notMachined':
      return { region: face.region, color: UNMACHINED_FACE_COLOR, weight: NOT_MACHINED_WEIGHT }
  }
}

/**
 * Each other direction that takes a face, as lines across it in that direction's colour: once per
 * colour, and none in the colour the face is painted in already (`painted`).
 */
export const faceHatches = (
  shared: ReadonlyArray<SharedFace>,
  colorOf: DirectionColorOf,
  painted: ReadonlyArray<ShownFace> = [],
): Array<RegionHatchInput> => {
  const seen = new Set(
    painted.flatMap((face) =>
      face.kind === 'direction' ? [`${face.region}:${colorOf(face)}`] : [],
    ),
  )
  return shared.flatMap((face) => {
    const hatch = { region: face.region, color: colorOf(face) }
    const key = `${hatch.region}:${hatch.color}`
    if (seen.has(key)) {
      return []
    }
    seen.add(key)
    return [hatch]
  })
}

/** Faces the open folder's direction can't reach (D-70): the gray of what only others take, bare. */
export const unreachablePaints = (regions: ReadonlyArray<number>): Array<RegionHighlight> =>
  regions.map(otherFolderPaint)
