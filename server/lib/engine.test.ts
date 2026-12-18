import { afterEach, describe, expect, it, vi } from 'vitest'
import { FetchError } from '@toolpath/api'
import { planRunOf } from '@toolpath/plan'
import { OUT_OF_CREDIT, RATE_LIMITED } from '@toolpath/quoting/inputs'
import type { FeatureGeometry } from '../../src/common/dfm-flags'
import {
  analyzeDirections,
  createEngineToolLibrary,
  fileBodiesOf,
  getFileBodies,
  getPartReport,
  getEnginePlan,
  getFeatureDatasheet,
  getFeatureGeometry,
  getMeasuredDatasheets,
  getJob,
  readPlan,
  inspectFile,
  isTransient,
  makeFileParts,
  jobClient,
  parseEnginePlan,
  parseToolpath,
  requeueAnalysis,
  SLOWED_WAIT_MAX_MS,
  TOOL_LIBRARY_UPLOAD_TIMEOUT_MS,
  UploadError,
  uploadEngineToolLibrary,
  uploadFile,
  queueToolpaths,
  type PlanOptions,
} from './engine'
import { log } from '../log'

const FILE = new File(['ISO-10303-21;'], 'bracket.step', { type: 'application/step' })
const PART_ID = '5bdd594f-4808-4775-b0d3-c5744bc182cf'
const FILE_ID = '0195f02c-4b4a-7b5d-9b6e-8f139d5e2820'
const JOB_ID = 'f3b95715-7e57-4f21-889b-0470a179ee62'
const PLAN_JOB_ID = '538b551f-2304-48f5-a06e-18e7ac40f2f5'
const PLAN_ID = 'c4f0b1e2-9a3d-4c5e-8b7a-1f2e3d4c5b6a'
const UPLOAD_URL = 'https://storage.example/parts/source.step?signature=abc'

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })

/** Toolpath slowing the key down, naming the wait (seconds) where `retryAfter` is given. */
const slowed = (retryAfter?: number) =>
  new Response(
    JSON.stringify({
      code: 'rate_limited',
      detail: `This API key has made too many requests in the current window. Retry in ${retryAfter ?? 30} seconds.`,
    }),
    {
      status: 429,
      headers: {
        'content-type': 'application/problem+json',
        ...(retryAfter === undefined ? {} : { 'retry-after': String(retryAfter) }),
      },
    },
  )

/** The address a `fetch` was called with, whichever form it came in. */
const urlOf = (input: RequestInfo | URL): string =>
  input instanceof Request ? input.url : input.toString()

/** The `Idempotency-Key` each request was sent with. */
const keysSent = (fetch: { mock: { calls: Array<[unknown, (RequestInit | undefined)?]> } }) =>
  fetch.mock.calls.map(
    ([, init]) => (init?.headers as Record<string, string> | undefined)?.['Idempotency-Key'],
  )

/** A created file as Toolpath answers one: every field its contract requires. */
const created = () => ({
  fileId: FILE_ID,
  uploadUrl: UPLOAD_URL,
  sourceBucket: 'files',
  sourceS3Key: `files/${FILE_ID}/bracket.step`,
})

/** The happy path of the three calls, in the order they are made. */
const happyPath = () =>
  vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(jsonResponse(201, created()))
    .mockResolvedValueOnce(new Response(null, { status: 200 }))
    .mockResolvedValueOnce(jsonResponse(202, { jobId: JOB_ID, fileId: FILE_ID, status: 'queued' }))

afterEach(() => {
  vi.restoreAllMocks()
})

/** A queued calculation as Toolpath answers one: every field its contract requires. */
const queuedBody = () => ({
  jobId: PLAN_JOB_ID,
  partId: PART_ID,
  planId: PLAN_ID,
  material: 'Aluminum',
  toolCrib: [],
  machine: null,
  setupPlan: null,
  doneRegions: null,
  planSpec: null,
  stock: { mode: 'automaticFlatBar' },
  fallbackTools: true,
  workholding: 'thinAir',
  status: 'queued',
})

const OPTIONS: PlanOptions = {
  material: 'LowCarbonSteel',
  toolCrib: [
    {
      kind: 'implicit',
      name: 'Metric drills',
      drill: { enabled: true, metric: { enabled: true } },
    },
  ],
  machine: { name: 'Haas VF-2', maxRpm: 8100, toolChangeSeconds: 4.2 },
  fallbackTools: true,
  workholding: 'syntheticVise',
}

describe('createEngineToolLibrary and uploadEngineToolLibrary', () => {
  const LIBRARY_ID = '0195f02c-4b4a-7b5d-9b6e-8f139d5e2821'

  it('makes a library named for its file, then puts its bytes at the URL without the key', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        jsonResponse(201, {
          toolLibraryId: LIBRARY_ID,
          uploadUrl: UPLOAD_URL,
          sourceBucket: 'b',
          sourceS3Key: 'k',
          expiresAt: '2026-12-01T00:00:00.000Z',
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
    expect(await createEngineToolLibrary('tp_key', 'shop.json')).toEqual({
      toolLibraryId: LIBRARY_ID,
      uploadUrl: UPLOAD_URL,
    })
    expect(await uploadEngineToolLibrary(UPLOAD_URL, new Uint8Array([123, 125]))).toBe(true)
    const [create, upload] = fetchSpy.mock.calls as Array<[string, RequestInit]>
    expect(create![0]).toContain('/v1/tool-libraries?filename=shop.json')
    expect(create![1].method).toBe('POST')
    expect(upload![0]).toBe(UPLOAD_URL)
    expect(upload![1]).toMatchObject({ method: 'PUT' })
    expect(upload![1].headers).toBeUndefined()
  })

  it('gives up on a file that does not arrive within its timeout', async () => {
    vi.spyOn(log, 'warn').mockImplementation(() => undefined)
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.abort())
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (_url, init) =>
        init?.signal?.aborted
          ? Promise.reject(new DOMException('timed out', 'TimeoutError'))
          : new Response(null, { status: 200 }),
      )
    expect(await uploadEngineToolLibrary(UPLOAD_URL, new Uint8Array([1]))).toBe(false)
    expect(timeout).toHaveBeenCalledWith(TOOL_LIBRARY_UPLOAD_TIMEOUT_MS)
    expect(TOOL_LIBRARY_UPLOAD_TIMEOUT_MS).toBe(120_000)
    expect(fetchSpy).toHaveBeenCalledOnce()
  })

  it('answers a refusal, or bytes that did not arrive, without throwing', async () => {
    vi.spyOn(log, 'warn').mockImplementation(() => undefined)
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse(500, { code: 'create_tool_library_failed' }))
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
    expect(await createEngineToolLibrary('tp_key', 'shop.json')).toBeNull()
    expect(await uploadEngineToolLibrary(UPLOAD_URL, new Uint8Array([1]))).toBe(false)
  })
})

describe('uploadFile', () => {
  it('creates the file, uploads the bytes, and queues its inspection — nothing billed', async () => {
    const fetchSpy = happyPath()

    expect(await uploadFile('tp_key', FILE)).toEqual({
      engineFileId: FILE_ID,
      inspectJobId: JOB_ID,
    })

    const [create, upload, inspect] = fetchSpy.mock.calls as Array<[string, RequestInit]>
    expect(create![0]).toContain('/v1/files?filename=bracket.step')
    expect(create![1].method).toBe('POST')
    // The SDK sets the header; the capital is its spelling, not this app's.
    expect(create![1].headers).toMatchObject({ Authorization: 'Bearer tp_key' })

    // Straight at storage, and without the API key: the presigned URL carries its own grant, and
    // handing a Toolpath credential to a third-party host would leak it.
    expect(upload![0]).toBe(UPLOAD_URL)
    expect(upload![1].method).toBe('PUT')
    expect(upload![1].headers).toBeUndefined()

    expect(inspect![0]).toContain(`/v1/files/${FILE_ID}`)
    expect(inspect![1].method).toBe('PATCH')
    // No analysis and no toolpaths: those wait for the file's bodies.
    expect(fetchSpy).toHaveBeenCalledTimes(3)
  })

  it('repeats what Toolpath said went wrong, with its status', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse(403, { title: 'Forbidden', detail: 'This key has no access to the core API.' }),
    )

    await expect(uploadFile('tp_key', FILE)).rejects.toMatchObject({
      message: 'This key has no access to the core API.',
      status: 403,
    })
  })

  it('fails when the bytes do not reach storage, rather than inspecting an empty file', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse(201, created()))
      .mockResolvedValueOnce(new Response(null, { status: 403 }))

    await expect(uploadFile('tp_key', FILE)).rejects.toBeInstanceOf(UploadError)
    expect(fetchSpy).toHaveBeenCalledTimes(2)
  })

  it('fails with Toolpath’s words when it will not inspect the file, and sends it once', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse(201, created()))
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
      .mockResolvedValueOnce(
        jsonResponse(409, { code: 'file_not_uploaded', detail: 'The file has not been uploaded.' }),
      )

    await expect(uploadFile('tp_key', FILE)).rejects.toMatchObject({
      message: 'The file has not been uploaded.',
      status: 409,
    })
    expect(fetchSpy).toHaveBeenCalledTimes(3)
  })

  it('escapes a filename so it cannot break out of the query string', async () => {
    const fetchSpy = happyPath()

    await uploadFile('tp_key', new File(['x'], 'a b&c=d.step'))

    expect((fetchSpy.mock.calls[0] as [string])[0]).toContain('filename=a%20b%26c%3Dd.step')
  })
})

