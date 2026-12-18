/**
 * Reading a number typed over one of the page's figures (§ Throughout): `$`, `,`, `%` and spaces
 * are removed first; an empty field clears the value; text that isn't a number changes nothing.
 */
export type TypedNumber =
  | { kind: 'number'; value: number }
  | { kind: 'cleared' }
  | { kind: 'invalid' }

export const readTypedNumber = (text: string): TypedNumber => {
  const clean = text.replace(/[$,%\s]/g, '')
  if (clean === '') {
    return { kind: 'cleared' }
  }
  const value = Number(clean)
  return Number.isFinite(value) ? { kind: 'number', value } : { kind: 'invalid' }
}
