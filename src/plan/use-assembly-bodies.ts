import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { fetchAssemblyBodies, type AssemblyBody, type QuoteAssemblyEvent } from '../api'
import { engineRead, URGENT } from './read-queue'

/*
  The bodies of an assembly's file, read fresh: what a stock body is chosen from (the part's page)
  and where its parts' copies are drawn (the Plan page's viewer). Those reading them at once share
  one request. A reload is the assembly's, not the caller's: a stock body chosen on the part's page
  has the viewer read the bodies again too, so the copy drawn as stock is the one chosen; and a
  shape's display mesh landing, as the quote's stream says (`noteMeshes`), has them read again, so
  the shape is drawn from it.
*/

/** The bodies as read: none, with why, where they could not be. */
interface BodiesRead {
  bodies: ReadonlyArray<AssemblyBody>
  error: string | null
}

/** One read of an assembly's bodies, shared by everyone reading them at its version. */
interface SharedRead {
  promise: Promise<BodiesRead>
  readers: number
  settled: boolean
  controller: AbortController
}

/**
 * The reads under way or landed, by assembly and version: kept while anyone reads them, so a
 * reader mounted again, or the assembly reloaded, reads afresh.
 */
const reads = new Map<string, SharedRead>()

const readKey = (assemblyId: string, version: number) => `${assemblyId}@${version}`

/** The assembly's read at `version`, joined, or started for the first reader. */
const joinRead = (assemblyId: string, version: number): SharedRead => {
  const key = readKey(assemblyId, version)
  const held = reads.get(key)
  if (held) {
    held.readers += 1
    return held
  }
  const controller = new AbortController()
  const read: SharedRead = {
    readers: 1,
    settled: false,
    controller,
    promise: engineRead((signal) => fetchAssemblyBodies(assemblyId, signal), {
      urgent: URGENT,
      signal: controller.signal,
    })
      .then(
        (bodies): BodiesRead => {
          if (reads.get(key) === read) {
            landMeshes(assemblyId, meshesOf(bodies))
          }
          return { bodies, error: null }
        },
        (err: unknown): BodiesRead => ({
          bodies: [],
          error: err instanceof Error ? err.message : 'Could not read the file’s bodies.',
        }),
      )
      .finally(() => {
        read.settled = true
      }),
  }
  reads.set(key, read)
  return read
}

/** A reader gone: the last one forgets the read, and cuts it off if it is still under way. */
const leaveRead = (assemblyId: string, version: number, read: SharedRead) => {
  read.readers -= 1
  if (read.readers > 0) {
    return
  }
  if (!read.settled) {
    read.controller.abort()
  }
  const key = readKey(assemblyId, version)
  if (reads.get(key) === read) {
    reads.delete(key)
  }
}

/** A shape's display mesh status by its shape index, as bodies or the stream say it. */
type Meshes = Map<number, AssemblyBody['meshStatus']>

const meshesOf = (bodies: ReadonlyArray<AssemblyBody>): Meshes =>
  new Map(
    bodies.flatMap((body) =>
      body.shapeIndex === null ? [] : [[body.shapeIndex, body.meshStatus]],
    ),
  )

/** Each assembly's shapes' meshes as its bodies last read them: the news `noteMeshes` looks for. */
const heldMeshes = new Map<string, Meshes>()

/** What the stream last told of an assembly's meshes while its bodies were being read. */
const toldMeshes = new Map<string, QuoteAssemblyEvent['meshes']>()

/** Whether the stream tells of a shape the bodies list standing otherwise than they say. */
const isNews = (held: Meshes, told: QuoteAssemblyEvent['meshes']): boolean =>
  told.some(
    ({ shapeIndex, meshStatus }) => held.has(shapeIndex) && held.get(shapeIndex) !== meshStatus,
  )

/**
 * An assembly's bodies landed, its meshes held as they say: where the stream told otherwise while
 * they were read — a mesh landing during a reload — they are read once more.
 */
const landMeshes = (assemblyId: string, landed: Meshes) => {
  heldMeshes.set(assemblyId, landed)
  const told = toldMeshes.get(assemblyId)
  toldMeshes.delete(assemblyId)
  if (told && isNews(landed, told)) {
    reloadBodies(assemblyId)
  }
}

/** Each assembly's reloads so far, shared by every reader of its bodies. */
const versions = new Map<string, number>()
const listeners = new Set<() => void>()

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Read the assembly's bodies again, wherever they are read. */
const reloadBodies = (assemblyId: string) => {
  // Its meshes are news no more until the read again lands.
  heldMeshes.delete(assemblyId)
  const version = versions.get(assemblyId) ?? 0
  // Not to be joined again: its readers leave it for the next.
  reads.delete(readKey(assemblyId, version))
  versions.set(assemblyId, version + 1)
  listeners.forEach((listener) => listener())
}

/**
 * The assembly's shapes' display meshes as the quote's stream tells them (its `assembly` event):
 * where one stands otherwise than its bodies, as last read, say — a mesh landed — they are read
 * again wherever they are read. Told while they are being read, it is compared as the read lands
 * (`landMeshes`). Nothing for an assembly whose bodies nobody reads: their next read is fresh.
 */
export const noteMeshes = ({
  assemblyId,
  meshes,
}: Pick<QuoteAssemblyEvent, 'assemblyId' | 'meshes'>): void => {
  const held = heldMeshes.get(assemblyId)
  if (!held) {
    // Being read: compared once the read lands, which may be from before this news.
    const read = reads.get(readKey(assemblyId, versions.get(assemblyId) ?? 0))
    if (read && !read.settled) {
      toldMeshes.set(assemblyId, meshes)
    }
    return
  }
  if (isNews(held, meshes)) {
    reloadBodies(assemblyId)
  }
}

/** Forget every read and what it held: for tests. */
export const forgetAssemblyBodies = () => {
  reads.clear()
  versions.clear()
  heldMeshes.clear()
  toldMeshes.clear()
}

/**
 * The bodies of an assembly's file, read fresh: null while read, or with why they could not be.
 * Callers of the same assembly share one request; `reload` reads them again for them all.
 */
export const useAssemblyBodies = (
  assemblyId: string | null,
): {
  bodies: ReadonlyArray<AssemblyBody> | null
  error: string | null
  reload: () => void
} => {
  const version = useSyncExternalStore(subscribe, () =>
    assemblyId ? (versions.get(assemblyId) ?? 0) : 0,
  )
  const [read, setRead] = useState<(BodiesRead & { assemblyId: string }) | null>(null)
  useEffect(() => {
    if (!assemblyId) {
      return
    }
    let live = true
    const shared = joinRead(assemblyId, version)
    void shared.promise.then((landed) => {
      if (live) {
        setRead({ assemblyId, ...landed })
      }
    })
    return () => {
      live = false
      leaveRead(assemblyId, version, shared)
    }
  }, [assemblyId, version])
  const reload = useCallback(() => {
    if (assemblyId) {
      reloadBodies(assemblyId)
    }
  }, [assemblyId])
  // Another assembly's bodies, read before this one's, are not this one's.
  const own = read?.assemblyId === assemblyId ? read : null
  return { bodies: own?.bodies ?? null, error: own?.error ?? null, reload }
}
