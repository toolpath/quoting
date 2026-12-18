import { useEffect, useMemo, useReducer, type FC } from 'react'
import {
  PartCollection,
  SceneLabel,
  bodyColors,
  collectionBounds,
  collectionItemAnchor,
  useViewerControls,
  type PartCollectionItem,
  type PartPick,
} from '@toolpath/viewer'
import { engineGeometryCache, type EngineGeometryResource } from '@toolpath/viewer/engine'
import type { AssemblyToolState } from '../estimate/viewer-toolbar-controls'
import type { DrawnIdsStore } from './drawn-round'
import { PartAxes, PartGrid } from './part-furniture'
import type { CollectionExplode } from './use-collection-explode'
import type { BufferGeometry } from 'three'
import {
  BODY_PART_MODE,
  bodyAppearance,
  copiesLabel,
  copyId,
  isIdentity,
  overviewAppearance,
  partModeAppearance,
  type AssemblyCopy,
  type AssemblyModel,
} from './assembly-items'

/*
  An assembly's parts in the viewer, one mesh per copy of each part: the part's own Engine mesh, in
  the CAD coordinates the file put it in, shared by its copies, each placed where the file places
  it, so the parts lie together as they do in the file. Loaded only behind the viewer's lazy
  boundaries, with the rest of three.js.
*/

/**
 * How long a part's mesh stays held after the scene stops showing it: long enough for the Plan
 * page opened again — back from a part's Estimate page, say — to take it up again rather than
 * read it afresh. The viewer's shared cache keeps only a few meshes nobody holds.
 */
const HANDOFF_MS = 30_000

interface LoadedPart extends AssemblyModel {
  geometry: BufferGeometry
}

/**
 * Each part's mesh, from the viewer's shared cache — the one `EnginePart` reads, so a part drawn
 * here and then planned is not read twice. `pending` while any is still loading; a mesh that
 * cannot be read leaves its part out.
 */
const useCachedMeshes = (
  models: ReadonlyArray<AssemblyModel>,
): { items: ReadonlyArray<LoadedPart>; pending: boolean } => {
  const resources = useMemo(
    () => models.map((part) => ({ part, resource: engineGeometryCache.get(part.model) })),
    [models],
  )
  useEffect(() => {
    const held: Array<EngineGeometryResource> = resources.map(({ resource }) => resource)
    held.forEach((resource) => engineGeometryCache.retain(resource))
    return () => {
      // oxlint-disable-next-line eslint-react/web-api-no-leaked-timeout -- the release is meant to outlive the unmount: the next view takes the meshes over within HANDOFF_MS, and nothing is left to cancel it
      setTimeout(
        () => held.forEach((resource) => engineGeometryCache.release(resource)),
        HANDOFF_MS,
      )
    }
  }, [resources])
  const [settled, settle] = useReducer((count: number) => count + 1, 0)
  useEffect(() => {
    let live = true
    const wake = () => {
      if (live) {
        settle()
      }
    }
    for (const { resource } of resources) {
      if (resource.status === 'pending') {
        void resource.promise.then(wake, wake)
      }
    }
    return () => {
      live = false
    }
  }, [resources])
  return useMemo(
    () => ({
      items: resources.flatMap(({ part, resource }) =>
        resource.status === 'fulfilled' && resource.geometry
          ? [{ ...part, geometry: resource.geometry }]
          : [],
      ),
      pending: resources.some(({ resource }) => resource.status === 'pending'),
    }),
    // `settled` is the resources' statuses changing, which they do in place.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [resources, settled],
  )
}

const LABEL_CLASS =
  'rounded bg-white/90 px-1 py-0.5 text-xs font-medium text-gray-600 shadow-sm dark:bg-zinc-900/90 dark:text-zinc-100'

/**
 * A copy of a part as the collection draws it, where its file places it; its first copy drawn
 * labelled ×N over the top of its box where the copies don't show its count (`copiesLabel`): the
 * label is the item's own, so it is placed, and hidden, with it.
 */