describe('inspectFile', () => {
  it('queues the inspection once, saying no answer came rather than sending it again', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('dropped'))

    expect(await inspectFile('tp_key', FILE_ID)).toEqual({
      status: 502,
      message: 'Could not reach Toolpath for the file inspection.',
    })
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })
})

describe('getFileBodies', () => {
  const BOX = { lower: { x: 0, y: 0, z: 0 }, upper: { x: 1, y: 1, z: 1 } }
  /** Its face count and box, as read. */
  const SIZED = { faceCount: 6, boundingBox: BOX }
  const body = (index: number, shape: number, name?: string) => ({
    index,
    shape,
    ...SIZED,
    ...(name === undefined ? {} : { name }),
  })
  const file = (bodies: Array<unknown>, shapes: Array<unknown> = []) => ({
    fileId: FILE_ID,
    filename: 'assembly.step',
    createdAt: '2026-11-05T00:00:00Z',
    bodies,
    shapes,
    hasMesh: true,
    inspectJobId: JOB_ID,
  })
  const IDENTITY = {
    location: { x: 0, y: 0, z: 0 },
    axis: { x: 0, y: 0, z: 1 },
    refDirection: { x: 1, y: 0, z: 0 },
  }
  const TURNED = {
    location: { x: 27, y: 30, z: -3 },
    axis: { x: -1, y: 0, z: 0 },
    refDirection: { x: 0, y: -1, z: 0 },
  }
  const RAISED = {
    location: { x: 30, y: 3, z: 27 },
    axis: { x: 0, y: 1, z: 0 },
    refDirection: { x: 0, y: 0, z: -1 },
  }

  it('reads each body’s index, shape and name', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse(200, file([body(0, 0, ' Bracket '), body(1, 0), body(2, 2, '')])),
    )

    expect(await getFileBodies('tp_key', FILE_ID)).toEqual([
      { index: 0, shape: 0, name: 'Bracket', ...SIZED, shapeCount: null, placements: [IDENTITY] },
      { index: 1, shape: 0, name: null, ...SIZED, shapeCount: null, placements: [IDENTITY] },
      { index: 2, shape: 2, name: null, ...SIZED, shapeCount: null, placements: [IDENTITY] },
    ])
  })

  it('reads a face count or box it can’t read as none, keeping the body', () => {
    expect(
      fileBodiesOf([
        { ...body(0, 0), faceCount: -1, boundingBox: { lower: BOX.lower } },
        { ...body(1, 1), faceCount: 2.5, boundingBox: null },
      ] as never),
    ).toEqual([
      {
        index: 0,
        shape: 0,
        name: null,
        faceCount: null,
        boundingBox: null,
        shapeCount: null,
        placements: [IDENTITY],
      },
      {
        index: 1,
        shape: 1,
        name: null,
        faceCount: null,
        boundingBox: null,
        shapeCount: null,
        placements: [IDENTITY],
      },
    ])
  })

  it('reads a shape count it can’t read as none', () => {
    for (const count of [0, -1, 1.5, '2', undefined]) {
      expect(
        fileBodiesOf([body(0, 0)] as never, [{ index: 0, bodies: [0], count }] as never)?.[0]
          ?.shapeCount,
      ).toBeNull()
    }
  })

  it('reads every copy of a body its shape places, in the file’s order', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse(
        200,
        file(
          [body(0, 0, 'l-form'), body(1, 1, 'Pin'), body(2, 1)],
          [
            {
              index: 0,
              bodies: [0],
              count: 3,
              placements: [
                { body: 0, placement: IDENTITY },
                { body: 0, placement: TURNED },
                { body: 0, placement: RAISED },
              ],
            },
            {
              index: 1,
              bodies: [1, 2],
              count: 2,
              placements: [
                { body: 1, placement: IDENTITY },
                { body: 2, placement: RAISED },
              ],
            },
          ],
        ),
      ),
    )

    expect(await getFileBodies('tp_key', FILE_ID)).toEqual([
      {
        index: 0,
        shape: 0,
        name: 'l-form',
        ...SIZED,
        shapeCount: 3,
        placements: [IDENTITY, TURNED, RAISED],
      },
      { index: 1, shape: 1, name: 'Pin', ...SIZED, shapeCount: 2, placements: [IDENTITY] },
      { index: 2, shape: 1, name: null, ...SIZED, shapeCount: 2, placements: [RAISED] },
    ])
  })

  it('places a body its shape has no placement for at the identity, as a file before placements', () => {
    expect(
      fileBodiesOf([body(0, 0), body(1, 0)] as never, [
        { index: 0, bodies: [0, 1], count: 2, placements: [{ body: 0, placement: TURNED }] },
      ]),
    ).toEqual([
      { index: 0, shape: 0, name: null, ...SIZED, shapeCount: 2, placements: [TURNED] },
      { index: 1, shape: 0, name: null, ...SIZED, shapeCount: 2, placements: [IDENTITY] },
    ])
    // A shape read with no placements at all.
    expect(
      fileBodiesOf([body(0, 0)] as never, [{ index: 0, bodies: [0], count: 1 }] as never),
    ).toEqual([{ index: 0, shape: 0, name: null, ...SIZED, shapeCount: 1, placements: [IDENTITY] }])
  })

  it('leaves out a placement with no frame, at the identity where a body has none left', () => {
    const shape = (placements: Array<unknown>) =>
      [{ index: 0, bodies: [0], count: placements.length, placements }] as never
    const bad = [
      // A zero axis.
      { body: 0, placement: { ...TURNED, axis: { x: 0, y: 0, z: 0 } } },
      // No placement at all.
      { body: 0 },
      // A value not a number.
      { body: 0, placement: { ...TURNED, location: { x: Number.NaN, y: 0, z: 0 } } },
      { body: 0, placement: { ...TURNED, location: { x: '1', y: 0, z: 0 } } },
      // A reference direction along the axis, of another length.
      { body: 0, placement: { ...TURNED, refDirection: { x: -2, y: 0, z: 1e-12 } } },
      null,
    ]
    bad.forEach((each) =>
      expect(fileBodiesOf([body(0, 0)] as never, shape([each]))).toEqual([
        { index: 0, shape: 0, name: null, ...SIZED, shapeCount: 1, placements: [IDENTITY] },
      ]),
    )
    // The good ones are kept, in the file's order.
    expect(
      fileBodiesOf(
        [body(0, 0)] as never,
        shape([
          { body: 0, placement: RAISED },
          ...bad,
          { body: 0, placement: TURNED },
          { body: 0, placement: IDENTITY },
        ]),
      ),
    ).toEqual([
      {
        index: 0,
        shape: 0,
        name: null,
        ...SIZED,
        shapeCount: 9,
        placements: [RAISED, TURNED, IDENTITY],
      },
    ])
  })

  it('reads a file not inspected yet as no bodies', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(jsonResponse(200, file([])))

    expect(await getFileBodies('tp_key', FILE_ID)).toEqual([])
  })

  it('refuses bodies it cannot trust: a repeated index, or a shape the file does not have', () => {
    expect(fileBodiesOf([body(0, 0), body(0, 0)] as never)).toBeNull()
    expect(fileBodiesOf([body(0, 0), body(1, 5)] as never)).toBeNull()
    expect(fileBodiesOf([body(-1, -1)] as never)).toBeNull()
  })

  it('throws Toolpath’s words for a file it no longer has', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse(410, { detail: 'The file is older than the retention window.' }),
    )

    await expect(getFileBodies('tp_key', FILE_ID)).rejects.toMatchObject({
      message: 'The file is older than the retention window.',
      status: 410,
    })
  })

  it('throws for an answer it cannot read', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(jsonResponse(200, file([body(0, 3)])))

    await expect(getFileBodies('tp_key', FILE_ID)).rejects.toMatchObject({ status: 502 })
  })
})

describe('makeFileParts', () => {
  const IDENTITY = {
    location: { x: 0, y: 0, z: 0 },
    axis: { x: 0, y: 0, z: 1 },
    refDirection: { x: 1, y: 0, z: 0 },
  }
  const made = (bodyIndex: number, partId: string, count = 1) => ({
    partId,
    bodyIndex,
    created: true,
    shape: {
      index: bodyIndex,
      bodies: [bodyIndex],
      placements: Array.from({ length: count }, () => ({ body: bodyIndex, placement: IDENTITY })),
      count,
    },
  })

  it('names the bodies once, in one request, and answers their parts in that order', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        jsonResponse(201, { fileId: FILE_ID, parts: [made(2, 'part-2'), made(0, 'part-0', 3)] }),
      )

    // Each with its shape's count as Toolpath gives it: how many of the file's bodies it stands for.
    expect(await makeFileParts('tp_key', FILE_ID, [0, 2])).toEqual([
      { partId: 'part-0', count: 3 },
      { partId: 'part-2', count: 1 },
    ])
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit]
    expect(url).toContain(`/v1/files/${FILE_ID}/parts`)
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body as string)).toEqual({ bodies: [0, 2] })
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('throws Toolpath’s refusal, and an answer missing a body named or its count', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse(409, { detail: 'The file has not been inspected.' }))
      .mockResolvedValueOnce(jsonResponse(201, { fileId: FILE_ID, parts: [made(0, 'part-0')] }))
      .mockResolvedValueOnce(jsonResponse(201, { fileId: FILE_ID, parts: [made(0, 'part-0', 0)] }))

    await expect(makeFileParts('tp_key', FILE_ID, [0])).rejects.toMatchObject({
      message: 'The file has not been inspected.',
      status: 409,
      reason: 'refused',
    })
    await expect(makeFileParts('tp_key', FILE_ID, [0, 1])).rejects.toMatchObject({
      status: 502,
      reason: 'unreadable',
    })
    await expect(makeFileParts('tp_key', FILE_ID, [0])).rejects.toMatchObject({
      reason: 'unreadable',
    })
  })

  it('tells a failure that may pass by itself from one that will not', () => {
    expect(isTransient(new UploadError('x', 502, null, 'unanswered'))).toBe(true)
    expect(isTransient(new UploadError('x', 429))).toBe(true)
    expect(isTransient(new UploadError('x', 503))).toBe(true)
    expect(isTransient(new UploadError('x', 410))).toBe(false)
    expect(isTransient(new UploadError('x', 502, null, 'unreadable'))).toBe(false)
  })
})

