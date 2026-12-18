import { Hono, type Context } from 'hono'
import { describe, expect, it, vi } from 'vitest'
import { ForeignKey, KeyRejected, VerificationUnavailable } from '../lib/verify-key'
import { leadTimeFrom, workspaceGuard, pathId } from './http'
import { log } from '../log'

const mocks = vi.hoisted(() => ({ workspaceForRequest: vi.fn() }))
vi.mock('../lib/authorize', () => ({ workspaceForRequest: mocks.workspaceForRequest }))

/** Just enough of a request for the helper: the `:id` the route matched. */
const context = (id: string | undefined): Context =>
  ({ req: { param: () => id } }) as unknown as Context

describe('the id a path names', () => {
  it('is that id when the path names one', () => {
    const id = '0f2c1f0e-1111-4222-8333-444455556666'
    expect(pathId(context(id))).toBe(id)
  })

  it('is an id nothing can hold when the path names something that is not one', () => {
    // `/quotes/garbage` is a page that does not exist. Passed through, it reaches a `uuid` column
    // and Postgres raises `invalid input syntax` rather than answering "no rows" — which left the
    // route as an unhandled 500 and the browser saying "Something went wrong" over a typo.
    const missing = '00000000-0000-0000-0000-000000000000'
    expect(pathId(context('garbage'))).toBe(missing)
    expect(pathId(context(''))).toBe(missing)
    expect(pathId(context(undefined))).toBe(missing)
    // Close, but not a uuid: too short, and a character that is not hex.
    expect(pathId(context('0f2c1f0e-1111-4222-8333-4444555566'))).toBe(missing)
    expect(pathId(context('0f2c1f0e-1111-4222-8333-44445555666z'))).toBe(missing)
  })

  it('takes a uuid however it was capitalised, which is the same id to Postgres', () => {
    expect(pathId(context('0F2C1F0E-1111-4222-8333-444455556666'))).toBe(
      '0F2C1F0E-1111-4222-8333-444455556666',
    )
  })
})

describe('a lead time from a body', () => {
  it('is the offer when it holds together', () => {
    expect(
      leadTimeFrom({ businessDays: 15, expedite: [{ daysFaster: 3, markupPercent: 20 }] }),
    ).toEqual({ businessDays: 15, expedite: [{ daysFaster: 3, markupPercent: 20 }] })
  })

  it('is none when none is sent', () => {
    expect(leadTimeFrom(null)).toBeNull()
  })

  it('is invalid, not none, when the field is missing', () => {
    expect(leadTimeFrom(undefined)).toBe('invalid')
  })

  it('is invalid, not none, when one is sent that does not hold together', () => {
    expect(
      leadTimeFrom({ businessDays: 5, expedite: [{ daysFaster: 9, markupPercent: 20 }] }),
    ).toBe('invalid')
    expect(leadTimeFrom('fifteen days')).toBe('invalid')
  })
})

describe('the workspace guard', () => {
  const app = new Hono()
  app.get(
    '/guarded',
    workspaceGuard(async (auth, c) => c.json({ workspaceId: auth.workspace.id })),
  )

  it('hands the request’s workspace to the handler', async () => {
    mocks.workspaceForRequest.mockResolvedValue({ workspace: { id: 'workspace-1' }, apiKey: 'key' })

    const response = await app.request('/guarded')

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ workspaceId: 'workspace-1' })
  })

  it('answers 401 to a request with no key', async () => {
    mocks.workspaceForRequest.mockResolvedValue(null)

    const response = await app.request('/guarded')

    expect(response.status).toBe(401)
    expect(await response.json()).toMatchObject({ error: 'unauthorized' })
  })

  it.each(['revoked', 'expired', 'invalid'] as const)(
    'answers a %s key 401 as a sign-in does, with its status and why',
    async (status) => {
      mocks.workspaceForRequest.mockRejectedValue(new KeyRejected(status))

      const response = await app.request('/guarded')

      expect(response.status).toBe(401)
      expect(await response.json()).toEqual({
        error: 'invalid_api_key',
        status,
        message: expect.stringMatching(status === 'invalid' ? /not recognized/ : status),
      })
    },
  )

  it('answers 503 where Toolpath could not check the key, so it is not signed out', async () => {
    mocks.workspaceForRequest.mockRejectedValue(new VerificationUnavailable())

    const response = await app.request('/guarded')

    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({
      error: 'verification_unavailable',
      message: 'Could not reach Toolpath. Try again in a moment.',
    })
  })

  it('answers 403 to a working key of another organization than this app serves', async () => {
    mocks.workspaceForRequest.mockRejectedValue(new ForeignKey())

    const response = await app.request('/guarded')

    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ error: 'forbidden' })
  })

  it('leaves any other failure to the app’s error handler', async () => {
    mocks.workspaceForRequest.mockRejectedValue(new Error('connection reset'))
    vi.spyOn(log, 'error').mockImplementation(() => {})

    expect((await app.request('/guarded')).status).toBe(500)
  })
})
