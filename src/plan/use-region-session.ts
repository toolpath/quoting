import type { Constraints, DraftAction, FeatureRef, PlanDirection, PlanRules } from '@toolpath/plan'
import { applyDraftAction, frameIdOf } from '@toolpath/plan'
import { type FaceAxis, movedFar, type TapPoint } from '@toolpath/viewer'
import { refusalText } from './plan-words'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { FaceGraph } from './face-path'
import type { EditPlanResult } from './use-plan-draft'
import {
  adoptActionOf,
  adoptActionsOf,
  adoptMissText,
  readingsAt,
  ascending,
  carryOf,
  groupOut,
  type GroupEdit,
  createActionsOf,
  clickOutcome,
  confirmEffects,
  folderOf,
  frameWorld,
  heldIn,
  ignoreActionOf,
  saveActionOf,
  isStaged,
  NO_EFFECTS,
  NOT_ACCESSIBLE,
  overlapLines,
  stageAdoptGroup,
  withHoleGroup,
  type AdoptItem,
  type AxisPick,
  type Candidate,
  type ClickAct,
  type ClickContext,
  type Editing,
  type Overlap,
  type SelectionMode,
  type SessionWorld,
  type StagedState,
} from './region-session'

/*
  Plan Part's region session, held for the page — Selection Mode and On
  overlap (one setting each for the page, D-36, D-42), what's staged (Adopt's list, a Create/Edit
  or tray selection, an edit), the candidate pop-up (D-15), the leave rule's nudge (D-34) and
  what's lit. Every rule it follows is `region-session.ts`'s.
*/

/** The candidate pop-up, open by the pointer. */
export interface Choice {
  region: number
  act: ClickAct
  candidates: Array<Candidate>
  at: { x: number; y: number } | null
}

/** How long the staging box keeps the attention colour after the leave rule held something (D-34). */
const NUDGE_MS = 2500
/** How long after a click off the pop-up a click on the part can be that same click: past the double-click wait. */
const CLICK_OFF_MS = 1000

/**
 * Whether a click is the one the press off the pop-up made (`off`): soon enough, and not at the end
 * of an orbit that press started.
 */
const isClickOff = (
  off: { at: TapPoint; until: number },
  pointer: { x: number; y: number },
): boolean =>
  Date.now() < off.until && !movedFar(off.at, { clientX: pointer.x, clientY: pointer.y })