const itemOf = (
  { id, model, geometry, count, copies }: LoadedPart,
  copy: AssemblyCopy,
  first: boolean,
  appearance: Omit<PartCollectionItem, 'id' | 'model' | 'geometry'>,
): PartCollectionItem => {
  const item: PartCollectionItem = {
    id: copyId(id, copy),
    model,
    geometry,
    ...(isIdentity(copy.placement) ? {} : { placement: copy.placement }),
    ...appearance,
  }
  const text = first ? copiesLabel(count, copies.length) : null
  if (!text) {
    return item
  }
  const { x, y, z } = collectionItemAnchor(item)
  return {
    ...item,
    children: (
      <SceneLabel kind="assembly-count" position={[x, y, z]} text={text} className={LABEL_CLASS} />
    ),
  }
}

/** Which modes the viewer has framed already: each is framed the first time it is shown, only. */
export type FramedModes = Set<'assembly' | 'part'>

/** The assembly's Explode, as the shell holds it: assembly mode only. */
export type AssemblyExplode = Pick<CollectionExplode, 'shown' | 'motion' | 'close'>

/**
 * The assembly's parts in the Plan page's one viewer, in both its modes, as one collection whose
 * items — a part's copies, each where its file places it — change look with `activeId`, never
 * remounted:
 *
 * - **Assembly mode** (`activeId` null): every copy of a part in the part's colour, a part not made
 *   faded, picked to plan the part (`onPickPart`); a body not quoted (`AssemblyModel.body`) in the
 *   body's grey and edges (`bodyAppearance`), picked to select its row in the tree (`onPickBody`), never marked by a pick, drawn once every mesh has loaded and framed on
 *   them all the first time it is once the file's bodies have settled (`bodiesSettled`), so the
 *   frame takes in every copy. Pulled apart while `explode` is shown, each copy along the
 *   viewer's default offsets, its label and picks with it; a pick collapses it first.
 * - **Part mode**: every copy but the planned part's own — its own body's first, the mesh its page
 *   draws; its one copy, at the identity, while the bodies are read — of the assembly round it:
 *   the collection's `subject` is the planned part, drawn outside it by its page, so every item is
 *   the assembly (`partModeAppearance`; the copy it is cut from, its stock body's first,
 *   `STOCK_APPEARANCE`; a body not quoted in the body's grey, `BODY_PART_MODE`), turned with the part, since they are drawn in its fixtured group, but inert (the viewer's) and
 *   out of framing, the grid and the turn's centre — all of which stay the planned part's, as they
 *   are for a part alone. Hidden, labels and all, while `hidden`: the Assembly toggle is off, or
 *   the part isolates its selection.
 */
