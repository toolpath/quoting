import { Link } from 'react-router'
import { partMarked } from '@toolpath/quoting'
import type { PartSummary } from '../api'
import { ORDER, type SlotItem } from '../common/message-slot'
import { stockSizeSourceOf } from './stock-size'

/**
 * Why a part made is not priced (`stockSizePending`), as an item of its page's messages: it is
 * cut from a body of its file, and the part its material is priced from (`stockSizeSourceOf`) has
 * no size yet. Names that part, with a link to it. A body not quoted — a shape with no part, or its
 * part not marked — has no page of its own: the link is to its assembly's Plan page (`planHref`),
 * where the file's bodies are. Null for a part not waiting.
 */
export const stockSizeNote = ({
  part,
  parts,
  partHref,
  planHref,
}: {
  part: PartSummary
  /** Its assembly's parts, among which the part it waits on is found. */
  parts: ReadonlyArray<PartSummary>
  /** A part's page: the part waited on is linked to where given. */
  partHref?: ((part: PartSummary) => string) | undefined
  /** Its assembly's Plan page: a body not quoted waited on is linked to where given. */
  planHref?: string | undefined
}): SlotItem | null => {
  if (!part.stockSizePending) {
    return null
  }
  const source = stockSizeSourceOf(part, parts)
  const link =
    source && partMarked(source)
      ? partHref && source.id !== part.id
        ? { to: partHref(source), label: `Open ${source.name} to measure it` }
        : null
      : planHref
        ? { to: planHref, label: `Open ${part.assemblyName}` }
        : null
  return {
    id: `stock-size:${part.id}`,
    variant: 'warning',
    order: ORDER.stockSize,
    text: source
      ? `${part.name} is not priced until ${source.name}, the body it is cut from, has a size`
      : `${part.name} is not priced until the body it is cut from has a size`,
    action: link ? (
      <Link
        to={link.to}
        className="whitespace-nowrap font-medium underline underline-offset-2 hover:text-gray focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75"
      >
        {link.label}
      </Link>
    ) : undefined,
  }
}
