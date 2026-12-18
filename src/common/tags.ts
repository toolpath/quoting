/**
 * The colours a tag can be: legacy's ten, which the kit's theme carries as `--color-tag-*`. Stored
 * by name, so a theme can redraw them without touching a row.
 */
export const TAG_COLORS = [
  'default',
  'blue',
  'light-blue',
  'sea-foam',
  'green',
  'yellow',
  'orange',
  'red',
  'pink',
  'lavender',
] as const

export type TagColor = (typeof TAG_COLORS)[number]

export const isTagColor = (value: unknown): value is TagColor =>
  typeof value === 'string' && (TAG_COLORS as ReadonlyArray<string>).includes(value)

/**
 * The colour a new tag starts as, as legacy chose it: the first colour no tag has yet, and once
 * every colour is taken, the next one round by how many tags there are.
 */
export const nextTagColor = (tags: ReadonlyArray<{ color: TagColor }>): TagColor =>
  TAG_COLORS.find((color) => !tags.some((tag) => tag.color === color)) ??
  TAG_COLORS[tags.length % TAG_COLORS.length]!

export interface TagSummary {
  id: string
  name: string
  color: TagColor
}

export interface TagListing extends TagSummary {
  quoteCount: number
}

export interface TagInput {
  name: string
  color: TagColor
}
