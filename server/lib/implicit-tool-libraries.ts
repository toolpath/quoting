import {
  FAMILY_FIELDS,
  FAMILY_LABELS,
  FIELD_RANGES,
  TOOL_FAMILIES,
  TOOL_SYSTEMS,
  enabledFamilies,
  type ToolFamilySettings,
  type ToolField,
  type ImplicitToolLibrarySettings,
  type ToolSettings,
  type ToolSystem,
} from '../../src/common/implicit-tool-libraries'
import { TAP_CHARTS } from '../../src/common/tap-sizes'
import { isObject } from '../../src/common/is-record'
import { toStored } from '../../src/common/units'

/**
 * Whether a value fits what its field measures — and, for one picked from a tap chart, is on the
 * chart for its block's system.
 */
const fits = (field: ToolField, system: ToolSystem, value: number): boolean => {
  if (field.tapChart) {
    return TAP_CHARTS[system].some((tap) => tap.diameter === value)
  }
  switch (field.quantity) {
    case 'angle':
      return value > 0 && value < 180
    case 'count':
      return Number.isInteger(value) && value >= 1
    case 'length':
    case 'ratio':
      return value > 0
  }
}

/**
 * One family's settings for one system, kept only where they make sense: its own fields, each a
 * finite number that fits what it measures, rounded to the precision it is stored at. A field another
 * family has, or a value that does not fit, is refused with the reason — an implicit tool library is a shop's
 * statement of its tooling, and silently dropping part of it would plan with something else.
 */
const parseSettings = (
  label: string,
  fields: ReadonlyArray<ToolField>,
  system: ToolSystem,
  value: unknown,
): ToolSettings | string => {
  if (!isObject(value)) {
    return `${label}: settings are missing.`
  }
  const raw = value
  const settings: ToolSettings = { enabled: raw.enabled === true }
  const known = new Set(['enabled', ...fields.map((field) => field.key)])
  const unknown = Object.keys(raw).find((key) => !known.has(key))
  if (unknown) {
    return `${label}: ${unknown} is not a setting of this tool family.`
  }
  for (const field of fields) {
    const given = raw[field.key]
    if (given === undefined) {
      continue
    }
    if (field.list) {
      // A list: some values, each fitting, kept once each and in order.
      if (
        !Array.isArray(given) ||
        given.length === 0 ||
        !given.every(
          (each): each is number =>
            typeof each === 'number' && Number.isFinite(each) && fits(field, system, each),
        )
      ) {
        return `${label}: ${field.label.toLowerCase()} are out of range.`
      }
      settings[field.key] = [...new Set(given.map((each) => toStored(field.quantity, each)))].sort(
        (a, b) => a - b,
      )
      continue
    }
    if (typeof given !== 'number' || !Number.isFinite(given) || !fits(field, system, given)) {
      return `${label}: ${field.label.toLowerCase()} is out of range.`
    }
    settings[field.key] = toStored(field.quantity, given)
  }
  for (const [min, max] of FIELD_RANGES) {
    const lo = settings[min]
    const hi = settings[max]
    if (typeof lo === 'number' && typeof hi === 'number' && lo > hi) {
      return `${label}: the smallest cannot be larger than the largest.`
    }
  }
  return settings
}

/**
 * An implicit tool library's settings as the client sent them, or why they were refused: known
 * families only, each with its own fields, at least one family enabled and every enabled family
 * enabling a system.
 */
export const parseImplicitToolLibrarySettings = (
  value: unknown,
): ImplicitToolLibrarySettings | string => {
  if (!isObject(value)) {
    return 'The tool library has no settings.'
  }
  const raw = value
  const unknownFamily = Object.keys(raw).find(
    (key) => !(TOOL_FAMILIES as ReadonlyArray<string>).includes(key),
  )
  if (unknownFamily) {
    return `${unknownFamily} is not a tool family.`
  }
  const settings: ImplicitToolLibrarySettings = {}
  for (const family of TOOL_FAMILIES) {
    const given = raw[family]
    if (given === undefined) {
      continue
    }
    if (!isObject(given)) {
      return `${FAMILY_LABELS[family]}: settings are missing.`
    }
    const config = given
    const parsed: ToolFamilySettings = { enabled: config.enabled === true }
    for (const system of TOOL_SYSTEMS) {
      if (config[system] === undefined) {
        continue
      }
      const block = parseSettings(
        `${FAMILY_LABELS[family]} (${system})`,
        FAMILY_FIELDS[family],
        system,
        config[system],
      )
      if (typeof block === 'string') {
        return block
      }
      parsed[system] = block
    }
    if (parsed.enabled && !parsed.inch?.enabled && !parsed.metric?.enabled) {
      return `${FAMILY_LABELS[family]}: turn on inch or metric tools, or turn the family off.`
    }
    settings[family] = parsed
  }
  if (enabledFamilies(settings).length === 0) {
    return 'Turn on at least one tool family.'
  }
  return settings
}
