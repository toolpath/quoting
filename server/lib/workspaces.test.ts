import type { EntityManager } from 'typeorm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Workspace } from '../data/entities/workspace'
import type { WorkspaceOfKey, ResolveKeyWorkspace } from './workspaces'

const mocks = vi.hoisted(() => ({
  verifyApiKey: vi.fn(),
  ensureDefaultProfiles: vi.fn(),
  seedDfmRuleSets: vi.fn(),
  seedTags: vi.fn(),
  seedDefaultProcess: vi.fn(),
  error: vi.fn(),
}))

vi.mock('./verify-key', () => ({ verifyApiKey: mocks.verifyApiKey }))
vi.mock('./profiles', () => ({
  ensureDefaultProfiles: mocks.ensureDefaultProfiles,
  seedDfmRuleSets: mocks.seedDfmRuleSets,
}))
vi.mock('./processes', () => ({ seedDefaultProcess: mocks.seedDefaultProcess }))
vi.mock('./tags', () => ({ seedTags: mocks.seedTags }))

const { installLogger } = await import('../log')
installLogger({ info: vi.fn(), warn: vi.fn(), error: mocks.error })
const { addWorkspace, resolveKeyWorkspaceBy, seedNewWorkspace } = await import('./workspaces')

const KEY = `tp_${'a'.repeat(64)}`
const TOOLPATH_ORG = '3f2b8c1e-6d4a-4f9b-9c2e-7a1d5e8b0c4f'
const KEY_ID = '9a7e4d2c-1b3f-4e8a-b6c5-0d9f2e7a4b1c'
const WORKSPACE = { id: '00000000-0000-4000-8000-000000000001' } as Workspace
const VALID = {
  valid: true,
  status: 'active',
  orgId: TOOLPATH_ORG,
  keyId: KEY_ID,
  keyPrefix: 'tp_aaaaaaaa',
}

/**
 * Where a key's workspace is looked for: here, always `WORKSPACE`, of the key's own Toolpath
 * organization.
 */
const workspaceOfKey = vi.fn<WorkspaceOfKey>()
let resolveKeyWorkspace: ResolveKeyWorkspace
let update: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  update = vi
    .spyOn(Workspace, 'update')
    .mockResolvedValue({ affected: 1, raw: [], generatedMaps: [] })
  workspaceOfKey.mockImplementation(async (key) => ({
    workspace: WORKSPACE,
    toolpathOrgId: key.identity?.toolpathOrgId ?? null,
  }))
  mocks.verifyApiKey.mockResolvedValue(VALID)
  resolveKeyWorkspace = resolveKeyWorkspaceBy(workspaceOfKey)
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

