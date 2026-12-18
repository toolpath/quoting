import { isWaiting, partMade } from '@toolpath/quoting'
import type { PartSummary } from '../api'

/*
  A part cut from a body of its file has its material priced from the size of its assembly's part
  of that body's shape (`stockShapePartId`; `docs/specs/assemblies.md`, stock bodies). Until that
  part is measured, the part cut from it is not priced (`stockSizePending`), and that part —
  usually counted 0, its body being the stock — is sized by its shape's free display mesh as that
  lands, or, where the file has none or it failed, measured when a person asks: Try again sends
  its analysis alone.
*/

/**
 * The part whose size `part`'s material waits on (`stockSizePending`), found among `parts`; null
 * where it waits on none.
 */
export const stockSizeSourceOf = (
  part: PartSummary,
  parts: ReadonlyArray<PartSummary>,
): PartSummary | null =>
  part.stockSizePending ? (parts.find((other) => other.id === part.stockShapePartId) ?? null) : null

/**
 * Whether Try again is offered on a part counted 0 to measure it: a part made, among `parts`,
 * waits on its size. Not while Toolpath is working on it.
 */
export const measureOffered = (part: PartSummary, parts: ReadonlyArray<PartSummary>): boolean =>
  !partMade(part) &&
  !isWaiting(part.state) &&
  parts.some(
    (other) => other.stockShapePartId === part.id && other.stockSizePending && partMade(other),
  )
