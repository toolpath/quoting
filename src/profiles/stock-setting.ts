import { type AutomaticStock, defaultStock } from '@toolpath/quoting/inputs'
import type { Units } from '@toolpath/quoting/units'

/** The number a stock setting holds at a key, if it holds one there. */
const numberAt = (settings: object, key: string): number | undefined => {
  const value: unknown = Object.getOwnPropertyDescriptor(settings, key)?.value
  return typeof value === 'number' ? value : undefined
}

/**
 * A stock setting's figure by key: as set, else its mode's default. Every key a diagram or field
 * asks for is one of its mode's, so zero is only a last resort that is never reached.
 */
export const stockSetting = (settings: AutomaticStock, units: Units, key: string): number =>
  numberAt(settings, key) ?? numberAt(defaultStock(settings.mode, units), key) ?? 0
