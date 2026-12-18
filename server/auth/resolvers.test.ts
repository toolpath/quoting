import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as OnlyWorkspaceModule from '../lib/only-workspace'
import type { Principal } from './types'

const mocks = vi.hoisted(() => ({ resolveKeyWorkspace: vi.fn() }))
vi.mock('../lib/only-workspace', async (importOriginal) => ({
  ...(await importOriginal<typeof OnlyWorkspaceModule>()),
  resolveOnlyWorkspaceKey: mocks.resolveKeyWorkspace,
}))

const { singleWorkspaceResolver } = await import('./resolvers')

const WORKSPACE = { id: 'workspace-1' }

const sessionIn = (workspaceId: string) =>
  ({
    kind: 'session',
    session: { id: 'session-1', workspaceId, issuer: 'https://idp', subject: 'u1' },
  }) as unknown as Principal

const OURS = 'toolpath-org-ours'
const THEIRS = 'toolpath-org-theirs'

/**
 * A working key of Toolpath organization `toolpathOrgId`: any working key opens the app's one
 * workspace.
 */
const keyOf = (toolpathOrgId: string | null) => ({
  outcome: 'resolved',
  workspace: WORKSPACE,
  keyStart: 'tp_',
  toolpathOrgId,
})

beforeEach(() => {
  mocks.resolveKeyWorkspace.mockReset()
  mocks.resolveKeyWorkspace.mockResolvedValue(keyOf(OURS))
})

/** Toolpath's answer for each key. */
const keys = (answers: Record<string, unknown>) => {
  mocks.resolveKeyWorkspace.mockImplementation(async (apiKey: string) => answers[apiKey])
}

describe('singleWorkspaceResolver', () => {
  const resolver = singleWorkspaceResolver('tp_configured')

  it('opens the configured workspace for the operator, with the configured key', async () => {
    expect(await resolver.resolve({ kind: 'operator' })).toEqual({
      workspace: WORKSPACE,
      apiKey: 'tp_configured',
    })
    expect(mocks.resolveKeyWorkspace).toHaveBeenCalledWith('tp_configured', { signIn: false })
  })

  it('opens it for a key of the configured key’s Toolpath organization, with the configured key', async () => {
    keys({ tp_configured: keyOf(OURS), tp_mine: keyOf(OURS) })

    expect(await resolver.resolve({ kind: 'bearer', apiKey: 'tp_mine' })).toEqual({
      workspace: WORKSPACE,
      apiKey: 'tp_configured',
    })
  })

  it('forbids a working key of another Toolpath organization', async () => {
    keys({ tp_configured: keyOf(OURS), tp_theirs: keyOf(THEIRS) })

    expect(await resolver.resolve({ kind: 'bearer', apiKey: 'tp_theirs' })).toEqual({
      kind: 'forbidden',
    })
  })

  it('forbids a working key where Toolpath names neither key’s organization', async () => {
    keys({ tp_configured: keyOf(null), tp_unnamed: keyOf(null) })

    expect(await resolver.resolve({ kind: 'bearer', apiKey: 'tp_unnamed' })).toEqual({
      kind: 'forbidden',
    })
  })

  it('passes on Toolpath’s refusal of the request’s own key', async () => {
    keys({ tp_configured: keyOf(OURS), tp_dead: { outcome: 'rejected', status: 'revoked' } })

    expect(await resolver.resolve({ kind: 'bearer', apiKey: 'tp_dead' })).toEqual({
      kind: 'rejected',
      status: 'revoked',
    })
  })

  it('opens it for a session signed in to it', async () => {
    expect(await resolver.resolve(sessionIn(WORKSPACE.id))).toEqual({
      workspace: WORKSPACE,
      apiKey: 'tp_configured',
    })
  })

  it('signs out a session of a workspace the database no longer holds', async () => {
    expect(await resolver.resolve(sessionIn('workspace-old'))).toEqual({ kind: 'signed-out' })
  })

  it.each([{ kind: 'operator' as const }, { kind: 'bearer' as const, apiKey: 'tp_mine' }])(
    'passes on a refusal of the configured key itself, for a $kind request',
    async (principal) => {
      mocks.resolveKeyWorkspace.mockResolvedValue({ outcome: 'unavailable' })

      expect(await resolver.resolve(principal)).toEqual({ kind: 'unavailable' })
    },
  )
})
