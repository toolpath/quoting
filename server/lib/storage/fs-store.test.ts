import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FileSystemObjectStore } from './fs-store'
import type { ObjectStore } from './object-store'

const bytes = (text: string) => new TextEncoder().encode(text)
const text = (data: Uint8Array | null) => (data ? new TextDecoder().decode(data) : null)

describe('FileSystemObjectStore', () => {
  let root: string
  // Typed as the interface: the store has to satisfy the contract every caller sees, including the
  // `contentType` argument it happens not to use.
  let store: ObjectStore

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'fs-store-'))
    store = new FileSystemObjectStore(root)
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('round-trips bytes through a nested key, creating directories as needed', async () => {
    await store.put('orgs/o1/parts/p1/report.json', bytes('{"ok":true}'), 'application/json')
    expect(text(await store.get('orgs/o1/parts/p1/report.json'))).toBe('{"ok":true}')
  })

  it('answers a miss with null rather than throwing', async () => {
    expect(await store.get('orgs/o1/parts/p1/missing')).toBeNull()
    expect(await store.exists('orgs/o1/parts/p1/missing')).toBe(false)
  })

  it('reports existence without fetching', async () => {
    await store.put('a/b', bytes('x'), 'text/plain')
    expect(await store.exists('a/b')).toBe(true)
  })

  it('deletes a key, and a missing one is a no-op', async () => {
    await store.put('a/b', bytes('x'), 'text/plain')
    await store.delete('a/b')
    expect(await store.exists('a/b')).toBe(false)
    await expect(store.delete('a/b')).resolves.toBeUndefined()
  })

  it('wipes everything under a prefix but nothing beside it', async () => {
    await store.put('orgs/o1/parts/p1/a', bytes('1'), 'text/plain')
    await store.put('orgs/o1/parts/p1/nested/b', bytes('2'), 'text/plain')
    await store.put('orgs/o1/parts/p2/c', bytes('3'), 'text/plain')

    await store.deletePrefix('orgs/o1/parts/p1/')

    expect(await store.exists('orgs/o1/parts/p1/a')).toBe(false)
    expect(await store.exists('orgs/o1/parts/p1/nested/b')).toBe(false)
    expect(await store.exists('orgs/o1/parts/p2/c')).toBe(true)
  })

  it('does not presign — the filesystem has no public URL', async () => {
    expect(await store.presignGet('a/b')).toBeNull()
  })

  it('refuses a key that would escape the root', async () => {
    await expect(store.put('../escape', bytes('x'), 'text/plain')).rejects.toThrow(
      /escapes the root/,
    )
  })
})
