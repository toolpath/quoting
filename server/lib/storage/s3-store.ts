import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import type { S3StorageConfig } from '../../config'
import type { ObjectStore } from './object-store'

/** How long a presigned mesh URL stays good. Long enough to load a viewer, short enough to expire. */
const DEFAULT_PRESIGN_SECONDS = 900

/**
 * An {@link ObjectStore} backed by an S3 bucket — the production store, and the one LocalStack and
 * MinIO stand in for in development and CI.
 *
 * A non-AWS endpoint plus path-style addressing (`config.storage.s3`) is all that separates talking
 * to LocalStack from talking to real S3, so the same code path is exercised locally as ships.
 * Credentials are left to the SDK's default provider chain unless given explicitly, which is what a
 * deploy on an instance role wants and what a `test`/`test` LocalStack setup overrides.
 */
export class S3ObjectStore implements ObjectStore {
  private readonly client: S3Client
  private readonly bucket: string

  constructor(config: S3StorageConfig) {
    this.bucket = config.bucket
    this.client = new S3Client({
      region: config.region,
      ...(config.endpoint ? { endpoint: config.endpoint } : {}),
      forcePathStyle: config.forcePathStyle,
      ...(config.accessKeyId && config.secretAccessKey
        ? {
            credentials: {
              accessKeyId: config.accessKeyId,
              secretAccessKey: config.secretAccessKey,
            },
          }
        : {}),
    })
  }

  async put(key: string, body: Uint8Array, contentType: string): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
      }),
    )
  }

  async get(key: string): Promise<Uint8Array | null> {
    try {
      const response = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      )
      return response.Body ? await response.Body.transformToByteArray() : null
    } catch (err) {
      if (isNotFound(err)) {
        return null
      }
      throw err
    }
  }

  async exists(key: string): Promise<boolean> {
    try {
      await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }))
      return true
    } catch (err) {
      if (isNotFound(err)) {
        return false
      }
      throw err
    }
  }

  async delete(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }))
  }

  /**
   * Delete every object under `prefix`, a page of keys at a time.
   *
   * A list is capped at 1000 keys per call, so this pages until the bucket reports no more. Each
   * page's keys go out in one `DeleteObjects` call rather than one request each — the difference
   * between a handful of round trips and a thousand when wiping a workspace.
   */
  async deletePrefix(prefix: string): Promise<void> {
    let continuationToken: string | undefined
    do {
      const listed = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.bucket,
          Prefix: prefix,
          ContinuationToken: continuationToken,
        }),
      )
      const keys = (listed.Contents ?? []).flatMap((object) => (object.Key ? [object.Key] : []))
      if (keys.length > 0) {
        const deleted = await this.client.send(
          new DeleteObjectsCommand({
            Bucket: this.bucket,
            Delete: { Objects: keys.map((Key) => ({ Key })) },
          }),
        )
        // S3 can answer HTTP 200 while refusing individual keys. The caller must retain its
        // cleanup record and reservation until every key has actually been removed.
        if (deleted.Errors !== undefined && deleted.Errors.length > 0) {
          throw new Error('Could not delete all stored objects.')
        }
      }
      continuationToken = listed.IsTruncated ? listed.NextContinuationToken : undefined
    } while (continuationToken)
  }

  async presignGet(
    key: string,
    expiresInSeconds = DEFAULT_PRESIGN_SECONDS,
  ): Promise<string | null> {
    return getSignedUrl(this.client, new GetObjectCommand({ Bucket: this.bucket, Key: key }), {
      expiresIn: expiresInSeconds,
    })
  }
}

/** A missing object surfaces as one of these, depending on the operation and the endpoint. */
const isNotFound = (err: unknown): boolean => {
  if (typeof err !== 'object' || err === null) {
    return false
  }
  const name = 'name' in err ? err.name : undefined
  const metadata = '$metadata' in err ? err.$metadata : undefined
  const status =
    typeof metadata === 'object' && metadata !== null && 'httpStatusCode' in metadata
      ? metadata.httpStatusCode
      : undefined
  return name === 'NoSuchKey' || name === 'NotFound' || status === 404
}