describe('analyzeDirections', () => {
  const side = { x: 1, y: 0, z: 0 }

  it('asks Toolpath to analyze the part from the directions, keyed so a resend is not billed twice', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        jsonResponse(202, { jobId: JOB_ID, partId: PART_ID, status: 'queued' }),
      )

    expect(await analyzeDirections('tp_key', PART_ID, [side], 'key-1')).toEqual({ jobId: JOB_ID })

    const [url, init] = (fetchSpy.mock.calls as Array<[string, RequestInit]>)[0]!
    expect(url).toContain(`/v1/parts/${PART_ID}?featureDetails=true`)
    expect(init.method).toBe('PATCH')
    expect(init.headers).toMatchObject({ 'Idempotency-Key': 'key-1' })
    expect(JSON.parse(init.body as string)).toEqual({ directions: [side] })
  })

  it('answers Toolpath’s refusal in its own words', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse(400, { title: 'Too many added directions', detail: 'At most 32.' }),
    )
    expect(await analyzeDirections('tp_key', PART_ID, [side])).toEqual({
      status: 400,
      message: 'At most 32.',
    })
  })
})

describe('requeueAnalysis', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('reads the part’s model under the caller’s key, once more after the wait Toolpath slowed it for', async () => {
    vi.useFakeTimers()
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(slowed(2))
      .mockResolvedValueOnce(
        jsonResponse(202, { jobId: JOB_ID, partId: PART_ID, status: 'queued' }),
      )

    const queued = requeueAnalysis('tp_key', PART_ID, 'hold-1')
    await vi.advanceTimersByTimeAsync(2_000)

    expect(await queued).toEqual({ jobId: JOB_ID })
    const [url, init] = (fetch.mock.calls as Array<[string, RequestInit]>)[0]!
    expect(url).toContain(`/v1/parts/${PART_ID}?featureDetails=true`)
    expect(init.method).toBe('PATCH')
    expect(keysSent(fetch)).toEqual(['hold-1', 'hold-1'])
  })
})

describe('getPartReport', () => {
  it('reads every direction Toolpath detected, and the tilt, through the SDK', async () => {
    const discovered = [
      { x: 0, y: 0, z: 1 },
      { x: 1, y: 0, z: 0 },
    ]
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse(200, {
        partId: PART_ID,
        reportId: 'report-1',
        jobId: JOB_ID,
        kernelVersion: '0.21.0',
        units: { length: 'mm', angle: 'deg' },
        regions: [],
        features: [],
        candidateDirections: [discovered[0]],
        discoveredDirections: discovered,
        addedDirections: [],
        maxTiltDeg: 30,
        tiltDirections: [{ x: 0, y: 0.5, z: 0.866 }],
        directionZBounds: null,
        turnability: null,
        turning: null,
        meshPointCount: 0,
        meshTriangleCount: 0,
        thumbnailUrl: null,
        meshStlUrl: null,
        meshGlbUrl: null,
      }),
    )
    const report = await getPartReport('tp_key', PART_ID)
    expect(report?.discoveredDirections).toEqual(discovered)
    // And the tilt it was read for, with its tilt directions, served on as they came.
    expect(report).toMatchObject({ maxTiltDeg: 30, tiltDirections: [{ x: 0, y: 0.5, z: 0.866 }] })
  })

  it('answers null while there is no report, and repeats a refusal', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse(404, { title: 'Not found' }))
      .mockResolvedValueOnce(jsonResponse(429, { title: 'Slow down' }))
    expect(await getPartReport('tp_key', PART_ID)).toBeNull()
    await expect(getPartReport('tp_key', PART_ID)).rejects.toMatchObject({ status: 429 })
  })
})

describe('queueToolpaths', () => {
  it('sends again under the same Idempotency-Key when no answer came back', async () => {
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new TypeError('socket hang up'))
      .mockResolvedValueOnce(jsonResponse(202, queuedBody()))
    expect(await queueToolpaths('tp_key', PART_ID, OPTIONS, 'key-1')).toEqual({
      planJobId: PLAN_JOB_ID,
      planId: PLAN_ID,
    })
    const keys = fetch.mock.calls.map(
      ([, init]) => (init?.headers as Record<string, string> | undefined)?.['Idempotency-Key'],
    )
    expect(keys).toEqual(['key-1', 'key-1'])
  })

  it('sends nothing more after an answer it cannot read: Toolpath took that request', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse(202, { odd: true }))
    expect(await queueToolpaths('tp_key', PART_ID, OPTIONS)).toMatchObject({
      planJobId: null,
      status: 502,
      message: 'Toolpath answered the calculation with something this app cannot read.',
    })
    expect(fetch).toHaveBeenCalledOnce()
  })

  it('repeats why Toolpath refused, with its status', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse(409, { title: 'Conflict', detail: 'The part is being read.' }),
    )
    expect(await queueToolpaths('tp_key', PART_ID, OPTIONS)).toMatchObject({
      status: 409,
      message: 'The part is being read.',
    })
  })

  it('says an organization out of credit is out of credit, with its status', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse(402, {
        code: 'limit_exceeded',
        title: 'Usage limit exceeded',
        detail: 'The organization has used its included quota for this operation.',
      }),
    )
    expect(await queueToolpaths('tp_key', PART_ID, OPTIONS)).toMatchObject({
      status: 402,
      message: OUT_OF_CREDIT,
    })
  })
  describe('when Toolpath slows the key down', () => {
    afterEach(() => {
      vi.useRealTimers()
    })

    it('waits as long as it is told, then sends once more under the same key', async () => {
      vi.useFakeTimers()
      const fetch = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(slowed(5))
        .mockResolvedValueOnce(jsonResponse(202, queuedBody()))

      const queued = queueToolpaths('tp_key', PART_ID, OPTIONS, 'key-1')
      await vi.advanceTimersByTimeAsync(4_999)
      expect(fetch).toHaveBeenCalledOnce()
      await vi.advanceTimersByTimeAsync(1)

      expect(await queued).toEqual({ planJobId: PLAN_JOB_ID, planId: PLAN_ID })
      expect(keysSent(fetch)).toEqual(['key-1', 'key-1'])
    })

    it('says it is slowed down when Toolpath does so again, after one wait', async () => {
      vi.useFakeTimers()
      const fetch = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(slowed(5))
        .mockResolvedValueOnce(slowed(5))

      const queued = queueToolpaths('tp_key', PART_ID, OPTIONS)
      await vi.advanceTimersByTimeAsync(5_000)

      expect(await queued).toMatchObject({
        planJobId: null,
        status: 429,
        message: RATE_LIMITED,
      })
      expect(fetch).toHaveBeenCalledTimes(2)
    })

    it('waits for nothing past one window, nor for a wait it was not told', async () => {
      vi.useFakeTimers()
      const fetch = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(slowed(SLOWED_WAIT_MAX_MS / 1000 + 1))
        .mockResolvedValueOnce(slowed())

      expect(await queueToolpaths('tp_key', PART_ID, OPTIONS)).toMatchObject({
        planJobId: null,
        status: 429,
      })
      // Another key: the first is paused for the 61 s it was told, every request of it held meanwhile.
      expect(await queueToolpaths('tp_other', PART_ID, OPTIONS)).toMatchObject({
        planJobId: null,
        status: 429,
      })
      expect(fetch).toHaveBeenCalledTimes(2)
    })

    it('sends once more when unanswered on either side of the wait: four sends at most, one key', async () => {
      vi.useFakeTimers()
      const fetch = vi
        .spyOn(globalThis, 'fetch')
        .mockRejectedValueOnce(new TypeError('socket hang up'))
        .mockResolvedValueOnce(slowed(5))
        .mockRejectedValueOnce(new TypeError('socket hang up'))
        .mockResolvedValueOnce(jsonResponse(202, queuedBody()))

      const queued = queueToolpaths('tp_key', PART_ID, OPTIONS, 'key-1')
      await vi.advanceTimersByTimeAsync(4_999)
      expect(fetch).toHaveBeenCalledTimes(2)
      await vi.advanceTimersByTimeAsync(1)

      expect(await queued).toEqual({ planJobId: PLAN_JOB_ID, planId: PLAN_ID })
      expect(keysSent(fetch)).toEqual(['key-1', 'key-1', 'key-1', 'key-1'])
    })

    it('says no answer came after the fourth send went unanswered, sending no fifth', async () => {
      vi.useFakeTimers()
      const fetch = vi
        .spyOn(globalThis, 'fetch')
        .mockRejectedValueOnce(new TypeError('socket hang up'))
        .mockResolvedValueOnce(slowed(5))
        .mockRejectedValueOnce(new TypeError('socket hang up'))
        .mockRejectedValueOnce(new TypeError('socket hang up'))

      const queued = queueToolpaths('tp_key', PART_ID, OPTIONS, 'key-1')
      await vi.advanceTimersByTimeAsync(5_000)

      expect(await queued).toMatchObject({ planJobId: null })
      expect(keysSent(fetch)).toEqual(['key-1', 'key-1', 'key-1', 'key-1'])
    })
  })

  it('carries the code Toolpath refused with, where it gave one', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse(400, {
        code: 'own_body',
        title: 'Stock body is the part',
        detail: 'A part cannot be cut from its own body.',
      }),
    )
    expect(await queueToolpaths('tp_key', PART_ID, OPTIONS)).toMatchObject({
      status: 400,
      code: 'own_body',
      message: 'A part cannot be cut from its own body.',
    })
  })
})

