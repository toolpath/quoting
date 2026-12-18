import type { InputField } from '../../src/plan/plan-draft'

/** Why a body was refused: a code, the sentence the route answers with, and the input it is about. */
export interface Refusal {
  refused: string
  message: string
  field?: InputField
}

export const refuse = (refused: string, message: string, field?: InputField): Refusal => ({
  refused,
  message,
  ...(field ? { field } : {}),
})

export const isRefusal = (value: unknown): value is Refusal =>
  typeof value === 'object' && value !== null && 'refused' in value
