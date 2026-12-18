import 'reflect-metadata'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

/*
  Sessions and sign-in attempts against a real Postgres with every migration run: a session opens by
  its token and stores only the token's hash; it ends at its idle or absolute end, at sign-out, with
  its workspace, and when the person leaves the workspace; use moves its idle end on, never past its
  absolute end, and at most every few minutes; sign-in removes ended sessions. An attempt is taken
  once, and never once expired.
*/

const { TEST_DATABASE } = vi.hoisted(() => {
  const TEST_DATABASE = 'quoting_auth_sessions_test'
  vi.stubEnv('DATABASE_NAME', TEST_DATABASE)
  vi.stubEnv('DATABASE_URL', '')
  return { TEST_DATABASE }
})

const { AppDataSource } = await import('../data/data-source')
const { withAdmin } = await import('../data/migration-database')
const { createSession, deleteSession, endSessionsOf, findSession, hashToken } =
  await import('./session-store')
const { recentLoginAttempts, saveLoginAttempt, takeLoginAttempt } = await import('./login-attempts')
const { AuthSession } = await import('../data/entities/auth-session')
const { AuthLoginAttempt } = await import('../data/entities/auth-login-attempt')

const dataSource = AppDataSource
let workspaceId: string

const newWorkspace = async (): Promise<string> => {
  const [row] = (await dataSource.query(
    `INSERT INTO "workspaces" ("lastSeenAt") VALUES (now()) RETURNING "id"`,
  )) as Array<{ id: string }>
  return row!.id
}

const identity = () => ({
  workspaceId,
  issuer: 'https://idp.example.com',
  subject: 'user-1',
  email: 'ada@example.com',
  name: 'Ada',
  role: 'admin',
})

/** Moves a session's clock: each value is an SQL expression, such as `now() - interval '1 hour'`. */
const setTimes = (id: string, times: Record<string, string>) =>
  dataSource.query(
    `UPDATE "auth_sessions" SET ${Object.entries(times)
      .map(([column, value]) => `"${column}" = ${value}`)
      .join(', ')} WHERE "id" = $1`,
    [id],
  )

const sessionCount = async (): Promise<number> =>
  Number(
    (
      await dataSource.query<Array<{ n: string }>>(`SELECT count(*) AS "n" FROM "auth_sessions"`)
    )[0]!.n,
  )

beforeAll(async () => {
  // Never the development database: the DataSource the app will use must name the scratch one.
  const { database, url } = AppDataSource.options as { database?: string; url?: string }
  if (url || database !== TEST_DATABASE || AppDataSource.isInitialized) {
    throw new Error('The app is not pointed at the scratch database.')
  }
  await withAdmin(async (admin) => {
    await admin.query(`DROP DATABASE IF EXISTS "${TEST_DATABASE}" WITH (FORCE)`)
    await admin.query(`CREATE DATABASE "${TEST_DATABASE}"`)
  })
  await dataSource.initialize()
  await dataSource.runMigrations()
})

afterAll(async () => {
  if (dataSource.isInitialized) {
    await dataSource.destroy()
  }
  await withAdmin((admin) => admin.query(`DROP DATABASE IF EXISTS "${TEST_DATABASE}" WITH (FORCE)`))
  vi.unstubAllEnvs()
})

beforeEach(async () => {
  await dataSource.query(`DELETE FROM "auth_sessions"`)
  workspaceId = await newWorkspace()
})

