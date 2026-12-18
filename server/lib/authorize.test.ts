import type { Context } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as OnlyWorkspace from './only-workspace'

const mocks = vi.hoisted(() => ({
  resolveKeyWorkspace: vi.fn(),
  findSession: vi.fn(),
  deleteSession: vi.fn(),
}))
vi.mock('./only-workspace', async (importOriginal) => ({
  ...(await importOriginal<typeof OnlyWorkspace>()),
  resolveOnlyWorkspaceKey: mocks.resolveKeyWorkspace,
}))
vi.mock('../auth/session-store', () => ({
  findSession: mocks.findSession,
  deleteSession: mocks.deleteSession,
}))

const WORKSPACE = { id: 'workspace-1' }

/** A session of somebody the app's allowlist (`OIDC` below) lets in, in the one workspace. */
const sessionIn = (workspaceId: string, email = 'ada@example.com') => ({
  id: 's1',
  workspaceId,
  issuer: 'https://idp.example.com',
  subject: 'u1',
  email,
  name: null,
  role: null,
})

/** Just enough of a request: its `Authorization` header, and any cookie, read by GET. */
const requestWith = (authorization?: string, cookie?: string): Context =>
  ({
    req: {
      method: 'GET',
      url: 'http://localhost:3000/api/quotes',
      header: (name: string) => (name.toLowerCase() === 'cookie' ? cookie : authorization),
      raw: { headers: new Headers(cookie ? { cookie } : {}) },
    },
  }) as unknown as Context

const { installAuth } = await import('../auth')
const { noSignIn, oidcSignIn } = await import('../auth/setup')
const { singleWorkspace } = await import('../auth/single-workspace')
const { workspaceForRequest } = await import('./authorize')

const OIDC = oidcSignIn({
  appUrl: 'https://quotes.example.com',
  issuer: 'https://idp.example.com',
  clientId: 'quoting',
  clientSecret: 'secret',
  allowedDomains: ['example.com'],
})

/** `workspaceForRequest` as a server built with this configured key has it. */
const startedWith = (configuredApiKey: string, mode: 'none' | 'oidc' = 'none') => {
  installAuth({
    access: singleWorkspace(configuredApiKey),
    signIn: mode === 'oidc' ? OIDC : noSignIn(),
  })
  return workspaceForRequest
}

beforeEach(() => {
  mocks.resolveKeyWorkspace.mockReset()
  mocks.resolveKeyWorkspace.mockResolvedValue({
    outcome: 'resolved',
    workspace: WORKSPACE,
    keyStart: 'tp_a',
    toolpathOrgId: 'toolpath-org-ours',
  })
})

describe('workspaceForRequest, single-workspace', () => {
  it('uses the configured key, whatever the request sends', async () => {
    const workspaceForRequest = startedWith('tp_configured')

    expect(await workspaceForRequest(requestWith('Bearer tp_other'))).toEqual({
      workspace: WORKSPACE,
      apiKey: 'tp_configured',
    })
    expect(mocks.resolveKeyWorkspace).toHaveBeenCalledWith('tp_configured', { signIn: false })
  })

  it('opens the configured workspace for a request that sends nothing', async () => {
    const workspaceForRequest = startedWith('tp_configured')

    expect(await workspaceForRequest(requestWith())).toEqual({
      workspace: WORKSPACE,
      apiKey: 'tp_configured',
    })
  })
})

describe('workspaceForRequest, single-workspace with OIDC', () => {
  beforeEach(() => {
    mocks.findSession.mockReset()
    mocks.deleteSession.mockReset()
  })

  it('opens the configured workspace for a browser signed in to it', async () => {
    const workspaceForRequest = startedWith('tp_configured', 'oidc')
    mocks.findSession.mockResolvedValue(sessionIn(WORKSPACE.id))

    expect(await workspaceForRequest(requestWith(undefined, '__Host-quoting_session=tok'))).toEqual(
      {
        workspace: WORKSPACE,
        apiKey: 'tp_configured',
      },
    )
    expect(mocks.findSession).toHaveBeenCalledWith('tok', { touch: true })
  })

  it('is null for a session of somebody the allowlist no longer lets in, and ends it', async () => {
    const workspaceForRequest = startedWith('tp_configured', 'oidc')
    mocks.findSession.mockResolvedValue(sessionIn(WORKSPACE.id, 'ada@elsewhere.example'))

    expect(
      await workspaceForRequest(requestWith(undefined, '__Host-quoting_session=tok')),
    ).toBeNull()
    expect(mocks.deleteSession).toHaveBeenCalledWith('tok')
  })

  it('is null for a request with neither a session nor a key: whoever reaches it is not let in', async () => {
    const workspaceForRequest = startedWith('tp_configured', 'oidc')

    expect(await workspaceForRequest(requestWith())).toBeNull()
    expect(await workspaceForRequest(requestWith('Basic abc'))).toBeNull()
    expect(await workspaceForRequest(requestWith('Bearer   '))).toBeNull()
    expect(mocks.resolveKeyWorkspace).not.toHaveBeenCalled()
  })

  it('is null for a session of another workspace, so it signs in again', async () => {
    const workspaceForRequest = startedWith('tp_configured', 'oidc')
    mocks.findSession.mockResolvedValue(sessionIn('workspace-old'))

    expect(
      await workspaceForRequest(requestWith(undefined, '__Host-quoting_session=tok')),
    ).toBeNull()
  })

  it('throws ForeignKey for a working key of another Toolpath organization', async () => {
    const workspaceForRequest = startedWith('tp_configured', 'oidc')
    mocks.resolveKeyWorkspace.mockImplementation(async (apiKey: string) => ({
      outcome: 'resolved',
      workspace: WORKSPACE,
      keyStart: 'tp_',
      toolpathOrgId: apiKey === 'tp_configured' ? 'toolpath-org-ours' : 'toolpath-org-theirs',
    }))

    await expect(workspaceForRequest(requestWith('Bearer tp_theirs'))).rejects.toMatchObject({
      name: 'ForeignKey',
    })
  })

  it('throws, with the key’s status, for a key Toolpath rejects', async () => {
    const workspaceForRequest = startedWith('tp_configured', 'oidc')
    mocks.resolveKeyWorkspace.mockResolvedValue({ outcome: 'rejected', status: 'revoked' })

    await expect(workspaceForRequest(requestWith('Bearer tp_dead'))).rejects.toMatchObject({
      name: 'KeyRejected',
      status: 'revoked',
    })
  })

  it('throws where Toolpath could not check the key', async () => {
    const workspaceForRequest = startedWith('tp_configured', 'oidc')
    mocks.resolveKeyWorkspace.mockResolvedValue({ outcome: 'unavailable' })

    await expect(workspaceForRequest(requestWith('Bearer tp_live'))).rejects.toMatchObject({
      name: 'VerificationUnavailable',
    })
  })
})

describe('workspaceForRequest, before the server is built', () => {
  it('throws rather than letting a request in with no sign-in set up', async () => {
    vi.resetModules()
    const fresh = await import('./authorize')

    await expect(fresh.workspaceForRequest(requestWith('Bearer tp_live'))).rejects.toThrow(
      /createQuotingServer/,
    )
  })
})
