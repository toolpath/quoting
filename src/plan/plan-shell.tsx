import {
  Fragment,
  Suspense,
  lazy,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FC,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import type { ViewerHandle } from '@toolpath/viewer'
import { partMarked } from '@toolpath/quoting'
import { machineProfileApi, type PartSummary } from '../api'
import { useProfiles } from '../profiles/use-profiles'
import { Loading } from '../common/loading'
import { ViewerErrorBoundary, retriedChunk } from '../estimate/part-viewer'
import { DEFAULT_ASSEMBLY_TOOLS } from '../estimate/viewer-toolbar-controls'
import { createAssemblyShownStore, useAssemblyShown } from '../viewer/assembly-shown'
import { createDrawnIds, useDrawnIds } from '../viewer/drawn-round'
import { useCollectionExplode } from '../viewer/use-collection-explode'
import {
  ViewerSlotContext,
  createPartStore,
  usePublishedPart,
  type ViewerSlot,
} from '../viewer/viewer-slot'
import type { OnSlot } from './assembly-tree'
import { DraftStoreProvider, PartDraftHost, createDraftStore } from './part-drafts'
import { TreeSlotsProvider, type PartRefusal, type TreeMarking, type TreeSlots } from './tree-slots'
import type { PlanAssembly } from './use-plan-draft'

/** Three.js, the viewer and the assembly's reads, off the quote's other pages; fetched again by Retry. */
const PlanCanvas = retriedChunk(async () => (await import('../viewer/plan-canvas')).PlanCanvas)

/** Assembly mode's bar, from the viewer package, with three.js. */
const AssemblyTools = lazy(async () => {
  const { AssemblyTools } = await import('../viewer/assembly-tools')
  return { default: AssemblyTools }
})

/** A split assembly's tree, with the parts' pages, off the quote's other pages. */
const AssemblyTreePanel = lazy(async () => {
  const { AssemblyTreePanel } = await import('./assembly-tree')
  return { default: AssemblyTreePanel }
})

/** Nothing to do: the assembly is open already. */
const STAY = () => undefined

/** Nothing to read again: no quote round the shell. */
const UNREAD = () => undefined

/**
 * The shell's one viewer, drawing what the part planned has published (`slot.parts`): the only
 * part of the shell that draws again as the page publishes — a hover, a selection — or as the
 * Assembly toggle turns (`slot.assemblyShown`), so the parts' pages are not handed anything new
 * for it.
 *
 * The part drawn as planned is the one whose page has published, else the one asked for. A switch
 * draws the part going until the part coming publishes, in the same commit, so the viewer is never
 * handed the one part's id with the other's report. A part alone's viewer waits for its page to
 * have something to draw, then stays.
 *
 * In assembly mode no part's page has a bar up, so this puts the assembly's over the canvas
 * (`AssemblyTools`) and holds what it works: its grid and axes, and its Explode, every body drawn
 * pulled apart from the others. Explode is there for two bodies drawn or more, and collapses at
 * once as the bodies drawn change or a part is opened. Held here rather than by the shell, so a
 * press draws again only the canvas and the bar, not the parts' pages.
 */
const ShellCanvas: FC<{
  slot: ViewerSlot
  assembly: boolean
  parts: ReadonlyArray<PartSummary>
  activeId: string | null
  onPickPart: (partId: string) => void
  onPickBody: (shapeIndex: number) => void
}> = ({ slot, assembly, parts, activeId, onPickPart, onPickBody }) => {
  const published = usePublishedPart(slot.parts)
  const assemblyShown = useAssemblyShown(slot.assemblyShown)
  const drawn = activeId === null ? null : (published?.partId ?? activeId)
  const [kept, keep] = useState(false)
  if (!kept && (assembly || published?.scene)) {
    keep(true)
  }
  const whole = assembly && activeId === null
  // The ids the canvas draws in assembly mode: what Explode pulls apart.
  const [drawnWhole] = useState(createDrawnIds)
  const bodies = useDrawnIds(drawnWhole)
  const explode = useCollectionExplode({ available: whole && bodies.length >= 2, source: bodies })
  const [tools, setTools] = useState(DEFAULT_ASSEMBLY_TOOLS)
  return kept ? (
    <div className="absolute inset-0">
      {/* A failure is shown for the part it was drawing: another part tries again. */}
      <ViewerErrorBoundary resetKey={drawn}>
        <Suspense fallback={<Loading extent="panel" />}>
          <PlanCanvas
            viewerRef={slot.viewerRef}
            assembly={assembly}
            parts={parts}
            activeId={drawn}
            part={published}
            onPickPart={onPickPart}
            onPickBody={onPickBody}
            // A part alone ×1 has no assembly to hide, whatever the toggle was left at.
            assemblyShown={!assembly || assemblyShown}
            drawnRound={slot.drawnRound}
            drawnWhole={drawnWhole}
            explode={explode}
            assemblyTools={tools}
          />
        </Suspense>
      </ViewerErrorBoundary>
      {/* Where a part's bar goes, while no part is planned. */}
      {whole && slot.overlay
        ? createPortal(
            // A bar that cannot load leaves the canvas as it is, with no message over it.
            <ViewerErrorBoundary quiet>
              <Suspense fallback={null}>
                <AssemblyTools
                  explode={{
                    pressed: explode.enabled || explode.active,
                    // Nothing to pull apart, or no motion to pull it with (not loaded, or failed).
                    disabled: bodies.length < 2 || explode.motion === null,
                    onToggle: explode.toggle,
                  }}
                  state={tools}
                  onChange={setTools}
                  viewerRef={slot.viewerRef}
                />
              </Suspense>
            </ViewerErrorBoundary>,
            slot.overlay,
          )
        : null}
    </div>
  ) : null
}

/**
 * An assembly's Plan page around whichever of its modes and parts is open: its one viewer, kept
 * across part switches and mode switches for as long as the assembly is shown, and the page over
 * it — every part's (`page`), each mounted for as long as the assembly is shown, and in assembly
 * mode `AssemblyPlan` (`children`).
 *
 * The active part's page publishes what it draws (`usePublishPart`, through `PartViewer`) rather
 * than drawing it: its part, overlays and handlers, as props and data. Its toolbar, hover card and
 * playback bar go over the canvas (`overlay`). Its report comes from the reads the page shares
 * (`readPartReport`), so the part published is never another's. The other parts' pages draw only
 * their subtree in the assembly's tree, and keep what they had open, selected and picked for when
 * they are active again.
 *
 * A split assembly's tree is the shell's (`AssemblyTreePanel`), kept in both modes: each part's
 * page draws its own subtree in its place (`TreeSlots`). Any press or focus in a part's subtree
 * makes it the active part at once (`activate`): from another part, the address's place in history
 * is taken (`onSwitchPart`); from assembly mode, a place is added (`onPickPart`).
 *
 * Each part's plan draft is kept here too, by a host of its own (`PartDraftHost`): a part switch
 * keeps every part's edits and Undo history, and the part's page reads its own (`usePartDraft`).
 * An assembly's Apply takes every part's edits from its host.
 *
 * Only the parts marked have a page and a host: a part not marked is a body of the file, listed
 * with the others in the tree, where it is marked. An assembly with none marked is its tree and its
 * assembly mode alone.
 *
 * A part alone ×1 is this with one part: no assembly read, no ghosts, no assembly tree, its viewer
 * mounted once its page has something to draw, exactly as a part alone's was; one host, its draft
 * its own.
 */
export const PlanShell: FC<{
  /** The assembly's parts, in list order, those not marked among them; a part alone ×1, that part. */
  parts: ReadonlyArray<PartSummary>
  /** A split assembly: its other parts round the part planned, or every part in assembly mode. */
  assembly: boolean
  /** The part planned (part mode), or null: assembly mode. */
  activeId: string | null
  /** A part picked on the model, or in the tree, in assembly mode: a place in history added. */
  onPickPart: (part: PartSummary) => void
  /** Another part made active in part mode: its place in history taken. Else `onPickPart`. */
  onSwitchPart?: (part: PartSummary) => void
  /** The tree's root pressed in part mode: assembly mode. */
  onOpenAssembly?: () => void
  /** The revision is closed: the plans are shown, not edited. */
  locked: boolean
  /** Re-read the quote: a stock body dragged in the tree moved the parts' counts. */
  onChanged?: () => void
  /** Each part's page, mounted for as long as the assembly is shown; `active` for the part planned. */
  page?: ((part: PartSummary, active: boolean) => ReactNode) | undefined
  children?: ReactNode
}> = ({
  parts,
  assembly,
  activeId,
  onPickPart,
  onSwitchPart = onPickPart,
  onOpenAssembly = STAY,
  locked,
  onChanged = UNREAD,
  page,
  children,
}) => {
  const [store] = useState(createPartStore)
  const [drafts] = useState(createDraftStore)
  // The parts planned: those marked. A part not marked is a body, with no page or draft.
  const marked = useMemo(() => parts.filter(partMarked), [parts])
  // Each part's assembly, as its draft applies it: the other parts' edits taken from their hosts.
  const assemblies = useMemo(
    () =>
      new Map(
        marked.map((part): [string, PlanAssembly | null] => [
          part.id,
          assembly
            ? {
                id: part.assemblyId,
                others: marked.filter((other) => other.id !== part.id),
                live: () => drafts.heldPlans(part.id),
              }
            : null,
        ]),
      ),
    [marked, assembly, drafts],
  )
  // The part open: its reads go first, as the page opens and as it moves to another.
  useLayoutEffect(() => {
    drafts.setActive(activeId)
  }, [drafts, activeId])
  const viewerRef = useRef<ViewerHandle | null>(null)
  const [overlay, setOverlay] = useState<HTMLElement | null>(null)
  // The Assembly toggle, one for the shell: kept across part switches, as the viewer is. Its button
  // is the toolbar's to offer, where the canvas draws other pieces round the part planned.
  const [assemblyShown] = useState(createAssemblyShownStore)
  const [drawnRound] = useState(createDrawnIds)
  const slot = useMemo(
    (): ViewerSlot => ({ parts: store, viewerRef, overlay, assemblyShown, drawnRound }),
    [store, overlay, assemblyShown, drawnRound],
  )
  // One picker for the life of the viewer, whatever the parts read as since.
  // How a part's row marks its shape, and a body picked on the model is shown: the tree's, once it has read the file.
  const [marking, setMarking] = useState<TreeMarking | null>(null)
  const latest = useRef({ parts, onPickPart, onSwitchPart, activeId, marking })
  useLayoutEffect(() => {
    latest.current = { parts, onPickPart, onSwitchPart, activeId, marking }
  })
  const pickPart = useCallback((id: string) => {
    const part = latest.current.parts.find((candidate) => candidate.id === id)
    if (part) {
      latest.current.onPickPart(part)
    }
  }, [])
  /**
   * A body not quoted picked on the model: its row in the tree selected (`TreeMarking.reveal`),
   * never marked — a pick bills nothing. Marking is its checkbox's, or Mark all's.
   */
  const pickBody = useCallback((shapeIndex: number) => {
    latest.current.marking?.reveal(shapeIndex)
  }, [])
  /** The active part's leave rule, as its page sets it (`TreeSlots.setLeaveRule`). */
  const leaveRule = useRef<(() => boolean) | null>(null)
  const setLeaveRule = useCallback((rule: (() => boolean) | null) => {
    leaveRule.current = rule
  }, [])
  /*
    Make a part active from its subtree, before what was pressed acts: its reads first at once,
    then the address. Asked once: a press and the focus it brings are one activation.
  */
  const activate = useCallback(
    (partId: string) => {
      const now = latest.current
      if (partId === now.activeId) {
        return true
      }
      const part = now.parts.find((candidate) => candidate.id === partId)
      if (!part || (now.activeId !== null && leaveRule.current?.())) {
        return false
      }
      const open = now.activeId === null ? now.onPickPart : now.onSwitchPart
      now.activeId = partId
      drafts.setActive(partId)
      open(part)
      return true
    },
    [drafts],
  )
  // Each part's place in the tree, and the panel's head and foot, as the tree lays them out.
  const [slots, setSlots] = useState<ReadonlyMap<string, HTMLElement>>(() => new Map())
  const onSlot = useCallback<OnSlot>((partId, element) => {
    setSlots((was) => {
      if ((was.get(partId) ?? null) === element) {
        return was
      }
      const next = new Map(was)
      if (element) {
        next.set(partId, element)
      } else {
        next.delete(partId)
      }
      return next
    })
  }, [])
  // The workspace's machines, read once for every part's host: what a setup added first runs.
  const machines = useProfiles(machineProfileApi.list)
  const [head, setHead] = useState<HTMLElement | null>(null)
  const [foot, setFoot] = useState<HTMLElement | null>(null)
  /** The part an assembly's Apply was refused for, from a part's page or the assembly's panel. */
  const [refused, setRefused] = useState<PartRefusal | null>(null)
  const treeSlots = useMemo(
    (): TreeSlots | null =>
      assembly ? { slots, head, foot, activate, setLeaveRule, refused, setRefused, marking } : null,
    [assembly, slots, head, foot, activate, setLeaveRule, refused, marking],
  )
  return (
    <ViewerSlotContext value={slot}>
      <DraftStoreProvider value={drafts}>
        <TreeSlotsProvider value={treeSlots}>
          {marked.map((part) => (
            <PartDraftHost
              key={part.id}
              store={drafts}
              part={part}
              closed={locked}
              assembly={assemblies.get(part.id) ?? null}
              machines={machines}
            />
          ))}
          <div className="relative h-full">
            <ShellCanvas
              slot={slot}
              assembly={assembly}
              parts={parts}
              activeId={activeId}
              onPickPart={pickPart}
              onPickBody={pickBody}
            />
            {/* The part's toolbar, hover card and playback bar, over the canvas as they always were. */}
            <div ref={setOverlay} className="contents" />
            {/* The assembly's tree, the same element in both modes and across part switches. */}
            {assembly ? (
              <Suspense fallback={null}>
                <AssemblyTreePanel
                  name={parts[0]?.assemblyName ?? ''}
                  parts={parts}
                  activeId={activeId}
                  onOpenAssembly={activeId === null ? STAY : onOpenAssembly}
                  refused={refused}
                  onSlot={onSlot}
                  onHead={setHead}
                  onFoot={setFoot}
                  onMarking={setMarking}
                  locked={locked}
                  onChanged={onChanged}
                />
              </Suspense>
            ) : null}
            {children}
            {page
              ? marked.map((part) => (
                  <Fragment key={part.id}>{page(part, part.id === activeId)}</Fragment>
                ))
              : null}
          </div>
        </TreeSlotsProvider>
      </DraftStoreProvider>
    </ViewerSlotContext>
  )
}
