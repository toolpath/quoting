/**
 * Reading and setting an implicit tool library's values for several families at once — the
 * endmills' row sets flat, bull nose and ball together.
 *
 * Each family stores a value only where it differs from its own default, so a value set back to the
 * default leaves nothing behind, and a family whose default differs keeps the value explicitly.
 */

import {
  FAMILY_FIELDS,
  familySystems,
  fieldDefault,
  type ImplicitToolLibrarySettings,
  type ToolFamily,
  type ToolField,
  type ToolSettings,
  type ToolSystem,
} from './implicit-tool-libraries'

export const fieldOf = (family: ToolFamily, key: string): ToolField | undefined =>
  FAMILY_FIELDS[family].find((field) => field.key === key)

/** Whether a family is on in some system. */
export const isOn = (settings: ImplicitToolLibrarySettings, family: ToolFamily): boolean =>
  Boolean(settings[family]?.enabled) && familySystems(settings[family]).length > 0

/** What a family's field comes to in a system: its own value, else its default. */
export const effectiveValue = (
  settings: ImplicitToolLibrarySettings,
  family: ToolFamily,
  system: ToolSystem,
  key: string,
): number | undefined => {
  const field = fieldOf(family, key)
  if (!field) {
    return undefined
  }
  const stored = settings[family]?.[system]?.[key]
  return typeof stored === 'number' ? stored : fieldDefault(field, system)
}

/** A list field's values — a chamfer tool's tip angles — or undefined where none are set. */
export const listValue = (
  settings: ImplicitToolLibrarySettings,
  family: ToolFamily,
  system: ToolSystem,
  key: string,
): ReadonlyArray<number> | undefined => {
  const stored = settings[family]?.[system]?.[key]
  return Array.isArray(stored) && stored.length > 0 ? stored : undefined
}

/** A field as several families show it: the first that has it speaks for them. */
export interface SharedField {
  field: ToolField
  /** Their own value; undefined where it is the default. */
  value: number | undefined
  /** The default, which a blank field comes to. */
  fallback: number | undefined
}

/** The first of the families with a field of this key, and that field. */
const leadField = (
  families: ReadonlyArray<ToolFamily>,
  key: string,
): { lead: ToolFamily; field: ToolField } | undefined => {
  for (const family of families) {
    const field = fieldOf(family, key)
    if (field) {
      return { lead: family, field }
    }
  }
  return undefined
}

export const sharedField = (
  settings: ImplicitToolLibrarySettings,
  families: ReadonlyArray<ToolFamily>,
  system: ToolSystem,
  key: string,
): SharedField | undefined => {
  const found = leadField(families, key)
  if (!found) {
    return undefined
  }
  const { lead, field } = found
  const fallback = fieldDefault(field, system)
  const effective = effectiveValue(settings, lead, system, key)
  return { field, value: effective === fallback ? undefined : effective, fallback }
}

/** One family's field set to `effective` — stored only where it is not the family's default. */
export const setFamilyValue = (
  settings: ImplicitToolLibrarySettings,
  family: ToolFamily,
  system: ToolSystem,
  key: string,
  effective: number | ReadonlyArray<number> | undefined,
): ImplicitToolLibrarySettings => {
  const field = fieldOf(family, key)
  if (!field) {
    return settings
  }
  const config = settings[family] ?? { enabled: false }
  const block: ToolSettings = config[system] ?? { enabled: false }
  const { [key]: _dropped, ...rest } = block
  const keep = effective === undefined || effective === fieldDefault(field, system)
  return {
    ...settings,
    [family]: {
      ...config,
      [system]: keep ? { enabled: block.enabled, ...rest } : { ...block, [key]: effective },
    },
  }
}

/**
 * A field set for every family given that has it. Undefined is the first one's default, set for
 * them all — so a family whose own default differs still comes to the same value.
 */
export const setSharedValue = (
  settings: ImplicitToolLibrarySettings,
  families: ReadonlyArray<ToolFamily>,
  system: ToolSystem,
  key: string,
  value: number | ReadonlyArray<number> | undefined,
): ImplicitToolLibrarySettings => {
  const found = leadField(families, key)
  if (!found) {
    return settings
  }
  const effective = value ?? fieldDefault(found.field, system)
  return families.reduce(
    (next, family) => setFamilyValue(next, family, system, key, effective),
    settings,
  )
}
