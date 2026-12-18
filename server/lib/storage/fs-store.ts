import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, resolve, sep } from 'node:path'
import type { ObjectStore } from './object-store'

/** Whether a filesystem call failed because the file is not there. */
const isMissingFile = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'

/**
 * An {@link ObjectStore} backed by a directory on disk.
 *
 * The development default, so an empty `.env` stores artifacts under `./.storage` with no S3, no
 * LocalStack, and nothing to configure — the same spirit as the app defaulting to a local Postgres.
 * Keys become paths under the root, so the on-disk tree mirrors the key scheme and a curious
 * developer can open `.storage/orgs/…/thumbnail.png` and see it.
 *
 * Not for production: it presigns nothing (large meshes are proxied instead), and it has none of a
 * bucket's durability. The S3 store is what a deploy uses.
 */
export class FileSystemObjectStore implements ObjectStore {
  private readonly root: string

  constructor(root: string) {
    this.root = resolve(root)
  }

  /**
   * The absolute path a key maps to, guarded against escaping the root.
   *
   * A key is app-generated, never user-supplied, so `..` should never appear — but resolving and
   * checking the prefix means a bug that produced one writes an error instead of a file outside the
   * store.
   */
  private pathFor(key: string): string {
    const path = resolve(this.root, key)
    if (path !== this.root && !path.startsWith(this.root + sep)) {
      throw new Error(`Storage key escapes the root: ${key}`)
    }
    return path
  }

  async put(key: string, body: Uint8Array): Promise<void> {
    const path = this.pathFor(key)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, body)
  }

  async get(key: string): Promise<Uint8Array | null> {
    try {
      return await readFile(this.pathFor(key))
    } catch (err) {
      if (isMissingFile(err)) {
        return null
      }
      throw err
    }
  }

  async exists(key: string): Promise<boolean> {
    try {
      await stat(this.pathFor(key))
      return true
    } catch (err) {
      if (isMissingFile(err)) {
        return false
      }
      throw err
    }
  }

  async delete(key: string): Promise<void> {
    // `force` makes a missing file a no-op, which is the contract: the end state is "not there".
    await rm(this.pathFor(key), { force: true })
  }

  async deletePrefix(prefix: string): Promise<void> {
    // A prefix is a directory in this layout, so removing the subtree is the whole operation.
    await rm(this.pathFor(prefix), { recursive: true, force: true })
  }

  /**
   * The filesystem has no public URL, so it cannot presign. Returning null tells the caller to
   * proxy the bytes through the app instead — the only way to serve them in local development.
   */
  presignGet(): Promise<string | null> {
    return Promise.resolve(null)
  }
}