describe('machining stock requests', () => {
  it('forwards fixed stock as stock', async () => {
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => jsonResponse(202, queuedBody()))
    const stock = {
      mode: 'fixedBox' as const,
      dimensions: { x: 50.8, y: 25.4, z: 12.7 },
      position: 'offsetFromTop' as const,
      positionOffset: 0.762,
    }
    await queueToolpaths('tp_key', PART_ID, { ...OPTIONS, stock })
    expect(JSON.parse(fetch.mock.calls[0]![1]!.body as string)).toEqual({ ...OPTIONS, stock })
  })

  it('sends an explicit automatic policy, and leaves stock out when absent', async () => {
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => jsonResponse(202, queuedBody()))
    await queueToolpaths('tp_key', PART_ID, {
      ...OPTIONS,
      stock: { mode: 'automaticRoundStock', verticalAxis: true },
    })
    await queueToolpaths('tp_key', PART_ID, OPTIONS)
    expect(JSON.parse(fetch.mock.calls[0]![1]!.body as string)).toHaveProperty('stock', {
      mode: 'automaticRoundStock',
      verticalAxis: true,
    })
    expect(JSON.parse(fetch.mock.calls[1]![1]!.body as string)).not.toHaveProperty('stock')
  })
  it('sends a setup’s stated vise grip through the SDK, and none where it states none', async () => {
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => jsonResponse(202, queuedBody()))
    const up = { x: 0, y: 0, z: 1 }
    await queueToolpaths('tp_key', PART_ID, {
      ...OPTIONS,
      planSpec: {
        preparationId: 'prep-1',
        setups: [
          { direction: up, workholding: 'syntheticVise', viseGrip: { min: 4, max: 12 } },
          { direction: up, workholding: 'syntheticVise' },
        ],
      },
    })
    const sent: { planSpec: { setups: Array<object> } } = JSON.parse(
      fetch.mock.calls[0]![1]!.body as string,
    )
    const { setups } = sent.planSpec
    expect(setups).toHaveLength(2)
    expect(setups[0]).toHaveProperty('viseGrip', { min: 4, max: 12 })
    expect(setups[1]).not.toHaveProperty('viseGrip')
  })

  it('sends a body of the part’s file as it is', async () => {
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => jsonResponse(202, queuedBody()))
    await queueToolpaths('tp_key', PART_ID, { ...OPTIONS, stock: { mode: 'body', bodyIndex: 3 } })
    expect(JSON.parse(fetch.mock.calls[0]![1]!.body as string)).toHaveProperty('stock', {
      mode: 'body',
      bodyIndex: 3,
    })
  })
})

/**
 * What every setup of a plan serves (Engine API 1.53): what it was planned with, held in thin air
 * (so no vise grip) with no pinch points.
 */
const SETUP_SETTINGS = {
  machine: null,
  toolCrib: [],
  workholding: 'thinAir',
  spoilboardHeight: null,
  viseGrip: null,
  pinchPoints: [],
}

/**
 * A plan as Toolpath serves it: every field its contract requires, then the test's own, each setup
 * with the settings it was planned with unless it says.
 */
const planBody = (fields: Record<string, unknown> = {}) => {
  const body = {
    partId: PART_ID,
    planId: PLAN_ID,
    jobId: PLAN_JOB_ID,
    kernelVersion: '0.17.0',
    material: 'Aluminum',
    stock: null,
    workholding: 'thinAir',
    toolLibraries: [],
    level: 'toolpathed',
    issues: [],
    setups: [] as Array<Record<string, unknown>>,
    setupPlan: null,
    doneRegions: null,
    trimmedFeatures: null,
    ...fields,
  }
  return { ...body, setups: body.setups.map((setup) => ({ ...SETUP_SETTINGS, ...setup })) }
}

/** What a pinned pocket's ignored floor leaves of it: its walls, under a tag of their own. */
const TRIMMED = {
  featureTag: 'a1',
  featureType: 'wall',
  machiningDirection: { x: 0, y: 0, z: 1 },
  regionIdxs: [3, 4],
  fromFeatureTag: 'a',
}

