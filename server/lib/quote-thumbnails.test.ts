import { beforeEach, describe, expect, it, vi } from 'vitest'
import { loadQuoteThumbnails, thumbnailPartIds } from './quote-thumbnails'

const mocks = vi.hoisted(() => ({
  createQueryBuilder: vi.fn(),
  readPartArtifacts: vi.fn(),
  storePartArtifact: vi.fn(),
  getPartThumbnail: vi.fn(),
}))

vi.mock('../data/entities/part', () => ({ Part: { createQueryBuilder: mocks.createQueryBuilder } }))
vi.mock('../data/db', () => ({ getDb: vi.fn() }))
vi.mock('./part-artifacts', () => ({
  readPartArtifacts: mocks.readPartArtifacts,
  storePartArtifact: mocks.storePartArtifact,
}))
vi.mock('./engine', () => ({ getPartThumbnail: mocks.getPartThumbnail }))

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC',
  'base64',
)

beforeEach(() => {
  vi.resetAllMocks()
  const query = {
    innerJoin: vi.fn(),
    where: vi.fn(),
    andWhere: vi.fn(),
    getMany: vi.fn().mockResolvedValue([{ id: 'part-1', enginePartId: 'engine-1' }]),
  }
  query.innerJoin.mockReturnValue(query)
  query.where.mockReturnValue(query)
  query.andWhere.mockReturnValue(query)
  mocks.createQueryBuilder.mockReturnValue(query)
  mocks.readPartArtifacts.mockResolvedValue(
    new Map([
      [
        'part-1',
        {
          body: png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength),
          contentType: 'image/png',
        },
      ],
    ]),
  )
})

describe('quote thumbnails', () => {
  it('loads stored PNGs only for parts selected through the organization join', async () => {
    const thumbnails = await loadQuoteThumbnails('workspace-1', 'key', ['part-1'])

    expect(thumbnails['part-1']!.dataUrl).toBe(`data:image/png;base64,${png.toString('base64')}`)
    expect(
      (mocks.createQueryBuilder.mock.results[0]!.value as { andWhere: unknown }).andWhere,
    ).toHaveBeenCalledWith('quote.workspaceId = :workspaceId', { workspaceId: 'workspace-1' })
    expect(mocks.readPartArtifacts).toHaveBeenCalledWith(['part-1'], 'thumbnail')
    expect(mocks.getPartThumbnail).not.toHaveBeenCalled()
  })

  it('fetches and stores a thumbnail when no durable copy exists', async () => {
    mocks.readPartArtifacts.mockResolvedValue(new Map())
    mocks.getPartThumbnail.mockResolvedValue({ body: png, contentType: 'image/png' })

    const thumbnails = await loadQuoteThumbnails('workspace-1', 'key', ['part-1'])

    expect(thumbnails['part-1']!.base64).toBe(png.toString('base64'))
    expect(mocks.getPartThumbnail).toHaveBeenCalledWith('key', 'engine-1')
    expect(mocks.storePartArtifact).toHaveBeenCalledWith(
      'workspace-1',
      'part-1',
      'thumbnail',
      expect.any(Uint8Array),
      'image/png',
    )
  })

  it('keeps the quote export usable when no valid picture is available', async () => {
    mocks.readPartArtifacts.mockResolvedValue(new Map())
    mocks.getPartThumbnail.mockResolvedValue({ body: Buffer.from('bad'), contentType: 'image/png' })

    expect(await loadQuoteThumbnails('workspace-1', 'key', ['part-1'])).toEqual({})
    expect(mocks.storePartArtifact).not.toHaveBeenCalled()
  })

  it('uses only stored pictures when there is no key to fetch with', async () => {
    mocks.readPartArtifacts.mockResolvedValue(new Map())

    expect(await loadQuoteThumbnails('workspace-1', null, ['part-1'])).toEqual({})
    expect(mocks.getPartThumbnail).not.toHaveBeenCalled()
  })
})

describe('thumbnailPartIds', () => {
  const part = (id: string) => ({ id, name: id, kind: 'part' as const, options: [], rows: [] })

  it('pictures each part with a line or a row of its own, and no assembly by its id', () => {
    expect(
      thumbnailPartIds({
        options: [
          part('solo'),
          {
            id: 'fixture',
            name: 'Fixture',
            kind: 'assembly',
            options: [],
            rows: [part('bracket'), part('bolt')],
          },
          part('solo'),
        ],
      }),
    ).toEqual(['solo', 'bracket', 'bolt'])
  })
})