export const AssemblyParts: FC<{
  models: ReadonlyArray<AssemblyModel>
  activeId: string | null
  /**
   * In part mode, the part whose shape the planned part is cut from: its stock, while the file's
   * bodies — which say which copy — are still read.
   */
  stockId?: string | null | undefined
  hidden?: boolean
  onPickPart: (partId: string) => void
  /** A body not quoted picked in assembly mode, by its shape: its row selected. None, inert. */
  onPickBody?: ((shapeIndex: number) => void) | undefined
  /** The viewer's framed modes, kept across both: assembly mode adds itself once framed. */
  framed: FramedModes
  /**
   * Whether the file's bodies have been read, or could not be: until then each part is one copy at
   * the identity, so assembly mode is not framed yet.
   */
  bodiesSettled: boolean
  /**
   * Handed the ids of the items drawn round the part planned (part mode), exactly what `hidden`
   * hides; none in assembly mode, or once unmounted. The toolbar offers Assembly only for some.
   */
  drawnRound?: DrawnIdsStore | undefined
  /**
   * Handed the ids of the items drawn in assembly mode; none in part mode, or once unmounted. The
   * assembly's Explode is offered only for two or more.
   */
  drawnWhole?: DrawnIdsStore | undefined
  /** The assembly's Explode: drawn apart in assembly mode while shown, never in part mode. */
  explode?: AssemblyExplode | undefined
  /**
   * Assembly mode's grid and axes, drawn as the collection's own so they are sized to its items
   * as placed — and, while exploded, pulled apart. Part mode's are its part's.
   */
  furniture?: AssemblyToolState | undefined
}> = ({
  models,
  activeId,
  stockId = null,
  hidden = false,
  onPickPart,
  onPickBody,
  framed,
  bodiesSettled,
  drawnRound,
  drawnWhole,
  explode,
  furniture,
}) => {
  const { items, pending } = useCachedMeshes(models)
  const whole = activeId === null
  /*
    The parts' colours, by shape: every shape of the file up to the last drawn keeps its place, a
    body not quoted among them, so marking or unmarking one never moves another part's colour. A
    part whose shape the file's bodies don't say yet takes one after them.
  */
  const colors = useMemo(() => {
    const top = Math.max(-1, ...models.flatMap(({ shapeIndex }) => shapeIndex ?? []))
    const colors = bodyColors<number | string>([
      ...Array.from({ length: top + 1 }, (_, shapeIndex) => shapeIndex),
      ...models.flatMap(({ id, shapeIndex }) => (shapeIndex === null ? [id] : [])),
    ])
    return new Map(models.map(({ id, shapeIndex }) => [id, colors.get(shapeIndex ?? id)]))
  }, [models])
  const ready = !pending && items.length > 0
  const shown = useMemo((): Array<PartCollectionItem> => {
    if (whole) {
      // Not drawn until the assembly is whole.
      return ready
        ? items.flatMap((part, index) => {
            const appearance = part.body
              ? bodyAppearance(index)
              : overviewAppearance(part, colors.get(part.id) ?? 0xffffff, index)
            return part.copies.map((copy, n) => itemOf(part, copy, n === 0, appearance))
          })
        : []
    }
    return items.flatMap((part) =>
      part.copies
        .filter((copy) => !(part.id === activeId && copy.own))
        .map((copy, n) => {
          const stock = copy.body === null ? part.id === stockId : copy.stockFor.includes(activeId)
          return itemOf(
            part,
            copy,
            n === 0,
            part.body && !stock
              ? BODY_PART_MODE
              : partModeAppearance(stock, colors.get(part.id) ?? 0xffffff),
          )
        }),
    )
  }, [whole, ready, items, colors, activeId, stockId])
  /** Each item's part, for a pick: a part's id to plan, or a body's shape to select. */
  const partOf = useMemo(
    () =>
      new Map(
        items.flatMap((part) =>
          part.copies.map((copy): [string, AssemblyModel] => [copyId(part.id, copy), part]),
        ),
      ),
    [items],
  )
  // Framed on the whole assembly, its copies placed, the first time assembly mode shows it whole,
  // as a viewer of its own would be — from its start, then on them all — and never again under the
  // person.
  const controls = useViewerControls()
  const frameNow = whole && bodiesSettled && shown.length > 0 && !framed.has('assembly')
  useEffect(() => {
    if (frameNow) {
      framed.add('assembly')
      controls.reset()
      controls.frameBox(collectionBounds(shown))
    }
  }, [frameNow, framed, controls, shown])
  useEffect(() => {
    drawnRound?.set(whole ? [] : shown.map(({ id }) => id))
  }, [drawnRound, whole, shown])
  useEffect(() => () => drawnRound?.set([]), [drawnRound])
  useEffect(() => {
    drawnWhole?.set(whole ? shown.map(({ id }) => id) : [])
  }, [drawnWhole, whole, shown])
  useEffect(() => () => drawnWhole?.set([]), [drawnWhole])
  const close = explode?.close
  const onPick = useMemo(
    () =>
      whole
        ? (id: string, pick: PartPick) => {
            const part = partOf.get(id)
            if (pick.doubled || !part) {
              return
            }
            if (part.body) {
              // Its row in the tree selected: the assembly stays as it is drawn.
              if (part.shapeIndex !== null) {
                onPickBody?.(part.shapeIndex)
              }
              return
            }
            // Back together before the part opens, rather than as it goes.
            close?.()
            onPickPart(part.id)
          }
        : undefined,
    [whole, onPickPart, onPickBody, partOf, close],
  )
  const motion = whole && explode?.shown ? explode.motion : null
  return (
    <PartCollection
      items={shown}
      subject={activeId}
      assembly={{ visible: !hidden }}
      {...(onPick === undefined ? {} : { onPick })}
      // The viewer's own offsets: every copy apart from the others, nearest the middle first.
      {...(motion ? { explode: { amount: motion } } : {})}
    >
      {whole && furniture?.grid ? <PartGrid /> : null}
      {whole && furniture?.axes ? <PartAxes /> : null}
    </PartCollection>
  )
}
