import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ApiError,
  deleteAssembly,
  exportPackingSlip,
  fetchPartDebug,
  moveAssemblyStage,
  renameAssembly,
  request,
  savePartEstimate,
  setAssemblyApproval,
  setAssemblyNoQuote,
  setAssemblyQuantity,
  setPartCount,
  uploadPart,
  wonChoiceNeeded,
} from './api'

const fetchMock = vi.fn<(path: string, init: RequestInit) => Promise<Response>>()

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock)
  // No key kept: `localStorage` is not reachable in these Node tests either.
  vi.stubGlobal('localStorage', undefined)
  fetchMock.mockResolvedValue(new Response(JSON.stringify({ id: 'part' }), { status: 201 }))
})

afterEach(() => {
  vi.unstubAllGlobals()
  fetchMock.mockReset()
})

/** The form the upload sent. */
const sent = (): FormData => fetchMock.mock.lastCall![1].body as FormData

/** The headers the last request sent. */
const sentHeaders = (): Headers => new Headers(fetchMock.mock.lastCall![1].headers)

describe('request', () => {
  it('keeps headers given as a `Headers`, and names the JSON type they lack', async () => {
    await request('/api/x', { method: 'POST', body: '{}', headers: new Headers({ 'x-a': '1' }) })

    expect(sentHeaders().get('x-a')).toBe('1')
    expect(sentHeaders().get('content-type')).toBe('application/json')
  })

  it('keeps headers given as pairs, and the type they name wins over JSON', async () => {
    await request('/api/x', {
      method: 'POST',
      body: 'text',
      headers: [
        ['x-a', '1'],
        ['Content-Type', 'text/plain'],
      ],
    })

    expect(sentHeaders().get('x-a')).toBe('1')
    expect(sentHeaders().get('content-type')).toBe('text/plain')
  })

  it('lets a type named in a record win over JSON', async () => {
    await request('/api/x', {
      method: 'POST',
      body: 'text',
      headers: { 'Content-Type': 'text/plain' },
    })

    expect(sentHeaders().get('content-type')).toBe('text/plain')
  })
})

describe('uploadPart', () => {
  const inputs = {
    name: 'bracket',
    materialId: 'al',
    machineProfileId: 'vf2',
    toolCrib: [{ kind: 'implicit' as const, id: 'lib' }],
  }
  const file = new File(['solid'], 'bracket.step')

  it('sends the chosen DFM rule sets as JSON, as it sends the crib', async () => {
    await uploadPart('q1', file, { ...inputs, dfmRuleSetIds: ['fine', 'std'] })
    expect(fetchMock.mock.lastCall![0]).toBe('/api/quotes/q1/parts')
    expect(JSON.parse(sent().get('dfmRuleSetIds') as string)).toEqual(['fine', 'std'])
    expect(JSON.parse(sent().get('toolCrib') as string)).toEqual(inputs.toolCrib)
  })

  it('sends no rule sets where none are chosen: the part is checked against every set', async () => {
    await uploadPart('q1', file, inputs)
    expect(sent().has('dfmRuleSetIds')).toBe(false)
    await uploadPart('q1', file, { ...inputs, dfmRuleSetIds: [] })
    expect(sent().has('dfmRuleSetIds')).toBe(false)
  })

  it('sends an estimate profile only where one is chosen: blank follows the quote’s', async () => {
    await uploadPart('q1', file, { ...inputs, estimateProfileId: 'rush' })
    expect(sent().get('estimateProfileId')).toBe('rush')
    await uploadPart('q1', file, { ...inputs, estimateProfileId: '' })
    expect(sent().has('estimateProfileId')).toBe(false)
  })
})

