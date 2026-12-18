/**
 * What a rule's material tags come to against the workspace's materials as the editor has them.
 *
 * Never widened: a tag the editor cannot name is kept as it is, so a rule stays as narrow as it was
 * saved. A material since deleted matches no part, and the server keeps a rule left with none of
 * its tags from saving (`unknown_material`) rather than read it as every material.
 */
export type MaterialTags =
  /** No tags: the rule is for every material. */
  | { kind: 'all' }
  /** The materials could not be read, or not yet: the tags are kept, but cannot be named. */
  | { kind: 'unread'; count: number }
  /** Tags the editor can name, and how many name a material since deleted. */
  | { kind: 'named'; names: Array<string>; missing: number }
  /** Every tag names a deleted material: the rule matches nothing until it is given materials. */
  | { kind: 'lost'; count: number }

export const materialTags = (
  ids: ReadonlyArray<string>,
  /** The workspace's materials, or null while they are loading or could not be loaded. */
  materials: ReadonlyArray<{ id: string; name: string }> | null,
): MaterialTags => {
  if (ids.length === 0) {
    return { kind: 'all' }
  }
  if (!materials) {
    return { kind: 'unread', count: ids.length }
  }
  const names = materials.filter((each) => ids.includes(each.id)).map((each) => each.name)
  return names.length === 0
    ? { kind: 'lost', count: ids.length }
    : { kind: 'named', names, missing: ids.length - names.length }
}

/** `6061`, `6061 +2`, `6061 +1 · 1 deleted`: the tags as the picker's button says them. */
export const describeMaterialTags = (tags: MaterialTags): string => {
  switch (tags.kind) {
    case 'all':
      return 'All materials'
    case 'unread':
      return `${tags.count} ${tags.count === 1 ? 'material' : 'materials'}`
    case 'lost':
      return tags.count === 1 ? 'Deleted material' : 'Deleted materials'
    case 'named': {
      const [first = '', ...rest] = tags.names
      const shown = rest.length > 0 ? `${first} +${rest.length}` : first
      return tags.missing > 0 ? `${shown} · ${tags.missing} deleted` : shown
    }
  }
}