describe('getEnginePlan', () => {
  afterEach(() => vi.restoreAllMocks())

  const up = { x: 0, y: 0, z: 1 }
  const side = { x: 1, y: 0, z: 0 }

  it('reads the plan tree and its own statement, dropping what it cannot use', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(
        200,
        planBody({
          issues: [{ kind: 'Unseen', area: 12.5, regionCount: 2 }, { kind: 'Unseen' }],
          setups: [
            {
              idx: 1,
              direction: side,
              unmachined: [],
              actions: [{ idx: 0, toolName: 'Flat', featureTags: ['b'] }],
              pinchPoints: [],
            },
            {
              idx: 0,
              direction: up,
              unmachined: ['c', 7],
              actions: [{ idx: 0, toolName: 'Face', featureTags: ['a'] }, { toolName: 'no idx' }],
              pinchPoints: [],
            },
          ],
          setupPlan: {
            setups: [
              { orientations: [{ direction: up, features: ['a'] }] },
              { orientations: [{ direction: side, features: ['b'] }] },
            ],
          },
        }),
      ),
    )

    const plan = await getEnginePlan('tp_key', PLAN_ID)

    expect(fetch).toHaveBeenCalledWith(
      expect.stringMatching(new RegExp(`/v1/plans/${PLAN_ID}$`)),
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer tp_key' }),
      }),
    )
    expect(plan).toEqual({
      planId: PLAN_ID,
      jobId: PLAN_JOB_ID,
      level: 'toolpathed',
      kernelVersion: '0.17.0',
      issues: [{ kind: 'Unseen', area: 12.5, regionCount: 2 }],
      // In machining order, whatever order they arrived in.
      setups: [
        {
          idx: 0,
          direction: up,
          unmachined: ['c'],
          workholding: 'thinAir',
          machineName: null,
          actions: [{ idx: 0, toolName: 'Face', featureTags: ['a'] }],
          pinchPoints: [],
        },
        {
          idx: 1,
          direction: side,
          unmachined: [],
          workholding: 'thinAir',
          machineName: null,
          actions: [{ idx: 0, toolName: 'Flat', featureTags: ['b'] }],
          pinchPoints: [],
        },
      ],
      setupPlan: {
        setups: [
          { orientations: [{ direction: up, features: ['a'] }] },
          { orientations: [{ direction: side, features: ['b'] }] },
        ],
      },
      trimmedFeatures: [],
      toolLibraries: { reports: [], fromLibrary: new Map() },
    })
  })

  it('reads the direction each action’s tool points from, and none it cannot read', () => {
    const side = { x: 1, y: 0, z: 0 }
    const plan = parseEnginePlan(PLAN_ID, {
      setups: [
        {
          idx: 0,
          direction: up,
          unmachined: [],
          actions: [
            { idx: 0, toolName: 'Mill', featureTags: ['a'], direction: side },
            { idx: 1, toolName: 'Mill', featureTags: ['b'], direction: null },
            { idx: 2, toolName: 'Mill', featureTags: ['c'] },
          ],
        },
      ],
    })
    expect(plan.setups[0]!.actions).toEqual([
      { idx: 0, toolName: 'Mill', featureTags: ['a'], direction: side },
      { idx: 1, toolName: 'Mill', featureTags: ['b'] },
      { idx: 2, toolName: 'Mill', featureTags: ['c'] },
    ])
  })

  it('reads the stated setup each setup came from, and none for one Toolpath added', () => {
    const plan = parseEnginePlan(PLAN_ID, {
      setups: [
        { idx: 0, direction: up, unmachined: [], actions: [], statedSetup: 0 },
        { idx: 1, direction: up, unmachined: [], actions: [], statedSetup: 2 },
        { idx: 2, direction: up, unmachined: [], actions: [] },
      ],
    })
    expect(plan.setups.map((setup) => setup.statedSetup)).toEqual([0, 2, undefined])
    expect(plan.setups[2]).not.toHaveProperty('statedSetup')
  })

  it('reads the machine each setup ran on by its name, null for none, and nothing it cannot read', () => {
    const plan = parseEnginePlan(PLAN_ID, {
      setups: [
        {
          idx: 0,
          direction: up,
          unmachined: [],
          actions: [],
          machine: { name: 'Haas', maxRpm: 1 },
        },
        { idx: 1, direction: up, unmachined: [], actions: [], machine: null },
        { idx: 2, direction: up, unmachined: [], actions: [] },
      ],
    })
    expect(plan.setups.map((setup) => setup.machineName)).toEqual(['Haas', null, undefined])
    expect(plan.setups[2]).not.toHaveProperty('machineName')
  })

  it('reads each setup’s vise grip where the Engine says, and none it cannot read', () => {
    const plan = parseEnginePlan(PLAN_ID, {
      setups: [
        { idx: 0, direction: up, unmachined: [], actions: [], viseGrip: { min: 4, max: 12 } },
        { idx: 1, direction: up, unmachined: [], actions: [], viseGrip: { min: 12, max: 4 } },
        { idx: 2, direction: up, unmachined: [], actions: [] },
      ],
    })
    expect(plan.setups.map((setup) => setup.viseGrip)).toEqual([
      { min: 4, max: 12 },
      undefined,
      undefined,
    ])
    expect(plan.setups[1]).not.toHaveProperty('viseGrip')
  })

  it('reads the vise grip served through the SDK, and none off a vise', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse(
        200,
        planBody({
          setups: [
            {
              idx: 0,
              direction: up,
              unmachined: [],
              actions: [],
              workholding: 'syntheticVise',
              viseGrip: { min: 3, max: 10 },
            },
            { idx: 1, direction: up, unmachined: [], actions: [] },
          ],
        }),
      ),
    )
    const plan = await getEnginePlan('tp_key', PLAN_ID)
    expect(plan?.setups[0]?.viseGrip).toEqual({ min: 3, max: 10 })
    expect(plan?.setups[1]).not.toHaveProperty('viseGrip')
  })

  it('reads how each setup held the part, and none it does not name', () => {
    const plan = parseEnginePlan(PLAN_ID, {
      setups: [
        { idx: 0, direction: up, unmachined: [], actions: [], workholding: 'vacuumTable' },
        { idx: 1, direction: up, unmachined: [], actions: [], workholding: 'clamp' },
        { idx: 2, direction: up, unmachined: [], actions: [] },
      ],
    })
    expect(plan.setups.map((setup) => setup.workholding)).toEqual([
      'vacuumTable',
      undefined,
      undefined,
    ])
    expect(plan.setups[1]).not.toHaveProperty('workholding')
  })

  it('reads each setup’s pinch points, dropping what it cannot use, and none from an older plan', () => {
    const pinch = { featureTag: 'c', point: { x: 1, y: 2, z: 3 }, diameter: 4.5 }
    const plan = parseEnginePlan(PLAN_ID, {
      setups: [
        {
          idx: 0,
          direction: up,
          unmachined: ['c'],
          actions: [],
          pinchPoints: [
            pinch,
            { ...pinch, diameter: 0 },
            { featureTag: 'c', point: { x: 1 }, diameter: 1 },
            { point: pinch.point, diameter: 1 },
            { featureTag: 'c', point: pinch.point },
            null,
          ],
        },
        // Before Engine API 1.53.0, a setup says none.
        { idx: 1, direction: side, unmachined: [], actions: [] },
      ],
    })
    expect(plan.setups.map((setup) => setup.pinchPoints)).toEqual([
      [pinch, { ...pinch, diameter: 0 }],
      [],
    ])
  })

  it('reads the Fusion libraries the plan read, and the library each of its tools came from', () => {
    const plan = parseEnginePlan(PLAN_ID, {
      // The fields of an Engine before 1.47.0 (`tools`, `refused`): not read.
      toolLibraries: [
        { toolLibraryId: 'engine-a', tools: [{ entry: 0, key: 'k1' }], refused: [] },
        { toolLibraryId: 'engine-b' },
        { tools: [] },
      ],
      tools: {
        k1: { key: 'k1', source: { kind: 'fusion', toolLibraryId: 'engine-a', entry: 0 } },
        k2: {
          key: 'k2',
          source: { kind: 'fusion', toolLibraryId: 'engine-a', entry: 2, guid: 'g' },
        },
        k3: { key: 'k3', source: { kind: 'synthesized' } },
        // No source, an unreadable one, a Fusion source naming no library, and no tool at all.
        k4: { key: 'k4' },
        k5: { key: 'k5', source: 'fusion' },
        k6: { key: 'k6', source: { kind: 'fusion', entry: 1 } },
        k7: null,
      },
    })
    expect(plan.toolLibraries).toEqual({
      reports: [{ toolLibraryId: 'engine-a' }, { toolLibraryId: 'engine-b' }],
      fromLibrary: new Map([
        ['k1', 'engine-a'],
        ['k2', 'engine-a'],
      ]),
    })
    // From an Engine that does not say, or a plan with none, or `tools` null: none.
    expect(parseEnginePlan(PLAN_ID, { setups: [] }).toolLibraries).toEqual({
      reports: [],
      fromLibrary: new Map(),
    })
    expect(parseEnginePlan(PLAN_ID, { tools: null }).toolLibraries.fromLibrary).toEqual(new Map())
  })

  it('reads the features the plan trimmed, and none from a plan that has none or does not say', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse(
        200,
        planBody({
          trimmedFeatures: [TRIMMED, { ...TRIMMED, featureTag: 'b1', fromFeatureTag: null }],
        }),
      ),
    )
    expect((await getEnginePlan('tp_key', PLAN_ID))?.trimmedFeatures).toEqual([
      TRIMMED,
      { ...TRIMMED, featureTag: 'b1', fromFeatureTag: null },
    ])

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(jsonResponse(200, planBody()))
    expect((await getEnginePlan('tp_key', PLAN_ID))?.trimmedFeatures).toEqual([])

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse(200, planBody({ trimmedFeatures: undefined })),
    )
    expect((await getEnginePlan('tp_key', PLAN_ID))?.trimmedFeatures).toEqual([])
  })

  it('parses a stored plan from before trimmed features as trimming none', () => {
    expect(parseEnginePlan(PLAN_ID, { setups: [] }).trimmedFeatures).toEqual([])
    expect(parseEnginePlan(PLAN_ID, { trimmedFeatures: [TRIMMED] }).trimmedFeatures).toEqual([
      TRIMMED,
    ])
  })

  it('keeps only a trimmed feature’s numbered regions, and reads an origin that is no tag as none', () => {
    const { regionIdxs: _, fromFeatureTag: __, ...rest } = TRIMMED
    const parsed = parseEnginePlan(PLAN_ID, {
      trimmedFeatures: [
        { ...TRIMMED, featureTag: 'r1', regionIdxs: [3, '4', null, 5.5, { idx: 6 }] },
        { ...rest, featureTag: 'r2' },
        { ...TRIMMED, featureTag: 'r3', fromFeatureTag: 7 },
        { ...TRIMMED, featureTag: 'r4', regionIdxs: 'all' },
      ],
    }).trimmedFeatures
    expect(parsed).toEqual([
      { ...TRIMMED, featureTag: 'r1', regionIdxs: [3, 5.5] },
      { ...TRIMMED, featureTag: 'r2', regionIdxs: [], fromFeatureTag: null },
      { ...TRIMMED, featureTag: 'r3', fromFeatureTag: null },
      { ...TRIMMED, featureTag: 'r4', regionIdxs: [] },
    ])
  })

  it('drops a trimmed feature with no tag, type or direction', () => {
    const { featureTag: _, ...noTag } = TRIMMED
    const { featureType: __, ...noType } = TRIMMED
    const { machiningDirection: ___, ...noDirection } = TRIMMED
    const parsed = parseEnginePlan(PLAN_ID, {
      trimmedFeatures: [
        noTag,
        noType,
        noDirection,
        { ...TRIMMED, featureTag: 7 },
        { ...TRIMMED, machiningDirection: { x: 0, y: 0 } },
        'T1',
        null,
        { ...TRIMMED, featureTag: 'kept' },
      ],
    }).trimmedFeatures
    expect(parsed).toEqual([{ ...TRIMMED, featureTag: 'kept' }])
  })

  it('reads no job from a plan body without one, and so tells its run by the plan id alone', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse(200, planBody({ jobId: undefined })),
    )
    const plan = await getEnginePlan('tp_key', PLAN_ID)
    expect(plan?.jobId).toBeNull()
    expect(planRunOf(plan!)).toBe(PLAN_ID)
    expect(planRunOf({ planId: PLAN_ID, jobId: PLAN_JOB_ID })).toBe(`${PLAN_ID}/${PLAN_JOB_ID}`)
  })

  it('reads how far the plan has got, and nothing from an Engine that does not say', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse(200, planBody({ level: 'planned' })),
    )
    expect((await getEnginePlan('tp_key', PLAN_ID))?.level).toBe('planned')

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse(200, planBody({ level: undefined })),
    )
    expect((await getEnginePlan('tp_key', PLAN_ID))?.level).toBeNull()
  })

  it('reads no statement from an Engine that serves none, or one with an empty setup', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(jsonResponse(200, planBody()))
    expect((await getEnginePlan('tp_key', PLAN_ID))?.setupPlan).toBeNull()

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse(200, planBody({ setupPlan: { setups: [{ orientations: [] }] } })),
    )
    expect((await getEnginePlan('tp_key', PLAN_ID))?.setupPlan).toBeNull()
  })

  it('is null for a plan Toolpath does not have, and throws the status of any other refusal', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(jsonResponse(404, {}))
    expect(await getEnginePlan('tp_key', PLAN_ID)).toBeNull()

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(jsonResponse(429, {}))
    await expect(getEnginePlan('tp_key', PLAN_ID)).rejects.toMatchObject({ status: 429 })
  })
})

