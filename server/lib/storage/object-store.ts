/**
 * A place to put bytes and get them back — the one seam every durable artifact goes through.
 *
 * Engine keeps a part's report, meshes, and CAD for fifteen days and then deletes them, so this
 * app has to hold its own copies to still answer for a quote a month later. That copy lives behind
 * this interface rather than a direct S3 call, so swapping the store — S3 in a deploy, the local
 * filesystem in development, something else later — is one implementation and not a change spread
 * across every route that reads an artifact.
 *
 * Deliberately dumb: it moves opaque bytes by key and knows nothing about parts, workspaces, or
 * content types beyond passing one through on write. What an artifact *is* — which part it belongs
 * to, what it should be served as — is the manifest's job (`part_artifacts`), not the store's. That
 * split is what lets a filesystem directory and an S3 bucket satisfy the same contract without
 * either having to model the domain.
 */
export interface ObjectStore {
  /** Write `body` at `key`, replacing anything already there. `contentType` is advisory metadata. */
  put: (key: string, body: Uint8Array, contentType: string) => Promise<void>

  /** The bytes at `key`, or null when nothing is stored there. */
  get: (key: string) => Promise<Uint8Array | null>

  /** Whether anything is stored at `key`, without fetching it. */
  exists: (key: string) => Promise<boolean>

  /** Remove `key`. A key that is not there is not an error — the end state is the same. */
  delete: (key: string) => Promise<void>

  /**
   * Remove everything under `prefix`. This is how a part, quote, or workspace is wiped in one call,
   * so the key scheme (`orgs/{workspaceId}/parts/{partId}/…`) is arranged for exactly this.
   */
  deletePrefix: (prefix: string) => Promise<void>

  /**
   * A time-limited URL a browser can fetch `key` from without credentials, or null when the store
   * cannot mint one. Used to hand a large mesh straight to the viewer rather than stream it through
   * this app; a store with no notion of a public URL (the filesystem) returns null and the caller
   * proxies the bytes instead.
   */
  presignGet: (key: string, expiresInSeconds?: number) => Promise<string | null>
}
