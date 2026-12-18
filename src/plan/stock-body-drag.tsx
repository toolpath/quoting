import {
  DragOverlay,
  MouseSensor,
  pointerWithin,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DndContextProps,
} from '@dnd-kit/core'
import { DotsSixVerticalIcon } from '@phosphor-icons/react'
import { cn, Tooltip } from '@toolpath/ui'
import { useMemo, useState, type FC, type ReactNode } from 'react'
import type { PartSummary } from '../api'
import { holdStock, useDraftStore, useHeldAssemblyBodies } from './part-drafts'
import { bodyStockAt, takesStockBody } from './stock-body-picker'

/*
  A part's row in a split assembly's tree dragged onto another's, or a body not quoted dragged onto
  a part: that body held as the part's stock in its draft (`docs/specs/assemblies.md`, Plan page),
  as the other's stock picker would choose it, until the assembly's Apply. Its own drag, apart from each part's folders and pins: the assembly's tree holds this one
  (`AssemblyTree`'s `DndContext`), and each part's subtree its own, which takes nothing from it. A
  part is picked up by its grip alone, so no press in its subtree starts this drag, and none here
  starts one of its folders'.
*/

/**
 * What the assembly's tree carries: a body of the file, from a part's place (its own body, `key`
 * its part's id) or a body not quoted (`key` `shape:<index>`), with what the ghost calls it.
 */
export interface CarriedBody {
  key: string
  bodyIndex: number
  label: string
}

/** Whether a draggable's data is a body, as `BodyGrip` carries it. */
const isCarriedBody = (data: unknown): data is CarriedBody =>
  typeof data === 'object' &&
  data !== null &&
  'key' in data &&
  typeof data.key === 'string' &&
  'bodyIndex' in data &&
  typeof data.bodyIndex === 'number' &&
  'label' in data &&
  typeof data.label === 'string'

/** A body drop refused, under the part it was dropped on: why, in words. */
interface DropRefusal {
  partId: string
  message: string
}

/** How long a touch is held, or how far a mouse moves, before it is a drag: as a folder's. */
const HOLD_MS = 150
const SLOP_PX = 6

/** The drag of a part's body onto another part, for the assembly's tree. */
export interface StockBodyDrag {
  /** What part `partId`'s place carries: its own body; null where it can't be carried. */
  carriedOf: (partId: string) => CarriedBody | null
  /** Whether a body not quoted can be picked up now: the revision open, the assembly in Plan Part. */
  canCarry: boolean
  /** Whether part `partId` takes what is carried now. */
  accepts: (partId: string) => boolean
  carried: CarriedBody | null
  refusal: DropRefusal | null
  /** For the tree's `DndContext`. */
  context: Pick<
    DndContextProps,
    'sensors' | 'collisionDetection' | 'onDragStart' | 'onDragEnd' | 'onDragCancel'
  >
}

/**
 * The assembly's body drag: a part's own body carried onto another part, which takes it where its
 * stock picker would offer it (`takesStockBody`, the parts' stocks as their drafts hold them) and
 * it is in Plan Part, the revision open. Let go there, it is held in that part's draft as its stock
 * (`holdStock`), marked held in the tree and sent with the assembly's next Apply; where its draft
 * can't take it, why is said under the part.
 */
