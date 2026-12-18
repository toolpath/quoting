import 'reflect-metadata'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { KeyVerification } from './verify-key'
import type * as VerifyKeyModule from './verify-key'
import type * as ProcessesModule from './processes'

/*
  The one workspace of an app that serves one organization, against a real Postgres with every
  migration run, Toolpath stubbed: the first requests make it once and seed it once; whichever
  working key the app is configured with opens it; and a database that holds more than one workspace
  is refused.
*/

/*
  The app's own DataSource, pointed at a scratch database before anything reads the configuration:
  seeding reaches the database through `db.ts`'s own `getDb`, which a mock of the module cannot
  redirect.
*/
const { TEST_DATABASE, state } = vi.hoisted(() => {
  const TEST_DATABASE = 'quoting_only_workspace_test'
  vi.stubEnv('DATABASE_NAME', TEST_DATABASE)
  vi.stubEnv('DATABASE_URL', '')
  /** What Toolpath says of each key. */
  return { TEST_DATABASE, state: { keys: new Map<string, KeyVerification>() } }
})
vi.mock('./verify-key', async (importOriginal) => ({
  ...(await importOriginal<typeof VerifyKeyModule>()),
  verifyApiKey: async (apiKey: string) =>
    state.keys.get(apiKey) ?? { valid: false, status: 'invalid' },
}))
vi.mock('./processes', async (importOriginal) => {
  const actual = await importOriginal<typeof ProcessesModule>()
  return { ...actual, seedDefaultProcess: vi.fn(actual.seedDefaultProcess) }
})

const { AppDataSource } = await import('../data/data-source')
const { withAdmin } = await import('../data/migration-database')
const { refuseSeveralWorkspaces, resolveOnlyWorkspaceKey, SeveralWorkspaces } =
  await import('./only-workspace')
const { seedDefaultProcess } = await import('./processes')

const dataSource = AppDataSource

/** A working key of Toolpath organization `toolpathOrgId`. */
const keyOf = (toolpathOrgId: string): string => {
  const apiKey = `tp_${randomUUID().replaceAll('-', '')}`
  state.keys.set(apiKey, {
    valid: true,
    status: 'active',
    orgId: toolpathOrgId,
    keyId: randomUUID(),
    keyPrefix: 'tp_',
  })
  return apiKey
}

const workspaceIds = async (): Promise<Array<string>> =>
  (await dataSource.query<Array<{ id: string }>>(`SELECT "id" FROM "workspaces"`)).map(
    ({ id }) => id,
  )

const addWorkspaceRow = async (): Promise<void> => {
  await dataSource.query(`INSERT INTO "workspaces" ("lastSeenAt") VALUES (now())`)
}

const resolvedId = (result: Awaited<ReturnType<typeof resolveOnlyWorkspaceKey>>): string =>
  result.outcome === 'resolved' ? result.workspace.id : `not resolved: ${result.outcome}`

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
  // The whole chain, in the order it deploys.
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
  await dataSource.query(`DELETE FROM "workspaces"`)
  vi.mocked(seedDefaultProcess).mockClear()
})

describe('the one workspace of an app that serves one, on Postgres', () => {
  it('starts on a database with no workspace yet', async () => {
    await expect(refuseSeveralWorkspaces()).resolves.toBeUndefined()
  })

  it('makes one workspace for the first requests at once, and seeds it once', async () => {
    const apiKey = keyOf(randomUUID())

    const results = await Promise.all([
      resolveOnlyWorkspaceKey(apiKey, { signIn: false }),
      resolveOnlyWorkspaceKey(apiKey, { signIn: true }),
      resolveOnlyWorkspaceKey(apiKey, { signIn: false }),
    ])

    const [workspaceId] = await workspaceIds()
    expect(await workspaceIds()).toEqual([workspaceId])
    expect(results.map(resolvedId)).toEqual([workspaceId, workspaceId, workspaceId])
    expect(seedDefaultProcess).toHaveBeenCalledExactlyOnceWith(workspaceId, expect.anything())
    expect(
      await dataSource.query(`SELECT "name" FROM "processes" WHERE "workspaceId" = $1`, [
        workspaceId,
      ]),
    ).toEqual([{ name: 'Default' }])
  })

  it('opens the same workspace for a key of another Toolpath organization, and says whose key it is', async () => {
    const first = randomUUID()
    const second = randomUUID()
    const workspaceId = resolvedId(await resolveOnlyWorkspaceKey(keyOf(first), { signIn: false }))

    expect(await resolveOnlyWorkspaceKey(keyOf(second), { signIn: false })).toMatchObject({
      outcome: 'resolved',
      workspace: { id: workspaceId },
      toolpathOrgId: second,
    })
    expect(await workspaceIds()).toEqual([workspaceId])
    expect(seedDefaultProcess).toHaveBeenCalledTimes(1)
  })

  it('makes no workspace for a key Toolpath rejects', async () => {
    expect(await resolveOnlyWorkspaceKey('tp_unknown', { signIn: true })).toEqual({
      outcome: 'rejected',
      status: 'invalid',
    })
    expect(await workspaceIds()).toEqual([])
  })

  it('makes no workspace when seeding it fails, and makes it whole on the next request', async () => {
    const apiKey = keyOf(randomUUID())
    vi.mocked(seedDefaultProcess).mockRejectedValueOnce(new Error('connection reset'))

    await expect(resolveOnlyWorkspaceKey(apiKey, { signIn: false })).rejects.toThrow(
      'connection reset',
    )
    expect(await workspaceIds()).toEqual([])

    const workspaceId = resolvedId(await resolveOnlyWorkspaceKey(apiKey, { signIn: false }))
    expect(await workspaceIds()).toEqual([workspaceId])
  })

  it('refuses a database that holds more than one workspace, to start on or to open', async () => {
    await addWorkspaceRow()
    await expect(refuseSeveralWorkspaces()).resolves.toBeUndefined()
    await addWorkspaceRow()
    const before = await workspaceIds()

    await expect(refuseSeveralWorkspaces()).rejects.toBeInstanceOf(SeveralWorkspaces)
    await expect(resolveOnlyWorkspaceKey(keyOf(randomUUID()), { signIn: true })).rejects.toThrow(
      /more than one workspace.*DATABASE_NAME/,
    )
    expect((await workspaceIds()).sort()).toEqual(before.sort())
  })
})