describe('an assembly’s writes', () => {
  /** Where the last request went, how, and what it said. */
  const lastRequest = () => {
    const [path, init] = fetchMock.mock.lastCall!
    return { path, method: init.method, body: JSON.parse(init.body as string) as unknown }
  }

  beforeEach(() => {
    fetchMock.mockImplementation(async () => new Response(null, { status: 204 }))
  })

  it('moves, approves, quantifies and leaves off the assembly at its own routes', async () => {
    expect(await moveAssemblyStage('a1', 'estimate')).toBeNull()
    expect(lastRequest()).toEqual({
      path: '/api/assemblies/a1/stage',
      method: 'PUT',
      body: { stage: 'estimate' },
    })
    await setAssemblyApproval('a1', true)
    expect(lastRequest()).toEqual({
      path: '/api/assemblies/a1/approval',
      method: 'PUT',
      body: { approved: true },
    })
    await setAssemblyQuantity('a1', 4)
    expect(lastRequest()).toEqual({
      path: '/api/assemblies/a1/quantity',
      method: 'PUT',
      body: { quantity: 4 },
    })
    await setAssemblyNoQuote('a1', true)
    expect(lastRequest()).toEqual({
      path: '/api/assemblies/a1/no-quote',
      method: 'PUT',
      body: { noQuote: true },
    })
  })

  it('renames and deletes the assembly, saying whether to unsend', async () => {
    await renameAssembly('a1', 'Gearbox')
    expect(lastRequest()).toEqual({
      path: '/api/assemblies/a1',
      method: 'PATCH',
      body: { name: 'Gearbox', unsend: false },
    })
    await deleteAssembly('a1', { unsend: true })
    expect(lastRequest()).toEqual({
      path: '/api/assemblies/a1',
      method: 'DELETE',
      body: { unsend: true },
    })
  })

  it('counts a part per assembly at its count route', async () => {
    await setPartCount('p1', 0)
    expect(lastRequest()).toEqual({
      path: '/api/parts/p1/count',
      method: 'PUT',
      body: { count: 0, unsend: false },
    })
  })

  it('saves a part’s estimate as its lines alone', async () => {
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 200 }))
    await savePartEstimate('p1', { patches: {} })
    expect(lastRequest()).toEqual({
      path: '/api/parts/p1/estimate',
      method: 'PUT',
      body: { patches: {} },
    })
  })

  it('throws the server’s refusal, for `withUnsendRetry` to ask about', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'would_unsend', message: 'Sent.' }), { status: 409 }),
    )
    await expect(deleteAssembly('a1')).rejects.toMatchObject({
      status: 409,
      body: { error: 'would_unsend' },
    })
  })
})

describe('fetchPartDebug', () => {
  it('asks for the part’s own debug facts', async () => {
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 200 }))
    await fetchPartDebug('p1')
    expect(fetchMock.mock.lastCall![0]).toBe('/api/parts/p1/debug')
  })
})

describe('exportPackingSlip', () => {
  it('asks for the revision’s slip in the layout chosen, and keeps the name the server gave it', async () => {
    fetchMock.mockResolvedValue(
      new Response('%PDF', {
        status: 200,
        headers: { 'content-disposition': 'attachment; filename="Q-7-A-packing-slip.pdf"' },
      }),
    )

    const slip = await exportPackingSlip('q1', 'r1', 'together')

    expect(slip.filename).toBe('Q-7-A-packing-slip.pdf')
    expect(await slip.blob.text()).toBe('%PDF')
    const [path, init] = fetchMock.mock.lastCall!
    expect(path).toBe('/api/quotes/q1/packing-slip')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body as string)).toEqual({ revisionId: 'r1', layout: 'together' })
  })

  it('falls back to a plain name where the server gave none', async () => {
    fetchMock.mockResolvedValue(new Response('%PDF', { status: 200 }))

    expect((await exportPackingSlip('q1', 'r1', 'shipments')).filename).toBe('packing-slip.pdf')
  })
})

describe('wonChoiceNeeded', () => {
  const offer = { currency: 'USD', lines: [{ key: 'bracket' }] }

  it('reads the offer a Won refused for a choice carries', () => {
    expect(
      wonChoiceNeeded(new ApiError('Choose.', 409, { error: 'choice_needed', ...offer })),
    ).toEqual(offer)
  })

  it.each([
    [
      'another refusal carrying an offer',
      new ApiError('No.', 409, { error: 'not_priced', ...offer }),
    ],
    ['a refusal with no code', new ApiError('No.', 409, offer)],
    [
      'a failure that is no refusal',
      Object.assign(new Error('Choose.'), { body: { error: 'choice_needed', ...offer } }),
    ],
    [
      'a choice asked with no lines',
      new ApiError('Choose.', 409, { error: 'choice_needed', currency: 'USD' }),
    ],
    [
      'a choice asked with no currency',
      new ApiError('Choose.', 409, { error: 'choice_needed', lines: [] }),
    ],
    ['a refusal with no body', new ApiError('Choose.', 409)],
  ])('is null for %s', (_, error) => {
    expect(wonChoiceNeeded(error)).toBeNull()
  })
})