describe('getJob', () => {
  afterEach(() => vi.restoreAllMocks())

  it('reads where a job stands, and why it failed', async () => {
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse(200, { status: 'failed', error: 'boom' }))
    expect(await getJob('tp_key', JOB_ID)).toEqual({ status: 'failed', error: 'boom' })
    expect(fetch).toHaveBeenCalledWith(
      expect.stringMatching(new RegExp(`/v1/jobs/${JOB_ID}$`)),
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer tp_key' }),
      }),
    )
  })

  it('says a job Toolpath no longer has is gone', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(jsonResponse(410, {}))
    expect(await getJob('tp_key', JOB_ID)).toEqual({ status: 'gone', error: null })
  })

  it('throws on any other refusal, with its status', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(jsonResponse(429, {}))
    await expect(getJob('tp_key', JOB_ID)).rejects.toMatchObject({ status: 429 })
  })
})

describe('jobClient', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  /** A response that never comes, refused as `fetch` refuses one once its signal aborts. */
  const pending = async (_input: RequestInfo | URL, init?: RequestInit): Promise<Response> =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        const reason: unknown = init.signal?.reason
        reject(reason instanceof Error ? reason : new Error('aborted', { cause: reason }))
      })
    })

  it('tells its watcher the wait a 429 or 503 named, on a stream or a look', async () => {
    const onWait = vi.fn()
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse(503, {}))
      .mockResolvedValueOnce(new Response('{}', { status: 503, headers: { 'retry-after': '20' } }))
      .mockResolvedValueOnce(slowed(7))
    const client = jobClient('tp_key', onWait)
    const refused = 'Response returned an error code'
    await expect(client.jobs.streamJobEventsRaw({ id: JOB_ID })).rejects.toThrow(refused)
    await expect(client.jobs.streamJobEventsRaw({ id: JOB_ID })).rejects.toThrow(refused)
    await expect(client.jobs.getJob({ id: JOB_ID })).rejects.toThrow(refused)
    expect(onWait.mock.calls).toEqual([[20], [7]])
  })

  it('opens the job’s stream with the key', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('event: job\ndata: {}\n\n', {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      }),
    )
    const { raw } = await jobClient('tp_key').jobs.streamJobEventsRaw({ id: JOB_ID })
    expect(raw.body).toBeInstanceOf(ReadableStream)
    expect(fetch).toHaveBeenCalledWith(
      expect.stringMatching(new RegExp(`/v1/jobs/${JOB_ID}/events$`)),
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer tp_key' }),
      }),
    )
  })

  it('gives up opening a stream that is not answered within 30 s', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    vi.spyOn(globalThis, 'fetch').mockImplementationOnce(pending)
    const opening = jobClient('tp_key').jobs.streamJobEventsRaw({ id: JOB_ID })
    const refusal = (async () => {
      await expect(opening).rejects.toBeInstanceOf(FetchError)
    })()
    await vi.advanceTimersByTimeAsync(30_000)
    await refusal
  })

  it('leaves a stream open past 30 s, and closes it when the caller does', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    let seen: AbortSignal | undefined
    vi.spyOn(globalThis, 'fetch').mockImplementationOnce(async (_input, init) => {
      seen = init?.signal ?? undefined
      return new Response('', { status: 200 })
    })
    const closed = new AbortController()
    await jobClient('tp_key').jobs.streamJobEventsRaw({ id: JOB_ID }, { signal: closed.signal })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(seen?.aborted).toBe(false)
    closed.abort()
    expect(seen?.aborted).toBe(true)
  })
})

describe('readPlan', () => {
  /** The details of the plan read, or null where it was not read. */
  const detailsOf = async (apiKey: string, planId: string) => {
    const read = await readPlan(apiKey, planId)
    return read.state === 'read' ? read.details : null
  }

  it('reads the plan once for its details and its tree', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(jsonResponse(200, planBody()))
    const read = await readPlan('key', PLAN_ID)
    expect(fetch).toHaveBeenCalledOnce()
    expect(read).toMatchObject({
      state: 'read',
      details: { jobId: PLAN_JOB_ID },
      plan: { planId: PLAN_ID, jobId: PLAN_JOB_ID, level: 'toolpathed' },
    })
  })

  it('waits on a refusal that may pass by itself, carrying its Retry-After', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(slowed(12))
    expect(await readPlan('key', PLAN_ID)).toEqual({ state: 'waiting', retryAfter: 12 })
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(jsonResponse(503, {}))
    expect(await readPlan('other', PLAN_ID)).toEqual({ state: 'waiting', retryAfter: null })
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new TypeError('fetch failed'))
    expect(await readPlan('other', PLAN_ID)).toEqual({ state: 'waiting', retryAfter: null })
  })

  it('reads nothing from any other refusal', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(jsonResponse(404, {}))
    expect(await readPlan('key', PLAN_ID)).toEqual({ state: 'unread' })
  })

  it('keeps a fallback tool’s outsideCrib mark, and adds none to a crib tool', async () => {
    const tool = { name: 'em', key: 'k', kind: 'FlatEndmill', diameter: 6, fluteLength: 20 }
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse(
        200,
        planBody({
          setups: [
            {
              idx: 0,
              direction: null,
              unmachined: [],
              pinchPoints: [],
              actions: [
                {
                  actionId: 'long',
                  tool: { ...tool, key: 'long', outsideCrib: { reasons: ['StickoutTooLong', 7] } },
                },
                { actionId: 'crib', tool },
              ],
            },
          ],
        }),
      ),
    )
    const details = await detailsOf('key', 'plan')
    expect(details?.actionTools.get('long')?.outsideCrib).toEqual({ reasons: ['StickoutTooLong'] })
    expect(details?.actionTools.get('crib')).not.toHaveProperty('outsideCrib')
  })

  describe('the tools’ assemblies the plan states', () => {
    const summary = (key: string) => ({
      name: key,
      key,
      kind: 'FlatEndmill',
      diameter: 6.35,
      fluteLength: 19,
      stickout: 25,
    })
    const ASSEMBLY = {
      tool: {
        type: 'solid',
        kind: 'FlatEndmill',
        name: '1/4" 3FL Square Endmill',
        vendor: 'Helical',
        productId: 'HEV-R-70500',
        diameter: 6.35,
        fluteLength: 19.05,
        shaft: [{ thickness: 44.45, bottomDiameter: 6.35, topDiameter: 6.35 }],
      },
      holder: {
        name: 'CAT40 end mill holder',
        layers: [{ thickness: 30, bottomDiameter: 20, topDiameter: 25 }],
        gaugeLength: 60,
      },
      collet: null,
      stickout: 25.4,
      number: 9,
    }
    const planTool = (key: string, assembly: Record<string, unknown> = ASSEMBLY) => ({
      key,
      source: { kind: 'fusion', toolLibraryId: 'engine-1', entry: 0 },
      assembly,
    })
    /** The plan's tools as `readPlan` reads them, by action, from a plan stating `tools`. */
    const actionTools = async (tools: unknown) => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        jsonResponse(
          200,
          planBody({
            setups: [
              {
                idx: 0,
                direction: null,
                unmachined: [],
                pinchPoints: [],
                actions: ['k1', 'k2', 'k1'].map((key, i) => ({
                  actionId: `a${i}`,
                  tool: summary(key),
                })),
              },
            ],
            tools,
          }),
        ),
      )
      return (await detailsOf('key', 'plan'))?.actionTools
    }

    it('puts each tool’s assembly beside its planned summary, by key', async () => {
      const tools = await actionTools({ k1: planTool('k1') })
      expect(tools?.get('a0')).toEqual({ ...summary('k1'), assembly: ASSEMBLY })
      expect(tools?.get('a2')).toEqual({ ...summary('k1'), assembly: ASSEMBLY })
      // A key the plan states no tool for: the summary alone.
      expect(tools?.get('a1')).toEqual(summary('k2'))
    })

    it('puts none on a plan whose tools are null or not stated', async () => {
      expect((await actionTools(null))?.get('a0')).toEqual(summary('k1'))
      expect((await actionTools(undefined))?.get('a0')).toEqual(summary('k1'))
    })

    it('puts none on a tool holding a value tool-support does not know, keeping the rest', async () => {
      const tools = await actionTools({
        k1: planTool('k1', { ...ASSEMBLY, tool: { ...ASSEMBLY.tool, kind: 'LaserCutter' } }),
        k2: planTool('k2'),
      })
      expect(tools?.get('a0')).toEqual(summary('k1'))
      expect(tools?.get('a1')).toEqual({ ...summary('k2'), assembly: ASSEMBLY })
    })

    it('keeps every other tool’s assembly where one tool is stated as null', async () => {
      // A tool stated as null, which the SDK passes through: only that tool goes without.
      const tools = await actionTools({ k1: null, k2: planTool('k2') })
      expect(tools?.get('a0')).toEqual(summary('k1'))
      expect(tools?.get('a1')).toEqual({ ...summary('k2'), assembly: ASSEMBLY })
    })

    it('puts none on a tool stated with no assembly, keeping the rest', async () => {
      const tools = await actionTools({
        k1: { ...planTool('k1'), assembly: null },
        k2: planTool('k2'),
      })
      expect(tools?.get('a0')).toEqual(summary('k1'))
      expect(tools?.get('a1')).toEqual({ ...summary('k2'), assembly: ASSEMBLY })
    })

    it('puts none on a tool its schema does not read', async () => {
      const { stickout: _, ...noStickout } = ASSEMBLY
      expect((await actionTools({ k1: planTool('k1', noStickout) }))?.get('a0')).toEqual(
        summary('k1'),
      )
    })

    it('keys each tool by the action’s toolKey, or by its summary’s key where it has none', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        jsonResponse(
          200,
          planBody({
            setups: [
              {
                idx: 0,
                direction: null,
                unmachined: [],
                pinchPoints: [],
                actions: [
                  // As the Engine sends it: toolKey is the summary's key.
                  { actionId: 'same', toolKey: 'k2', tool: summary('k2') },
                  // Deliberately apart, which the Engine never sends, to show toolKey is the one read.
                  { actionId: 'named', toolKey: 'k2', tool: summary('k1') },
                  // An Engine before 1.47.0: no toolKey, and the summary's key stands.
                  { actionId: 'older', toolKey: null, tool: summary('k1') },
                  { actionId: 'absent', tool: summary('k1') },
                ],
              },
            ],
            tools: { k2: planTool('k2') },
          }),
        ),
      )
      const tools = (await detailsOf('key', 'plan'))?.actionTools
      expect(tools?.get('same')).toEqual({ ...summary('k2'), assembly: ASSEMBLY })
      expect(tools?.get('named')).toEqual({ ...summary('k1'), key: 'k2', assembly: ASSEMBLY })
      expect(tools?.get('older')).toEqual(summary('k1'))
      expect(tools?.get('absent')).toEqual(summary('k1'))
    })
  })

  it('carries the features the plan trimmed, and none where it trimmed none', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse(200, planBody({ trimmedFeatures: [TRIMMED] })),
    )
    expect((await detailsOf('key', 'plan'))?.trimmedFeatures).toEqual([TRIMMED])

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(jsonResponse(200, planBody()))
    expect((await detailsOf('key', 'plan'))?.trimmedFeatures).toEqual([])
  })

  it('carries the region space its spec was prepared in, and none for a plan with no spec', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse(200, planBody({ planSpec: { preparationId: 'prep-1' } })),
    )
    expect((await detailsOf('key', 'plan'))?.preparationId).toBe('prep-1')

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(jsonResponse(200, planBody()))
    expect((await detailsOf('key', 'plan'))?.preparationId).toBeNull()
  })

  it('reads the trimmed features it carries as the plan does: malformed entries dropped or mended', async () => {
    const { fromFeatureTag: _, ...noOrigin } = TRIMMED
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse(
        200,
        planBody({
          trimmedFeatures: [
            { ...TRIMMED, regionIdxs: [3, 'x'] },
            { ...noOrigin, featureTag: 'r2' },
            { ...TRIMMED, featureType: null },
          ],
        }),
      ),
    )
    expect((await detailsOf('key', 'plan'))?.trimmedFeatures).toEqual([
      { ...TRIMMED, regionIdxs: [3] },
      { ...TRIMMED, featureTag: 'r2', fromFeatureTag: null },
    ])
  })
})

