import type * as S3 from '@aws-sdk/client-s3'
import { DeleteObjectsCommand, ListObjectsV2Command } from '@aws-sdk/client-s3'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { S3ObjectStore } from './s3-store'

const mocks = vi.hoisted(() => ({
  send: vi.fn<(command: { input: unknown }) => Promise<unknown>>(),
}))
vi.mock('@aws-sdk/client-s3', async (importOriginal) => ({
  ...(await importOriginal<typeof S3>()),
  S3Client: class {
    send = mocks.send
  },
}))

const store = new S3ObjectStore({
  driver: 's3',
  bucket: 'test',
  region: 'us-east-1',
  endpoint: null,
  forcePathStyle: false,
  accessKeyId: null,
  secretAccessKey: null,
})

beforeEach(() => {
  mocks.send.mockReset()
})

describe('S3 prefix cleanup', () => {
  it('rejects per-key failures even when the delete request itself succeeds', async () => {
    mocks.send
      .mockResolvedValueOnce({ Contents: [{ Key: 'imports/held/0' }] })
      .mockResolvedValueOnce({ Errors: [{ Key: 'imports/held/0', Code: 'AccessDenied' }] })

    await expect(store.deletePrefix('imports/held/')).rejects.toThrow(
      'Could not delete all stored objects.',
    )
    expect(mocks.send).toHaveBeenCalledTimes(2)
  })

  it('deletes every page before reporting success', async () => {
    mocks.send
      .mockResolvedValueOnce({
        Contents: [{ Key: 'imports/held/0' }],
        IsTruncated: true,
        NextContinuationToken: 'next',
      })
      .mockResolvedValueOnce({ Errors: [] })
      .mockResolvedValueOnce({ Contents: [{ Key: 'imports/held/1' }], IsTruncated: false })
      .mockResolvedValueOnce({})

    await expect(store.deletePrefix('imports/held/')).resolves.toBeUndefined()
    expect(mocks.send.mock.calls.map(([command]) => command.constructor)).toEqual([
      ListObjectsV2Command,
      DeleteObjectsCommand,
      ListObjectsV2Command,
      DeleteObjectsCommand,
    ])
    expect(mocks.send.mock.calls[2]![0].input).toMatchObject({
      Prefix: 'imports/held/',
      ContinuationToken: 'next',
    })
    expect(mocks.send.mock.calls[3]![0].input).toEqual(
      expect.objectContaining({
        Delete: expect.objectContaining({ Objects: [{ Key: 'imports/held/1' }] }),
      }),
    )
  })
})