export const useRegionSession = ({
  world: shown,
  draft,
  rules,
  at,
  noprep,
  editPlan,
  refuse,
  onSelect,
  adjacency = null,
  visible = null,
  tiltOut = false,
  onMiss,
  onTakeHolesOut,
}: {
  world: SessionWorld
  /** The draft `world` reads, and the part's rules: what Confirm's action is tried on for its effects. */
  draft: Constraints | null
  /** A new analysis (`preparationId`) lets staged work go: its regions are numbered by the old one (D-44). */
  rules: PlanRules
  /**
   * What's open, as clicks read it; its change lets staged work go. A folder with a `direction` is
   * a frame of that 3+2 setup: the session works in it as `frameWorld` reads it.
   */
  at: ClickContext['at']
  noprep: boolean
  editPlan: (action: DraftAction, options?: { coalesce?: string }) => EditPlanResult | null
  /** Say why Confirm's edit was refused: what's staged stays, to be changed or let go. */
  refuse: (text: string) => void
  /** A click in Inspect (or a locked plan) chose this feature, or with null a region alone. */
  onSelect: (candidate: Candidate | null, region: number) => void
  /** Which faces touch which, once the mesh is in: drawing a feature, a click takes the faces between. */
  adjacency?: FaceGraph | null
  /** With the part isolated, the faces drawn: the faces between are only these. */
  visible?: ReadonlySet<number> | null
  /**
   * The open 3+2 setup's tilt directions are not read yet — not asked, on their way or failed — so
   * no feature reading a face says nothing of it.
   */
  tiltOut?: boolean
  /** A click found nothing to take: no feature reads the face, or none from a way reached. */
  onMiss?: () => void
  /**
   * Take these holes out of the group being edited (D-13), as one step: whether it was done.
   * Absent, no group is edited here.
   */
  onTakeHolesOut?: (
    group: GroupEdit,
    holes: ReadonlyArray<{ tag: string; regions: ReadonlyArray<number> }>,
  ) => boolean
}) => {
  const frameDirection = at.kind === 'folder' ? at.direction : undefined
  const world = useMemo(
    () =>
      at.kind === 'folder' && frameDirection ? frameWorld(shown, at.id, frameDirection) : shown,
    [shown, at, frameDirection],
  )
  const [mode, setModeState] = useState<SelectionMode>('adopt')
  const [overlap, setOverlap] = useState<Overlap>('takeOver')
  const [selection, setSelection] = useState<Array<number>>([])
  const [adopt, setAdopt] = useState<Array<AdoptItem>>([])
  const [editing, setEditing] = useState<Editing | null>(null)
  const [group, setGroup] = useState<GroupEdit | null>(null)
  const [adoptMiss, setAdoptMiss] = useState<{
    text: string
    /** It says no feature reads the face, true only of a part read at the setup's tilt. */
    unread: boolean
  } | null>(null)
  const [axis, setAxis] = useState<AxisPick | null>(null)
  /** A click on a face with no axis while picking one: the box says what to click (D-48). */
  const [axisMiss, setAxisMiss] = useState(false)
  const [choice, setChoice] = useState<Choice | null>(null)
  const [lit, setLit] = useState<Array<number>>([])
  const [nudging, setNudging] = useState(false)
  const nudgeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (nudgeTimer.current) {
        clearTimeout(nudgeTimer.current)
      }
    },
    [],
  )

  const placeKey =
    at.kind === 'folder'
      ? `folder:${frameDirection ? frameIdOf(at.id, frameDirection) : at.id}`
      : at.kind === 'tray'
        ? `tray:${at.tray}`
        : at.kind === 'aim'
          ? `aim:${at.folderId ?? ''}`
          : at.kind
  const preparationId = rules.preparationId ?? null
  /** The place an edit was just opened into: its opening keeps the edit. */
  const [carryTo, setCarryTo] = useState<string | null>(null)
  // Staged work belongs to a place and an analysis: either changing lets it go, as it renders. A
  // group edited in its own box belongs to no place: as the place changes under it (its setup's
  // analysis landing), it stays, with the holes staged out; the rest goes.
  const [stagedFor, setStagedFor] = useState({ placeKey, preparationId })
  if (stagedFor.placeKey !== placeKey || stagedFor.preparationId !== preparationId) {
    setStagedFor({ placeKey, preparationId })
    setCarryTo(null)
    const sameAnalysis = stagedFor.preparationId === preparationId
    if (carryTo !== placeKey || !sameAnalysis) {
      if (!(sameAnalysis && group !== null && group.into === undefined)) {
        setSelection([])
        setGroup(null)
      }
      setAdopt([])
      setEditing(null)
      setAdoptMiss(null)
      setAxis(null)
      setAxisMiss(false)
      setChoice(null)
      setLit([])
      setNudging(false)
    }
  }
  // Staged work naming a held feature by ref goes when the draft changes under it (the server's
  // plan taken, an undo elsewhere): the ref may name another feature now, or none.
  const stillHeld = (folderId: string, ref: FeatureRef, regions: ReadonlyArray<number>) =>
    heldIn(world, folderId, ref, regions) !== undefined
  if (editing && !stillHeld(editing.folderId, editing.ref, editing.regions)) {
    setEditing(null)
    setSelection([])
    setLit([])
  }
  if (
    at.kind === 'folder' &&
    adopt.some((item) => item.ref && !stillHeld(at.id, item.ref, item.regions))
  ) {
    setAdopt(adopt.filter((item) => !item.ref || stillHeld(at.id, item.ref, item.regions)))
    setLit([])
  }

  const staged: StagedState = {
    group,
    editing,
    selection,
    adopt: at.kind === 'folder' ? adopt : [],
    axis: at.kind === 'aim' ? axis : null,
  }
  const effectiveMode: SelectionMode = noprep ? 'adopt' : mode
  // No preparationId: no On overlap, and a pin takes over only what it covers whole (D-39).
  const keepBoth = !noprep && overlap === 'keepBoth'
  const ctx: ClickContext = {
    world,
    at,
    mode: effectiveMode,
    editing: editing !== null,
    selection,
    inHand: editing?.regions ?? [],
    adopt,
    noprep,
    adjacency,
    visible,
    group,
  }

  /**
   * The leave rule (D-34): with something staged, what the caller is about to do waits — the
   * staging box takes the attention colour for a moment and says Confirm or Discard first. True
   * where it held, so the caller stops. The spec's Rules list what the page asks it for.
   */
  const hold = (): boolean => {
    if (!isStaged(staged)) {
      return false
    }
    setChoice(null)
    setNudging(true)
    if (nudgeTimer.current) {
      clearTimeout(nudgeTimer.current)
    }
    nudgeTimer.current = setTimeout(() => setNudging(false), NUDGE_MS)
    return true
  }

  const toggle = (regions: ReadonlyArray<number>) =>
    setSelection((was) =>
      regions.every((region) => was.includes(region))
        ? was.filter((region) => !regions.includes(region))
        : ascending([...was, ...regions]),
    )

  /** Do what a click meant with what it took: a hole with the other holes of its group (`group`). */
  const act = (
    what: ClickAct,
    regions: Array<number>,
    candidate: Candidate | null,
    region: number,
    group: ReadonlyArray<Candidate> = [],
  ) => {
    if (what === 'select') {
      onSelect(candidate, region)
    } else if (what === 'toggle') {
      toggle(regions)
    } else if (
      what === 'edit' &&
      candidate?.folderId !== undefined &&
      candidate.ref !== undefined &&
      at.kind === 'folder'
    ) {
      // A Create/Edit click opened a held feature (D-9), which `homesFrom` gives its folder and ref:
      // Save puts it in the active folder (D-18).
      startEdit(candidate.folderId, { ...candidate, ref: candidate.ref }, at.id)
    } else if (what === 'stageAdopt' && candidate && at.kind === 'folder') {
      const folder = folderOf(world, at.id)
      if (folder) {
        setAdopt((was) => stageAdoptGroup(was, folder, candidate, group))
      }
    }
  }

  /** The press on the part that closed the pop-up: the click it makes does nothing else. */
  const clickedOff = useRef<{ at: TapPoint; until: number } | null>(null)

  /**
   * A click (or Shift-click) on a region, where the session takes it; `alone` (Alt), no faces
   * between; `along`, the clicked face's own direction (`clickOutcome`).
   */
  const click = (
    region: number,
    shift: boolean,
    pointer: { x: number; y: number } | null,
    alone = false,
    along: PlanDirection | null = null,
  ) => {
    const off = clickedOff.current
    clickedOff.current = null
    // That press's own click, not one after an orbit it started.
    if (off && pointer && isClickOff(off, pointer)) {
      return
    }
    if (choice) {
      cancelChoice()
      return
    }
    const outcome = clickOutcome(ctx, region, shift, alone, along)
    if (outcome.kind === 'miss') {
      const unread = readingsAt(world, region, outcome.direction).length === 0
      setAdoptMiss(
        unread && tiltOut
          ? null
          : {
              text: adoptMissText(
                world,
                region,
                outcome.direction,
                noprep,
                at.kind === 'folder' ? at.id : undefined,
              ),
              unread,
            },
      )
      onMiss?.()
      return
    }
    setAdoptMiss(null)
    if (outcome.kind === 'unreachable') {
      refuse(NOT_ACCESSIBLE)
      onMiss?.()
      return
    }
    if (outcome.kind === 'beyond') {
      const folder = at.kind === 'folder' ? folderOf(world, at.id) : null
      if (folder) {
        refuse(
          refusalText(
            {
              kind: 'beyondTilt',
              setup: { id: folder.id, name: folder.name },
              direction: outcome.direction,
            },
            { setups: draft?.setups, maxTiltOf: rules.maxTiltOf },
          ),
        )
      }
      return
    }
    if (outcome.kind === 'take') {
      act(outcome.act, outcome.regions, outcome.candidate, region, outcome.group)
      return
    }
    setLit([])
    setChoice({ region, act: outcome.act, candidates: outcome.candidates, at: pointer })
  }

  /** A candidate chosen in the pop-up. */
  const choose = (key: string) => {
    if (!choice) {
      return
    }
    const candidate = choice.candidates.find((each) => each.key === key)
    setChoice(null)
    setLit([])
    if (candidate) {
      // A hole chosen takes its group, as a click taking it at once does.
      const { regions, group } = withHoleGroup(ctx, candidate, candidate.regions)
      act(choice.act, regions, candidate, choice.region, group)
    }
  }

  const cancelChoice = () => {
    setChoice(null)
    setLit([])
  }
  /** A press off the pop-up cancels it; on the part (`onPart`, where), its click does nothing else (D-15). */
  const clickOffChoice = (onPart: TapPoint | null) => {
    clickedOff.current = onPart ? { at: onPart, until: Date.now() + CLICK_OFF_MS } : null
    cancelChoice()
  }

  /**
   * A click on the part while a Z axis is picked (spec "Picking a Z axis"): the face's own axis
   * replaces any pick; a face with none leaves the pick and says what to click.
   */
  const pickAxis = (region: number, faceAxis: FaceAxis | null) => {
    if (at.kind !== 'aim') {
      return
    }
    if (!faceAxis) {
      setAxisMiss(true)
      return
    }
    setAxisMiss(false)
    setNudging(false)
    setAxis({ axis: faceAxis.direction, from: faceAxis.kind, flipped: false, region })
  }

  /** Let what's staged go: the footer's Discard, Escape, the top bar's Discard (D-35). */
  const discard = () => {
    setAxis(null)
    setAxisMiss(false)
    setSelection([])
    setAdopt([])
    setEditing(null)
    setGroup(null)
    setLit([])
    setNudging(false)
  }

  /** The one edit the staging box's Confirm, Create feature or Save makes (D-13); null with none staged. */
  const confirmAction = useMemo((): DraftAction | null => {
    const folder = at.kind === 'folder' ? folderOf(world, at.id) : null
    return editing
      ? saveActionOf(editing, selection)
      : at.kind === 'tray' && selection.length > 0
        ? at.tray === 'ignore'
          ? ignoreActionOf(selection, world.ignored)
          : { kind: 'openRegions', regions: selection }
        : folder && effectiveMode === 'adopt' && adopt.length > 0
          ? adoptActionOf(folder, adopt, keepBoth, world)
          : folder && effectiveMode === 'create' && selection.length > 0
            ? {
                kind: 'assignRegions',
                setupId: folder.id,
                direction: folder.direction,
                regions: selection,
                share: keepBoth,
              }
            : null
  }, [editing, selection, at, world, effectiveMode, adopt, keepBoth])
  /**
   * What Confirm also does (D-41), and what a staged adopt or create overlaps in other folders
   * (D-36): its action tried on the draft once per change to what is staged, not on every render.
   * No On overlap without a preparationId (D-39), so nothing for it to list.
   */
  const { effects, overlaps } = useMemo(
    () =>
      confirmAction && draft
        ? {
            effects: confirmEffects(world, draft, rules, confirmAction, !noprep),
            overlaps: noprep
              ? []
              : overlapLines(
                  world,
                  draft,
                  rules,
                  confirmAction,
                  confirmAction.kind === 'adopt' || confirmAction.kind === 'addFeatures'
                    ? adopt
                    : [{ label: 'New feature', regions: selection }],
                ),
          }
        : { effects: NO_EFFECTS, overlaps: [] },
    [confirmAction, draft, world, rules, noprep, adopt, selection],
  )

  /** Confirm: what is staged done, in one step. Whether it was (the card closes on it). */
  const confirm = (): boolean => {
    if (group) {
      const out = groupOut(staged)
      if (out.length > 0 && onTakeHolesOut?.(group, out)) {
        discard()
        return true
      }
      return false
    }
    if (!confirmAction) {
      return false
    }
    // Create over holes pins the whole ones and makes a feature of each part (Q-3, Q-12): one step.
    const adoptIn = !editing && at.kind === 'folder' && effectiveMode === 'adopt'
    const adoptFolder = adoptIn ? folderOf(world, at.id) : null
    const actions = (!editing && at.kind === 'folder' && effectiveMode === 'create'
      ? createActionsOf(world, at.id, selection, keepBoth)
      : null) ??
      (adoptFolder?.reaches
        ? adoptActionsOf(adoptFolder, adopt, keepBoth, world, draft ? { draft, rules } : undefined)
        : null) ?? [confirmAction]
    // Tried on the draft first, so a refusal part way leaves nothing done.
    if (actions.length > 1 && draft) {
      let tried = draft
      for (const action of actions) {
        const result = applyDraftAction(tried, action, rules)
        if ('refused' in result) {
          refuse(refusalText(result.refused, { setups: tried.setups, maxTiltOf: rules.maxTiltOf }))
          return false
        }
        tried = result.draft
      }
    }
    const coalesce = actions.length > 1 ? crypto.randomUUID() : undefined
    for (const action of actions) {
      const done = coalesce ? editPlan(action, { coalesce }) : editPlan(action)
      if (done && 'refused' in done) {
        refuse(done.refused)
        return false
      }
    }
    discard()
    return true
  }

  /** An edit opened into a folder — a 3+2 setup's in its frame facing `frame` — kept as it opens. */
  const carryInto = (into: string, frame?: PlanDirection) => {
    const opens = `folder:${frame ? frameIdOf(into, frame) : into}`
    const here = frame ? opens === placeKey : at.kind === 'folder' && at.id === into
    setCarryTo(here ? null : opens)
  }

  /**
   * Edit a feature a folder holds: Save puts it in `into` (the folder it opens in), moving it
   * there from another folder facing the same way only if changed (D-18). The page opens `into`,
   * or its frame facing `frame` where given (a 3+2 setup's feature, edited in its frame).
   */
  const startEdit = (
    folderId: string,
    held: { key: string; ref: FeatureRef; regions: ReadonlyArray<number>; label: string },
    into: string,
    frame?: PlanDirection,
  ) => {
    carryInto(into, frame)
    setAdopt([])
    setAdoptMiss(null)
    setEditing({
      folderId,
      ref: held.ref,
      key: held.key,
      regions: ascending(held.regions),
      label: held.label,
      into,
    })
    setSelection(ascending(held.regions))
  }

  // An edit draws regions, as Create/Edit does, whichever mode opened it (a row's pencil, D-73); a
  // group's edit reads the same.
  const shownMode: SelectionMode = editing || group ? 'create' : effectiveMode
  return {
    mode: shownMode,
    /** Selection Mode, under the leave rule. */
    setMode: (next: SelectionMode) => {
      if (next === shownMode || (next === 'create' && noprep)) {
        return
      }
      const carry =
        next === 'create' ? carryOf(world, at.kind === 'folder' ? at.id : null, staged.adopt) : null
      if (!carry && hold()) {
        return
      }
      setModeState(next)
      setAdopt([])
      setAdoptMiss(null)
      setChoice(null)
      setLit([])
      setNudging(false)
      if (carry?.held && at.kind === 'folder') {
        startEdit(at.id, { ...carry.item, ref: carry.held.ref }, at.id)
      } else {
        setSelection(carry ? ascending(carry.item.regions) : [])
      }
    },
    overlap,
    setOverlap,
    keepBoth,
    selection,
    adopt: staged.adopt,
    editing,
    adoptMiss:
      effectiveMode === 'adopt' &&
      at.kind === 'folder' &&
      adoptMiss &&
      !(adoptMiss.unread && tiltOut)
        ? adoptMiss.text
        : null,
    choice,
    choose,
    cancelChoice,
    clickOffChoice,
    lit,
    setLit,
    nudging,
    staged,
    effects,
    overlaps,
    ctx,
    hold,
    click,
    confirm,
    discard,
    startEdit,
    /** Stage regions in or out as a click does: a chip of a group being edited, say. */
    toggle,
    /**
     * The group being edited (D-21), and its edit opened; nothing staged out yet. Opened `into` a
     * setup — a 3+2 setup's in its frame facing `frame` — it is kept there as the page opens it, as
     * a feature's edit is.
     */
    group,
    startGroupEdit: (next: GroupEdit, frame?: PlanDirection) => {
      if (next.into !== undefined) {
        carryInto(next.into, frame)
      }
      setEditing(null)
      setAdopt([])
      setAdoptMiss(null)
      setSelection([])
      setLit([])
      setNudging(false)
      setGroup(next)
    },
    /** Escape's staged steps, one at a time. */
    cancelEdit: () => {
      setEditing(null)
      setSelection([])
      setLit([])
      setNudging(false)
    },
    clearSelection: () => {
      setSelection([])
      setLit([])
      setNudging(false)
    },
    clearAdopt: () => {
      setAdopt([])
      setLit([])
      setNudging(false)
    },
    clearMiss: () => setAdoptMiss(null),
    /** The Z axis picked (D-48), and Flip (D-51). */
    axis: staged.axis,
    axisMiss: at.kind === 'aim' && axisMiss,
    pickAxis,
    flipAxis: () => setAxis((was) => (was ? { ...was, flipped: !was.flipped } : was)),
  }
}

export type RegionSession = ReturnType<typeof useRegionSession>
