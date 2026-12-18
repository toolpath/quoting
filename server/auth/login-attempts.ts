import { errorName, log } from '../log'
import { getDb } from '../data/db'

/** How long a sign-in may stay at the identity provider before its callback is refused. */
export const LOGIN_ATTEMPT_LIFETIME = '10 minutes'

/**
 * Sign-ins one client may have waiting at the provider at once. A finished or expired attempt is
 * removed, so this bounds abandoned ones, which are what grows the table.
 */
export const LOGIN_ATTEMPT_RATE_LIMIT = 60

/** Abandoned attempts removed at each new one: enough to keep up, never an unbounded delete. */
const SWEEP_LIMIT = 100

/** What the callback needs to finish a sign-in it started. */
export interface LoginAttempt {
  state: string
  codeVerifier: string
  nonce: string
  returnTo: string
}

/**
 * Removes up to `SWEEP_LIMIT` expired attempts, skipping rows another sign-in is removing.
 * Housekeeping only: a failure is logged, never thrown.
 */
const sweepExpiredAttempts = async (): Promise<void> => {
  try {
    const db = await getDb()
    await db.query(
      `DELETE FROM "auth_login_attempts" WHERE "state" IN (
         SELECT "state" FROM "auth_login_attempts" WHERE "expiresAt" <= now()
         ORDER BY "state" LIMIT ${SWEEP_LIMIT} FOR UPDATE SKIP LOCKED
       )`,
    )
  } catch (error) {
    log.warn('Sweeping expired sign-in attempts failed', { errorName: errorName(error) })
  }
}

/** Keeps a sign-in sent to the identity provider until its callback, by its `state`. */
export const saveLoginAttempt = async (
  attempt: LoginAttempt,
  client: string | null,
): Promise<void> => {
  await sweepExpiredAttempts()
  const db = await getDb()
  await db.query(
    `INSERT INTO "auth_login_attempts" ("state", "codeVerifier", "nonce", "returnTo", "client", "expiresAt")
     VALUES ($1, $2, $3, $4, $5, now() + interval '${LOGIN_ATTEMPT_LIFETIME}')`,
    [attempt.state, attempt.codeVerifier, attempt.nonce, attempt.returnTo, client],
  )
}

/**
 * The attempt `state` names, removed so it can finish only once; null for an unknown, used or
 * expired one.
 */
export const takeLoginAttempt = async (state: string): Promise<LoginAttempt | null> => {
  const db = await getDb()
  const [rows] = await db.query<[Array<LoginAttempt & { live: boolean }>, number]>(
    `DELETE FROM "auth_login_attempts" WHERE "state" = $1
     RETURNING "state", "codeVerifier", "nonce", "returnTo", "expiresAt" > now() AS "live"`,
    [state],
  )
  const row = rows[0]
  if (!row?.live) {
    return null
  }
  const { live: _live, ...attempt } = row
  return attempt
}

/** How many sign-ins `client` has waiting at the provider: started recently and not yet finished. */
export const recentLoginAttempts = async (client: string): Promise<number> => {
  const db = await getDb()
  const rows = await db.query<Array<{ n: string }>>(
    `SELECT count(*) AS "n" FROM "auth_login_attempts"
     WHERE "client" = $1 AND "createdAt" > now() - interval '${LOGIN_ATTEMPT_LIFETIME}'`,
    [client],
  )
  const [row] = rows
  if (row === undefined) {
    throw new Error('count(*) returned no row')
  }
  return Number(row.n)
}