describe('parseToolpath', () => {
  const sections = [{ start: 0, end: 2, kind: 'Cutting' }]

  it('reads a geometry file: points in part coordinates, and the sections that tile them', () => {
    expect(parseToolpath({ points: [1, 2, 3, 4, 5, 6], sections })).toEqual({
      points: [1, 2, 3, 4, 5, 6],
      sections,
    })
  })

  it('reads the segments of a file written before Engine API 1.38.0 as its sections', () => {
    const segments = [{ start: 0, end: 2, kind: 'RapidMove' }]
    expect(parseToolpath({ points: [1, 2, 3, 4, 5, 6], segments })?.sections).toEqual(segments)
  })

  it('reads the sections of a file that also carries the deprecated segments', () => {
    const approach = [{ start: 0, end: 2, kind: 'Approach' }]
    const segments = [{ start: 0, end: 2, kind: 'RapidMove' }]
    expect(
      parseToolpath({ points: [1, 2, 3, 4, 5, 6], sections: approach, segments })?.sections,
    ).toEqual(approach)
  })

  it('refuses a file written before Engine API 1.18.0, whose points are in its frame', () => {
    // Drawn as they are, those points would land off the part; the action shows no path instead.
    const frame = {
      location: { x: 0, y: 0, z: 0 },
      axis: { x: 0, y: 0, z: 1 },
      refDirection: { x: 1, y: 0, z: 0 },
    }
    expect(parseToolpath({ frame, points: [1, 2, 3, 4, 5, 6], sections })).toBeNull()
  })

  it('refuses a file that is not the shape it draws', () => {
    expect(parseToolpath(null)).toBeNull()
    expect(parseToolpath({ points: [1, 2, 3] })).toBeNull()
    expect(parseToolpath({ points: [1, '2', 3], sections })).toBeNull()
  })

  it('drops a section it cannot read and keeps the rest', () => {
    expect(
      parseToolpath({ points: [], sections: [...sections, { start: 2, kind: 'RapidMove' }, null] })
        ?.sections,
    ).toEqual(sections)
  })
})

