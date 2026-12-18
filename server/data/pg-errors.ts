/** The Postgres error codes a write is told apart by: a unique index, and a foreign key. */
export type ConstraintCode = '23505' | '23503'

/**
 * The constraint a write broke, by name, where the error is a Postgres error of `code`; null for
 * any other error. A driver error carries its constraint's name, which TypeORM copies onto its own.
 */
export const violatedConstraint = (error: unknown, code: ConstraintCode): string | null => {
  const { code: given, constraint } = (
    typeof error === 'object' && error !== null ? error : {}
  ) as {
    code?: unknown
    constraint?: unknown
  }
  return given === code ? (typeof constraint === 'string' ? constraint : '') : null
}
