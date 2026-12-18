import { createHash, randomBytes } from 'node:crypto'
import { errorName, log } from '../log'
import { getDb } from '../data/db'

/** How long a sign-in lasts at most, and unused. Postgres intervals: every clock read is the database's. */
export const SESSION_LIFETIME = '24 hours'
export const SESSION_IDLE_TIMEOUT = '8 hours'

/** How often a session in use is stamped, so a busy session is not a write per request. */
export const SESSION_TOUCH_INTERVAL = '5 minutes'

/** Ended sessions removed at each sign-in: enough to keep up, never an unbounded delete. */
const SWEEP_LIMIT = 100

/** Who signed in, and the workspace the sign-in admitted them to. */
export interface SessionIdentity {
  workspaceId: string
  issuer: string
  subject: string
  email: string | null
  name: string | null
  role: string | null
}

/** A live session. It never carries its token or the token's hash. */
export interface Session extends SessionIdentity {
  id: string
  createdAt: Date
  lastSeenAt: Date
  idleExpiresAt: Date
  expiresAt: Date
}

type SessionRow = Session & { tokenHash: string }

/** 32 random bytes, base64url: the only thing the cookie holds. */
export const newToken = (): string => randomBytes(32).toString('base64url')

export const hashToken = (token: string): string =>
  createHash('sha256').update(token).digest('base64url')

const sessionOf = ({ tokenHash: _tokenHash, ...session }: SessionRow): Session => session

/**
 * Removes up to `SWEEP_LIMIT` ended sessions. Rows another sign-in is already removing are skipped,
 * so two at once never wait on each other. Housekeeping only: a failure is logged, never thrown.
 */
const sweepEndedSessions = async (): Promise<void> => {
  try {
    const db = await getDb()
    await db.query(
      `DELETE FROM "auth_sessions" WHERE "id" IN (
         SELECT "id" FROM "auth_sessions" WHERE "idleExpiresAt" <= now()
         ORDER BY "id" LIMIT ${SWEEP_LIMIT} FOR UPDATE SKIP LOCKED
       )`,
    )
  } catch (error) {
    log.warn('Sweeping ended sessions failed', { errorName: errorName(error) })
  }
}

/** Starts a session for `identity`. The token goes in the cookie; only its hash is stored. */
export const createSession = async (
  identity: SessionIdentity,
): Promise<{ token: string; session: Session }> => {
  await sweepEndedSessions()
  const db = await getDb()
  const token = newToken()
  const [row] = await db.query<Array<SessionRow>>(
    `INSERT INTO "auth_sessions"
       ("tokenHash", "workspaceId", "issuer", "subject", "email", "name", "role", "idleExpiresAt", "expiresAt")
     VALUES ($1, $2, $3, $4, $5, $6, $7,
       now() + interval '${SESSION_IDLE_TIMEOUT}', now() + interval '${SESSION_LIFETIME}')
     RETURNING *`,
    [
      hashToken(token),
      identity.workspaceId,
      identity.issuer,
      identity.subject,
      identity.email,
      identity.name,
      identity.role,
    ],
  )
  if (row === undefined) {
    throw new Error('INSERT ... RETURNING returned no session row')
  }
  return { token, session: sessionOf(row) }
}

const stampUse = async (id: string): Promise<SessionRow | undefined> => {
  const db = await getDb()
  const [rows] = await db.query<[Array<SessionRow>, number]>(
    `UPDATE "auth_sessions"
     SET "lastSeenAt" = now(),
         "idleExpiresAt" = LEAST(now() + interval '${SESSION_IDLE_TIMEOUT}', "expiresAt")
     WHERE "id" = $1 AND "idleExpiresAt" > now() AND "expiresAt" > now()
     RETURNING *`,
    [id],
  )
  return rows[0]
}

/**
 * Whether a lookup counts as using the session. A request counts; a check of a request already
 * admitted, such as an open page's keepalive, does not, so an idle tab still ends when it should.
 */
export interface SessionLookup {
  touch: boolean
}

/**
 * The live session the token opens, or null for an unknown or ended one. A session used after
 * `SESSION_TOUCH_INTERVAL` is stamped, which moves its idle end on, never past its absolute end.
 */
export const findSession = async (
  token: string,
  { touch }: SessionLookup = { touch: true },
): Promise<Session | null> => {
  const db = await getDb()
  const [row] = await db.query<Array<SessionRow & { stale: boolean }>>(
    `SELECT *, "lastSeenAt" < now() - interval '${SESSION_TOUCH_INTERVAL}' AS "stale"
     FROM "auth_sessions"
     WHERE "tokenHash" = $1 AND "idleExpiresAt" > now() AND "expiresAt" > now()`,
    [hashToken(token)],
  )
  if (!row) {
    return null
  }
  const { stale, ...live } = row
  if (!stale || !touch) {
    return sessionOf(live)
  }
  const stamped = await stampUse(live.id)
  return stamped ? sessionOf(stamped) : null
}

/** Ends the session the token opens, if any: signing out. */
export const deleteSession = async (token: string): Promise<void> => {
  const db = await getDb()
  await db.query(`DELETE FROM "auth_sessions" WHERE "tokenHash" = $1`, [hashToken(token)])
}

/** A person, as their provider names them, in one workspace. */
export interface SessionOwner {
  issuer: string
  subject: string
  workspaceId: string
}

/**
 * Ends every session `subject` holds in `workspaceId`, as when they have left that organization.
 * Answers how many ended.
 */
export const endSessionsOf = async ({
  issuer,
  subject,
  workspaceId,
}: SessionOwner): Promise<number> => {
  const db = await getDb()
  // A DELETE answers its rows and how many it removed.
  const [, ended] = await db.query<[unknown, number]>(
    `DELETE FROM "auth_sessions" WHERE "issuer" = $1 AND "subject" = $2 AND "workspaceId" = $3`,
    [issuer, subject, workspaceId],
  )
  return ended
}
