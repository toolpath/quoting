import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { registerTemplates } from './templates'

const mocks = vi.hoisted(() => ({ workspaceForRequest: vi.fn() }))
vi.mock('../lib/authorize', () => ({ workspaceForRequest: mocks.workspaceForRequest }))

const app = () => {
  const api = new Hono()
  registerTemplates(api)
  return api
}

const workspace = {
  id: '00000000-0000-4000-8000-000000000001',
  senderEmail: 'quotes@example.com',
  logoMime: 'image/png',
  logoBytes: undefined,
  save: vi.fn(),
}

beforeEach(() => {
  vi.resetAllMocks()
  workspace.logoMime = 'image/png'
  workspace.logoBytes = undefined
  mocks.workspaceForRequest.mockResolvedValue({ workspace, apiKey: 'key' })
})

describe('template brand', () => {
  it('reports logo presence from metadata when the byte column is not selected', async () => {
    const response = await app().request('/api/templates/brand')
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ hasLogo: true, logoMime: 'image/png' })
  })

  it('rejects a file containing only a PNG signature', async () => {
    const form = new FormData()
    form.set(
      'logo',
      new File([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], 'logo.png', {
        type: 'image/png',
      }),
    )
    const response = await app().request('/api/templates/brand/logo', {
      method: 'PUT',
      body: form,
    })
    expect(response.status).toBe(400)
    expect(workspace.save).not.toHaveBeenCalled()
  })
})
