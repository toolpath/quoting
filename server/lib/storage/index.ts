import { config } from '../../config'
import { FileSystemObjectStore } from './fs-store'
import type { ObjectStore } from './object-store'
import { S3ObjectStore } from './s3-store'

export type { ObjectStore } from './object-store'

let store: ObjectStore | null = null

/**
 * The object store this deployment uses, built once from `config.storage` and reused.
 *
 * Memoized like {@link getDb}: an S3 client holds connections worth keeping, and the store is
 * stateless past its configuration, so there is nothing to gain from a second one. Which concrete
 * store is behind the interface is decided here and nowhere else — every caller asks for an
 * `ObjectStore` and is given whichever the environment configured.
 */
export const getObjectStore = (): ObjectStore => {
  // Narrowed on the discriminant: each branch gets exactly its driver's config, so the S3 store
  // is never handed filesystem settings and vice versa.
  store ??=
    config.storage.driver === 's3'
      ? new S3ObjectStore(config.storage)
      : new FileSystemObjectStore(config.storage.localDir)
  return store
}