describe('sessions, on Postgres', () => {
  it('has entities that read every column the migration made', async () => {
    const { session } = await createSession(identity())
    await saveLoginAttempt({ state: 'entity', codeVerifier: 'v', nonce: 'n', returnTo: '/' }, null)

    expect(await AuthSession.findOneByOrFail({ id: session.id })).toMatchObject(identity())
    expect(await AuthLoginAttempt.findOneByOrFail({ state: 'entity' })).toMatchObject({
      returnTo: '/',
    })
  })

  it('opens a session by its token, storing only the token’s hash', async () => {
    const { token, session } = await createSession(identity())

    expect(await findSession(token)).toEqual(session)
    expect(session).toMatchObject(identity())
    expect(session).not.toHaveProperty('tokenHash')
    const [row] = (await dataSource.query(`SELECT "tokenHash" FROM "auth_sessions"`)) as Array<{
      tokenHash: string
    }>
    expect(row!.tokenHash).toBe(hashToken(token))
    expect(row!.tokenHash).not.toContain(token)
  })

  it('lasts a day at most and eight hours unused', async () => {
    const { session } = await createSession(identity())
    const hours = (from: Date, to: Date) => (to.getTime() - from.getTime()) / 3_600_000

    expect(hours(session.createdAt, session.expiresAt)).toBeCloseTo(24, 3)
    expect(hours(session.createdAt, session.idleExpiresAt)).toBeCloseTo(8, 3)
  })

  it('opens nothing for an unknown token', async () => {
    await createSession(identity())

    expect(await findSession('not-a-token')).toBeNull()
  })

  it('ends when unused past its idle end', async () => {
    const { token, session } = await createSession(identity())
    await setTimes(session.id, { idleExpiresAt: `now() - interval '1 second'` })

    expect(await findSession(token)).toBeNull()
  })

  it('never lets its idle end pass its absolute end', async () => {
    const { session } = await createSession(identity())

    await expect(
      setTimes(session.id, { idleExpiresAt: `"expiresAt" + interval '1 second'` }),
    ).rejects.toThrow(/CHK_auth_sessions_idle_within_lifetime/)
  })

  it('moves its idle end on when used after a few minutes', async () => {
    const { token, session } = await createSession(identity())
    await setTimes(session.id, {
      lastSeenAt: `now() - interval '10 minutes'`,
      idleExpiresAt: `now() + interval '1 hour'`,
    })

    const found = await findSession(token)

    expect(found!.lastSeenAt.getTime()).toBeGreaterThan(session.lastSeenAt.getTime() - 1)
    expect(found!.idleExpiresAt.getTime()).toBeCloseTo(session.idleExpiresAt.getTime(), -4)
  })

  it('never moves its idle end past its absolute end', async () => {
    const { token, session } = await createSession(identity())
    await setTimes(session.id, {
      lastSeenAt: `now() - interval '10 minutes'`,
      expiresAt: `now() + interval '1 hour'`,
      idleExpiresAt: `now() + interval '30 minutes'`,
    })

    const found = await findSession(token)

    expect(found!.idleExpiresAt).toEqual(found!.expiresAt)
  })

  it('writes nothing when used again within a few minutes', async () => {
    const { token, session } = await createSession(identity())
    await setTimes(session.id, {
      lastSeenAt: `now() - interval '1 minute'`,
      idleExpiresAt: `now() + interval '1 hour'`,
    })
    const [before] = (await dataSource.query(
      `SELECT "lastSeenAt", "idleExpiresAt" FROM "auth_sessions"`,
    )) as Array<{ lastSeenAt: Date; idleExpiresAt: Date }>

    const found = await findSession(token)

    expect(found!.lastSeenAt).toEqual(before!.lastSeenAt)
    expect(found!.idleExpiresAt).toEqual(before!.idleExpiresAt)
  })

  it('does not count a check that is not a use, such as an open page’s keepalive', async () => {
    const { token, session } = await createSession(identity())
    await setTimes(session.id, {
      lastSeenAt: `now() - interval '10 minutes'`,
      idleExpiresAt: `now() + interval '1 hour'`,
    })
    const [before] = (await dataSource.query(
      `SELECT "lastSeenAt", "idleExpiresAt" FROM "auth_sessions"`,
    )) as Array<{ lastSeenAt: Date; idleExpiresAt: Date }>

    const found = await findSession(token, { touch: false })

    expect(found!.id).toBe(session.id)
    expect(found!.lastSeenAt).toEqual(before!.lastSeenAt)
    expect(found!.idleExpiresAt).toEqual(before!.idleExpiresAt)
  })

  it('opens nothing for a check once the session is unused past its idle end', async () => {
    const { token, session } = await createSession(identity())
    await setTimes(session.id, { idleExpiresAt: `now() - interval '1 second'` })

    expect(await findSession(token, { touch: false })).toBeNull()
  })

  it('ends at sign-out', async () => {
    const { token } = await createSession(identity())

    await deleteSession(token)

    expect(await findSession(token)).toBeNull()
    expect(await sessionCount()).toBe(0)
  })

  it('ends with its workspace', async () => {
    const { token } = await createSession(identity())

    await dataSource.query(`DELETE FROM "workspaces" WHERE "id" = $1`, [workspaceId])

    expect(await findSession(token)).toBeNull()
    expect(await sessionCount()).toBe(0)
  })

  it('holds each token hash once', async () => {
    const { token } = await createSession(identity())

    await expect(
      dataSource.query(
        `INSERT INTO "auth_sessions" ("tokenHash", "workspaceId", "issuer", "subject", "idleExpiresAt", "expiresAt")
         VALUES ($1, $2, 'i', 's', now(), now())`,
        [hashToken(token), workspaceId],
      ),
    ).rejects.toThrow(/UQ_auth_sessions_tokenHash/)
  })

  it('ends every session a person holds in one workspace, and nobody else’s', async () => {
    const first = await createSession(identity())
    const second = await createSession(identity())
    const otherWorkspace = await createSession({ ...identity(), workspaceId: await newWorkspace() })
    const someoneElse = await createSession({ ...identity(), subject: 'user-2' })
    const otherProvider = await createSession({ ...identity(), issuer: 'https://other.example' })

    const ended = await endSessionsOf({
      issuer: 'https://idp.example.com',
      subject: 'user-1',
      workspaceId,
    })

    expect(ended).toBe(2)
    expect(await findSession(first.token)).toBeNull()
    expect(await findSession(second.token)).toBeNull()
    expect(await findSession(otherWorkspace.token)).not.toBeNull()
    expect(await findSession(someoneElse.token)).not.toBeNull()
    expect(await findSession(otherProvider.token)).not.toBeNull()
  })

  it('removes ended sessions at the next sign-in, and leaves live ones', async () => {
    const ended = await createSession(identity())
    const live = await createSession(identity())
    await setTimes(ended.session.id, { idleExpiresAt: `now() - interval '1 second'` })

    await createSession(identity())

    expect(await sessionCount()).toBe(2)
    expect(await findSession(live.token)).not.toBeNull()
  })
})