export const useStockBodyDrag = ({
  parts,
  locked,
}: {
  parts: ReadonlyArray<PartSummary>
  locked: boolean
}): StockBodyDrag => {
  const store = useDraftStore()
  const partIds = useMemo(() => parts.map((part) => part.id), [parts])
  const { bodies } = useHeldAssemblyBodies(store, parts[0]?.assemblyId ?? null, partIds)
  const [carried, setCarried] = useState<CarriedBody | null>(null)
  const [refusal, setRefusal] = useState<DropRefusal | null>(null)
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: SLOP_PX } }),
    useSensor(TouchSensor, { activationConstraint: { delay: HOLD_MS, tolerance: SLOP_PX } }),
  )
  const inSetup = (partId: string) => parts.find((part) => part.id === partId)?.stage === 'setup'
  const canCarry = !locked && store !== null && parts[0]?.stage === 'setup'
  const carriedOf = (partId: string): CarriedBody | null => {
    const bodyIndex = canCarry
      ? bodies?.find((body) => body.ownPartId === partId)?.index
      : undefined
    return bodyIndex === undefined
      ? null
      : {
          key: partId,
          bodyIndex,
          label: parts.find((part) => part.id === partId)?.name ?? '',
        }
  }
  const accepts = (partId: string) =>
    carried !== null &&
    bodies !== null &&
    inSetup(partId) &&
    takesStockBody(bodies, partId, carried.bodyIndex)
  const drop = (partId: string, bodyIndex: number) => {
    if (!store || !bodies) {
      return
    }
    const name = parts.find((part) => part.id === partId)?.name ?? 'The part'
    const message = holdStock(store, partId, name, {
      policy: bodyStockAt(bodies, bodyIndex),
      profileId: null,
    })
    if (message) {
      setRefusal({ partId, message })
    }
  }
  return {
    carriedOf,
    canCarry,
    accepts,
    carried,
    refusal,
    context: {
      sensors,
      collisionDetection: pointerWithin,
      onDragStart: ({ active }) => {
        setRefusal(null)
        const data = active.data.current
        setCarried(isCarriedBody(data) ? data : null)
      },
      onDragEnd: ({ over }) => {
        const partId: unknown = over?.data.current?.partId
        const target = typeof partId === 'string' ? partId : null
        const body = carried
        setCarried(null)
        if (body && target && accepts(target)) {
          drop(target, body.bodyIndex)
        }
      },
      onDragCancel: () => setCarried(null),
    },
  }
}

/**
 * A part's place in the assembly's tree, as the body drag sees it: dropped on, lit while it takes
 * what is carried, and carried by its grip, at its row's left, where it has a body to carry. A
 * refused drop is said under it.
 */
export const PartPlace: FC<{
  partId: string
  drag: StockBodyDrag | undefined
  className?: string
  children: ReactNode
}> = ({ partId, drag, className, children }) => {
  const accepts = drag?.accepts(partId) ?? false
  const { setNodeRef, isOver } = useDroppable({
    id: `body-drop:${partId}`,
    data: { partId },
    disabled: !accepts,
  })
  const carried = drag?.carriedOf(partId) ?? null
  const refusal = drag?.refusal?.partId === partId ? drag.refusal.message : null
  return (
    <div
      ref={setNodeRef}
      className={cn(
        'group/place relative rounded',
        accepts && 'ring-1 ring-info/60',
        accepts && isOver && 'bg-info/10 ring-2 ring-info',
        className,
      )}
      {...(accepts ? { 'data-stock-target': true } : {})}
    >
      {carried ? <BodyGrip carried={carried} lifted={drag?.carried?.key === partId} /> : null}
      {children}
      {refusal ? (
        <p role="alert" className="px-2 pb-1 text-xs text-danger">
          {refusal}
        </p>
      ) : null}
    </div>
  )
}

/**
 * What picks a body up: a grip in the gutter at its row's left, shown as the row (in a
 * `group/place`) is pointed at. The pointer's only — the keyboard chooses a stock body in the
 * part's stock picker — so it is no control, and the draggable's attributes are not spread on it.
 */
export const BodyGrip: FC<{ carried: CarriedBody; lifted: boolean }> = ({ carried, lifted }) => {
  const { setNodeRef, listeners } = useDraggable({ id: `body:${carried.key}`, data: carried })
  return (
    <Tooltip tip="Drag onto a part to make this its stock">
      <span
        ref={setNodeRef}
        {...listeners}
        data-body-grip={carried.key}
        aria-hidden
        className={cn(
          'absolute -left-2.5 top-1.5 z-10 flex h-5 w-2.5 cursor-grab touch-none items-center justify-center rounded text-gray-300 opacity-0 transition hover:bg-gray-100 group-hover/place:opacity-100 dark:text-zinc-500 dark:hover:bg-zinc-800',
          lifted && 'opacity-100',
        )}
      >
        <DotsSixVerticalIcon weight="bold" className="size-3 shrink-0" />
      </span>
    </Tooltip>
  )
}

/** Under the pointer while a body is carried: its name, and that it would be stock. */
export const CarriedBodyGhost: FC<{ drag: StockBodyDrag | undefined }> = ({ drag }) => {
  return (
    <DragOverlay dropAnimation={null}>
      {drag?.carried ? (
        <div
          aria-hidden
          className="w-fit max-w-64 cursor-grabbing select-none truncate rounded-md bg-gray-600 px-2 py-0.5 text-xs font-medium text-white shadow-md dark:bg-zinc-100 dark:text-zinc-900"
        >
          {drag.carried.label}
          <span className="ml-1 text-2xs font-normal opacity-70">— as stock</span>
        </div>
      ) : null}
    </DragOverlay>
  )
}
