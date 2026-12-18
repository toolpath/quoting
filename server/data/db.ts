import 'reflect-metadata'
import type {
  DataSource,
  EntityManager,
  EntityTarget,
  FindOptionsWhere,
  ObjectLiteral,
  QueryDeepPartialEntity,
} from 'typeorm'
import { AppDataSource } from './data-source'

let ready: Promise<unknown> | null = null

/**
 * Initialize the DataSource once, then reuse it across requests.
 *
 * The `isInitialized` check is not redundant with the memo. In development Vite re-executes
 * this module on a hot update while `typeorm` stays externalized in Node's module cache, so
 * `ready` resets to null with the connection still live — and `initialize()` on a live
 * DataSource throws. A failed start is forgotten, so the next request connects again once the
 * database is back.
 */
export const getDb = async (): Promise<DataSource> => {
  if (AppDataSource.isInitialized) {
    return AppDataSource
  }
  ready ??= AppDataSource.initialize().catch((error: unknown) => {
    ready = null
    throw error
  })
  await ready
  return AppDataSource
}

/**
 * Insert `values` unless a row already matches `where` — how a workspace is seeded with a default
 * it has none of, without re-creating one it deleted in favour of its own.
 *
 * Safe to race: two callers can both find nothing, but the second insert trips a unique index and
 * is ignored (`ON CONFLICT DO NOTHING`, which partial indexes guard too) rather than failing. Run in
 * `manager`'s transaction where one is given.
 */
export const insertUnlessAny = async <T extends ObjectLiteral>(
  entity: EntityTarget<T>,
  where: FindOptionsWhere<T>,
  values: QueryDeepPartialEntity<T>,
  manager?: EntityManager,
): Promise<void> => {
  const run = manager ?? (await getDb()).manager
  if (await run.existsBy(entity, where)) {
    return
  }
  await run.createQueryBuilder().insert().into(entity).values(values).orIgnore().execute()
}

/** A refusal on its way out of a `refusingTransaction`, with the call it belongs to. */
class Refused<R> extends Error {
  readonly refusal: R
  readonly owner: object
  constructor(refusal: R, owner: object) {
    super('transaction refused')
    this.refusal = refusal
    this.owner = owner
  }
}

/**
 * Run `work` in a transaction of `db` that it can refuse: `refuse(refusal)` rolls back everything
 * written so far and answers the refusal, where returning would commit. Any other throw rolls back
 * and propagates as usual. Each call's refusals are its own, so a nested one is never caught here.
 */
export const refusingTransaction = async <T, R>(
  db: Pick<DataSource, 'transaction'>,
  work: (manager: EntityManager, refuse: (refusal: R) => never) => Promise<T>,
): Promise<T | R> => {
  const owner = {}
  const refuse = (refusal: R): never => {
    throw new Refused(refusal, owner)
  }
  const isOwnRefusal = (error: unknown): error is Refused<R> =>
    error instanceof Refused && error.owner === owner
  try {
    return await db.transaction((manager) => work(manager, refuse))
  } catch (error) {
    if (isOwnRefusal(error)) {
      return error.refusal
    }
    throw error
  }
}

export { AppDataSource }