describe('sign-in attempts, on Postgres', () => {
  const attempt = (state: string) => ({
    state,
    codeVerifier: `verifier-${state}`,
    nonce: `nonce-${state}`,
    returnTo: '/quotes',
  })

  it('gives an attempt back once', async () => {
    await saveLoginAttempt(attempt('s1'), '203.0.113.7')

    expect(await takeLoginAttempt('s1')).toEqual(attempt('s1'))
    expect(await takeLoginAttempt('s1')).toBeNull()
  })

  it('gives nothing for an unknown state', async () => {
    expect(await takeLoginAttempt('never-sent')).toBeNull()
  })

  it('refuses an expired attempt, and removes it', async () => {
    await saveLoginAttempt(attempt('s2'), null)
    await dataSource.query(
      `UPDATE "auth_login_attempts" SET "expiresAt" = now() - interval '1 second' WHERE "state" = 's2'`,
    )

    expect(await takeLoginAttempt('s2')).toBeNull()
    expect(
      await dataSource.query(`SELECT 1 FROM "auth_login_attempts" WHERE "state" = 's2'`),
    ).toEqual([])
  })

  it('removes expired attempts when another one starts', async () => {
    await saveLoginAttempt(attempt('s3'), null)
    await dataSource.query(
      `UPDATE "auth_login_attempts" SET "expiresAt" = now() - interval '1 second' WHERE "state" = 's3'`,
    )

    await saveLoginAttempt(attempt('s4'), null)

    expect(
      await dataSource.query(
        `SELECT "state" FROM "auth_login_attempts" WHERE "state" IN ('s3', 's4')`,
      ),
    ).toEqual([{ state: 's4' }])
  })

  it('counts the sign-ins one client has waiting at the provider', async () => {
    await saveLoginAttempt(attempt('c1'), '198.51.100.1')
    await saveLoginAttempt(attempt('c2'), '198.51.100.1')
    await saveLoginAttempt(attempt('c3'), '198.51.100.2')
    await takeLoginAttempt('c2')
    await dataSource.query(
      `UPDATE "auth_login_attempts" SET "createdAt" = now() - interval '11 minutes' WHERE "state" = 'c1'`,
    )

    expect(await recentLoginAttempts('198.51.100.1')).toBe(0)
    expect(await recentLoginAttempts('198.51.100.2')).toBe(1)
  })
})