describe('resolveKeyWorkspaceBy, for a data request', () => {
  it('opens the workspace found for the key, with what Toolpath said of the key', async () => {
    expect(await resolveKeyWorkspace(KEY, { signIn: false })).toEqual({
      outcome: 'resolved',
      workspace: WORKSPACE,
      keyStart: 'tp_aaaaaaaa',
      toolpathOrgId: TOOLPATH_ORG,
    })
    expect(workspaceOfKey).toHaveBeenCalledExactlyOnceWith(
      {
        apiKey: KEY,
        identity: { toolpathOrgId: TOOLPATH_ORG, keyId: KEY_ID },
        keyStart: 'tp_aaaaaaaa',
      },
      { signIn: false },
    )
    expect(update).not.toHaveBeenCalled()
    expect(mocks.ensureDefaultProfiles).not.toHaveBeenCalled()
  })

  it('takes the key’s prefix from the key where Toolpath gave none', async () => {
    mocks.verifyApiKey.mockResolvedValue({ ...VALID, keyPrefix: undefined })

    expect(await resolveKeyWorkspace(KEY, { signIn: false })).toMatchObject({
      keyStart: KEY.slice(0, 11),
    })
  })

  it.each([
    ['no orgId (an older Engine)', { orgId: undefined }],
    ['no keyId (an older Engine)', { keyId: undefined }],
    ['an orgId that is not a uuid', { orgId: 'org-1' }],
    ['a keyId that is not a uuid', { keyId: 'key-1' }],
  ] as const)('takes no identity from a valid key Toolpath gave %s', async (_, identity) => {
    mocks.verifyApiKey.mockResolvedValue({ ...VALID, ...identity })

    await resolveKeyWorkspace(KEY, { signIn: false })

    expect(workspaceOfKey).toHaveBeenCalledWith(expect.objectContaining({ identity: null }), {
      signIn: false,
    })
  })

  it('is unavailable where the key has no workspace and none may be made for it', async () => {
    workspaceOfKey.mockResolvedValue(null)

    expect(await resolveKeyWorkspace(KEY, { signIn: true })).toEqual({ outcome: 'unavailable' })
    expect(update).not.toHaveBeenCalled()
  })

  it.each(['revoked', 'expired', 'invalid'] as const)(
    'rejects a %s key without looking for its workspace',
    async (status) => {
      mocks.verifyApiKey.mockResolvedValue({ valid: false, status })

      expect(await resolveKeyWorkspace(KEY, { signIn: false })).toEqual({
        outcome: 'rejected',
        status,
      })
      expect(workspaceOfKey).not.toHaveBeenCalled()
    },
  )

  it('is unavailable, never a local lookup, when Toolpath cannot be reached', async () => {
    mocks.verifyApiKey.mockRejectedValue(new Error('ECONNREFUSED'))

    expect(await resolveKeyWorkspace(KEY, { signIn: false })).toEqual({ outcome: 'unavailable' })
    expect(workspaceOfKey).not.toHaveBeenCalled()
  })

  describe('logging an outage', () => {
    const OUTAGE_LINE = 'Toolpath key verification unavailable'
    let resolveOnce: ResolveKeyWorkspace

    beforeEach(async () => {
      // A fresh copy of the module, so no other test's outage has started its minute.
      vi.resetModules()
      // The fresh copy logs through a fresh log module, which needs the test logger again.
      const { installLogger: installFresh } = await import('../log')
      installFresh({ info: vi.fn(), warn: vi.fn(), error: mocks.error })
      resolveOnce = (await import('./workspaces')).resolveKeyWorkspaceBy(workspaceOfKey)
      vi.useFakeTimers({ toFake: ['Date'] })
      mocks.verifyApiKey.mockRejectedValue(new TypeError('fetch failed'))
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('logs once a minute, with how many checks failed in between', async () => {
      await resolveOnce(KEY, { signIn: false })
      vi.advanceTimersByTime(15_000)
      await resolveOnce(KEY, { signIn: false })
      await resolveOnce(KEY, { signIn: false })
      vi.advanceTimersByTime(45_000)
      await resolveOnce(KEY, { signIn: false })

      expect(mocks.error.mock.calls).toEqual([
        [OUTAGE_LINE, { errorName: 'TypeError', failedSinceLastLog: 0 }],
        [OUTAGE_LINE, { errorName: 'TypeError', failedSinceLastLog: 2 }],
      ])
    })

    it('counts a later outage from nothing, not with the end of the one before', async () => {
      await resolveOnce(KEY, { signIn: false })
      await resolveOnce(KEY, { signIn: false })
      vi.advanceTimersByTime(10 * 60_000)
      await resolveOnce(KEY, { signIn: false })

      expect(mocks.error.mock.calls.at(-1)).toEqual([
        OUTAGE_LINE,
        { errorName: 'TypeError', failedSinceLastLog: 0 },
      ])
    })
  })
})

describe('resolveKeyWorkspaceBy, for a sign-in', () => {
  it('tells the finder, bumps the workspace’s last sign-in and gives it any default profile it lacks', async () => {
    await resolveKeyWorkspace(KEY, { signIn: true })

    expect(workspaceOfKey).toHaveBeenCalledWith(expect.anything(), { signIn: true })
    expect(update).toHaveBeenCalledWith({ id: WORKSPACE.id }, { lastSeenAt: expect.any(Date) })
    expect(mocks.ensureDefaultProfiles).toHaveBeenCalledExactlyOnceWith(WORKSPACE.id)
    expect(mocks.seedTags).not.toHaveBeenCalled()
  })
})

describe('a new workspace', () => {
  it('is added empty, and answers its id', async () => {
    const query = vi.fn(async () => [{ id: WORKSPACE.id }])
    const manager = { query } as unknown as EntityManager

    expect(await addWorkspace(manager)).toBe(WORKSPACE.id)
    expect(query).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/^INSERT INTO "workspaces"/),
    )
    expect(mocks.seedTags).not.toHaveBeenCalled()
  })

  it('is seeded in its creating transaction: profiles, rules and tags, then its process', async () => {
    const manager = {} as EntityManager

    await seedNewWorkspace(WORKSPACE.id, manager)

    for (const seed of [
      mocks.ensureDefaultProfiles,
      mocks.seedDfmRuleSets,
      mocks.seedTags,
      mocks.seedDefaultProcess,
    ]) {
      expect(seed).toHaveBeenCalledExactlyOnceWith(WORKSPACE.id, manager)
    }
    expect(mocks.seedDefaultProcess.mock.invocationCallOrder[0]).toBeGreaterThan(
      mocks.ensureDefaultProfiles.mock.invocationCallOrder[0]!,
    )
  })
})