describe('feature datasheets', () => {
  afterEach(() => vi.restoreAllMocks())

  const base = {
    extendedZMin: -10,
    axialStockToLeave: 0,
    radialStockToLeave: 0,
    hasFloor: true,
    projectedFloorArea: 1,
    projectedWallArea: 1,
    reachCurve: { horizontalOffset: [0, 5], verticalOffset: [3, 8] },
    toleranceBand: { atolIgnore: 0.01, atolDeviate: 0.05, atolMax: 0.1 },
  }
  /** One of each way a datasheet gives the figures the DFM rules read. Made up, not a real part's. */
  const DATASHEETS: Record<string, Record<string, unknown>> = {
    threadedHole: {
      ...base,
      featureType: 'blind_hole',
      zMin: -12,
      zMax: 0,
      extendedZMax: 5,
      hasWall: true,
      facts: {
        kind: 'Hole',
        diameter: 6.35,
        fullConeDeg: 118,
        filletRadius: 0,
        threading: { spec: { basicDiameter: 8, threadPitch: 1.25 }, process: 'CutTap' },
        cd: { ignore: { min: 6.3, max: 6.35 }, deviate: { min: 6.32, max: 6.4 } },
      },
    },
    pocket: {
      ...base,
      featureType: 'closed_pocket',
      zMin: -20,
      zMax: -2,
      extendedZMax: 4,
      hasWall: true,
      pinchPoints: [
        { center: { x: 1, y: 2 }, diameter: 9.5 },
        { center: { x: 7, y: 1 }, diameter: 12 },
      ],
      facts: {
        kind: 'Pocket',
        filletRadius: 0.8,
        cd: { ignore: { min: 9.5, max: 40 }, deviate: { min: 9.7, max: 41 } },
      },
    },
    sharpPocket: {
      ...base,
      featureType: 'closed_pocket',
      zMin: -5,
      zMax: 0,
      extendedZMax: 0,
      hasWall: true,
      facts: { kind: 'Pocket', filletRadius: 0, cd: { ignore: { min: 0, max: '-inf' } } },
    },
    chamfer: {
      ...base,
      featureType: 'chamfer',
      zMin: -1,
      zMax: 0,
      extendedZMax: 0,
      hasWall: false,
      facts: {
        kind: 'Chamfer',
        bevel: { angleDeg: 45 },
        three: { kind: 'Three', cd: { ignore: { min: 3, max: 'inf' } } },
      },
    },
  }
  const tags = Object.keys(DATASHEETS)
  const REPORT = {
    partId: PART_ID,
    candidateDirections: [],
    maxTiltDeg: null,
    tiltDirections: [],
    regions: [{ idx: 0, area: 12.5, shapeKind: 'Plane' }],
    features: tags.map((tag, index) => ({
      featureId: `id-${index}`,
      featureTag: tag.toUpperCase(),
      featureType: DATASHEETS[tag]!.featureType,
      machiningDirection: { x: 0, y: 0, z: 1 },
      regionIdxs: [index],
    })),
  }

  /** The report at `/v1/parts/{id}`; each asked-for feature's datasheet at `/features`. */
  const engine = (report: object | null = REPORT) =>
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(urlOf(input))
      if (url.pathname.endsWith('/features')) {
        const ids = (url.searchParams.get('ids') ?? '').split(',')
        return jsonResponse(200, {
          datasheets: ids.map((id) => {
            const tag = tags[Number(id.slice(3))]!
            return {
              featureId: id,
              featureTag: tag.toUpperCase(),
              featureType: 'x',
              datasheet: DATASHEETS[tag],
            }
          }),
          notFound: [],
        })
      }
      return report !== null ? jsonResponse(200, report) : jsonResponse(404, { error: 'not_found' })
    })

  /** The ids each datasheet request asked for. */
  const datasheetAsks = (fetch: ReturnType<typeof engine>) =>
    fetch.mock.calls
      .map(([input]) => new URL(urlOf(input)))
      .filter((url) => url.pathname.endsWith('/features'))
      .map((url) => url.searchParams.get('ids')!)

  it('reads each sheet from the datasheet as sent', async () => {
    engine()

    const geometry = (await getFeatureGeometry('tp_key', PART_ID)) as FeatureGeometry

    expect(Object.keys(geometry.sheets)).toEqual(tags.map((tag) => tag.toLowerCase()))
    // Fields the SDK's models leave out reach the sheet: the pinch discs, the tolerance band.
    expect(geometry.sheets.pocket).toMatchObject({ pinchPlaces: 2, clearance: { resolved: true } })
  })

  it('gives the DFM rules the figures they read before, from the same datasheets', async () => {
    engine()

    const { sheets } = (await getFeatureGeometry('tp_key', PART_ID)) as FeatureGeometry
    // What the DFM rules read of a sheet.
    const FIGURES = [
      'kind',
      'zMin',
      'zMax',
      'extendedZMax',
      'maxTool',
      'diameter',
      'filletRadius',
      'threading',
      'noToolFits',
    ] as const
    const read = (tag: string) => {
      const sheet = sheets[tag.toLowerCase()]!
      return Object.fromEntries(FIGURES.map((key) => [key, sheet[key]]))
    }

    // As main's own reader had them, but for the thread's process, which no rule reads.
    expect(read('threadedHole')).toEqual({
      kind: 'Hole',
      zMin: -12,
      zMax: 0,
      extendedZMax: 5,
      maxTool: 6.3,
      diameter: 6.35,
      filletRadius: 0,
      threading: { basicDiameter: 8, threadPitch: 1.25 },
      noToolFits: undefined,
    })
    expect(read('pocket')).toMatchObject({ kind: 'Pocket', maxTool: 9.5, filletRadius: 0.8 })
    expect(read('pocket').noToolFits).toBeUndefined()
    expect(read('sharpPocket')).toMatchObject({ maxTool: 0, noToolFits: true })
    // A chamfer's band is under its three-axis reading.
    expect(read('chamfer')).toMatchObject({ kind: 'Chamfer', maxTool: 3 })
  })

  it('asks for datasheets fifty features at a time', async () => {
    const many = {
      ...REPORT,
      features: Array.from({ length: 120 }, (_, index) => ({
        ...REPORT.features[0]!,
        featureId: `id-0`,
        featureTag: `F${index}`,
      })),
    }
    const fetch = engine(many)

    await getFeatureGeometry('tp_key', PART_ID)

    const batches = datasheetAsks(fetch).map((ids) => ids.split(',').length)
    expect(batches.sort((a, b) => b - a)).toEqual([50, 50, 20])
  })

  it('leaves out the features of tilt directions, and asks no datasheet of them', async () => {
    const tilted = { x: 0, y: 0.5, z: Math.sqrt(3) / 2 }
    const fetch = engine({
      ...REPORT,
      maxTiltDeg: 30,
      tiltDirections: [tilted],
      features: [
        ...REPORT.features,
        {
          ...REPORT.features[0]!,
          featureId: 'id-0',
          featureTag: 'TILT',
          machiningDirection: tilted,
        },
      ],
    })

    const geometry = (await getFeatureGeometry('tp_key', PART_ID)) as FeatureGeometry

    expect(geometry.features.map((feature) => feature.tag)).toEqual(
      tags.map((tag) => tag.toUpperCase()),
    )
    expect(datasheetAsks(fetch).flatMap((ids) => ids.split(','))).toHaveLength(tags.length)
  })

  it('keeps the features of tilt directions apart, with the ids their datasheets are read by', async () => {
    const tilted = { x: 0, y: 0.5, z: Math.sqrt(3) / 2 }
    engine({
      ...REPORT,
      maxTiltDeg: 30,
      tiltDirections: [tilted],
      features: [
        ...REPORT.features,
        {
          ...REPORT.features[0]!,
          featureId: 'tilt-1',
          featureTag: 'TILT',
          machiningDirection: tilted,
        },
      ],
    })

    const geometry = (await getFeatureGeometry('tp_key', PART_ID)) as FeatureGeometry

    expect(geometry.tiltFeatures).toEqual([
      expect.objectContaining({ tag: 'TILT', featureId: 'tilt-1', machiningDirection: tilted }),
    ])
    expect(geometry.sheets).not.toHaveProperty('tilt')
  })

  it('answers null before the part has a report', async () => {
    engine(null)

    expect(await getFeatureGeometry('tp_key', PART_ID)).toBeNull()
  })

  it('keeps each feature’s id, which its datasheet is asked for by', async () => {
    engine()

    const geometry = (await getFeatureGeometry('tp_key', PART_ID)) as FeatureGeometry

    expect(geometry.features[1]).toMatchObject({ tag: 'POCKET', featureId: 'id-1' })
  })

  it('reads one feature’s datasheet by its id, as sent', async () => {
    const fetch = engine()

    expect(await getFeatureDatasheet('tp_key', PART_ID, 'id-1')).toEqual({
      datasheet: DATASHEETS.pocket,
    })
    expect(datasheetAsks(fetch)).toEqual(['id-1'])
    // The report is not read for it.
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('answers analyzing while Toolpath is analysing the part again', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse(409, { error: 'conflict' }))

    expect(await getFeatureGeometry('tp_key', PART_ID)).toBe('analyzing')
  })

  it('refuses datasheets sent in a shape it can’t read, rather than keep none', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) =>
      urlOf(input).includes('/features')
        ? jsonResponse(200, { sheets: [] })
        : jsonResponse(200, REPORT),
    )

    await expect(getFeatureGeometry('tp_key', PART_ID)).rejects.toMatchObject({ status: 502 })
  })

  it('answers null for a datasheet once Toolpath has dropped the part', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse(404, { error: 'not_found' }))

    expect(await getFeatureDatasheet('tp_key', PART_ID, 'id-1')).toBeNull()
  })

  it('carries a refusal’s wait', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) =>
      urlOf(input).includes('/features')
        ? new Response('{}', { status: 429, headers: { 'retry-after': '30' } })
        : jsonResponse(200, REPORT),
    )

    await expect(getFeatureGeometry('tp_key', PART_ID)).rejects.toMatchObject({
      status: 429,
      retryAfter: 30,
    })
  })
})

describe('getMeasuredDatasheets', () => {
  afterEach(() => vi.restoreAllMocks())

  const datasheet = { zMin: -3, zMax: 0, facts: { kind: 'Hole', diameter: 4 } }

  it('answers each tag, lower-cased, with the datasheet Toolpath measured, else none', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(200, {
        features: [
          {
            id: 'm1',
            specKey: 's1',
            state: 'measured',
            featureTag: 'a1',
            refusal: null,
            datasheet,
          },
          {
            id: 'm2',
            specKey: 's2',
            state: 'refused',
            featureTag: 'b2',
            refusal: { kind: 'Unmeasured', code: 'x' },
            datasheet: null,
          },
        ],
        notFound: ['c3'],
      }),
    )

    expect(
      await getMeasuredDatasheets('tp_key', PART_ID, ['A1', 'b2', 'c3', 'custom:s:0']),
    ).toEqual([
      { featureTag: 'a1', datasheet },
      { featureTag: 'b2', datasheet: null },
      { featureTag: 'c3', datasheet: null },
      { featureTag: 'custom:s:0', datasheet: null },
    ])
    const url = new URL(urlOf(fetch.mock.calls[0]![0]))
    expect(url.pathname).toBe(`/v1/parts/${PART_ID}/measured-features`)
    // A tag that is no Toolpath tag is not asked for.
    expect(url.searchParams.get('tags')).toBe('a1,b2,c3')
  })

  it('answers none once Toolpath has dropped the part', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse(410, { error: 'gone' }))

    expect(await getMeasuredDatasheets('tp_key', PART_ID, ['a1'])).toEqual([
      { featureTag: 'a1', datasheet: null },
    ])
  })

  it('carries a refusal’s wait', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('{}', { status: 429, headers: { 'retry-after': '30' } }),
    )

    await expect(getMeasuredDatasheets('tp_key', PART_ID, ['a1'])).rejects.toMatchObject({
      status: 429,
      retryAfter: 30,
    })
  })

  it('asks Toolpath nothing for no tag it could know', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch')

    expect(await getMeasuredDatasheets('tp_key', PART_ID, ['custom:s:0'])).toEqual([
      { featureTag: 'custom:s:0', datasheet: null },
    ])
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('plan issue diagnostics', () => {
  it('preserves feature causes and rejections, ignoring malformed entries', () => {
    const feature = {
      featureTag: 'a1',
      cause: 'ToolsRefused',
      owed: ['Finish'],
      rejections: ['ClearanceAtSharpCorner'],
    }
    expect(
      parseEnginePlan('plan', {
        issues: [
          {
            kind: 'OutOfPlay',
            area: 12,
            regionCount: 2,
            features: [feature, { cause: 'Unmeasured' }],
            unattributedRegionCount: 1,
          },
        ],
      }).issues,
    ).toEqual([
      {
        kind: 'OutOfPlay',
        area: 12,
        regionCount: 2,
        features: [feature],
        unattributedRegionCount: 1,
      },
    ])
  })
})
