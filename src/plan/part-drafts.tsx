import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type FC,
} from 'react'
import { type AssignedFeature, assignmentsWhere, planDetails, tagKey } from '@toolpath/plan'
import { isEditLocked, modelOf } from '@toolpath/quoting'
import { normalizePartReport } from '@toolpath/viewer/engine'
import { stockBodyIndexOf } from '@toolpath/quoting/inputs'
import { machineProfileApi, type MachineProfileSummary, type PartSummary } from '../api'
import { type ProfilesState, useProfiles } from '../profiles/use-profiles'
import { useUnits } from '../common/units-context'
import { featureName } from '../estimate/dfm/not-machined'
import { reportKeyOf } from '../estimate/part-reports'
import type { PartInputsHeld } from './plan-draft'
import { hasPlanEdits } from './plan-edits-storage'
import { withHeldStock } from './stock-body-picker'
import { useAskUnsend } from './update-plan'
import { useAssemblyBodies } from './use-assembly-bodies'
import {
  usePartInputs,
  withCustomFeatures,
  withDraftHoles,
  type InputsLoad,
  type PartInputs,
} from './use-part-inputs'
import { draftTiltTypes } from './part-rules'
import { customView } from './region-view'
import { rowOfFeature } from './tree-rows'
import {
  HeldRefusal,
  usePlanDraft,
  type ApplyLock,
  type HeldPlan,
  type PartDraft,
  type PlanAssembly,
} from './use-plan-draft'

/*
  An assembly's parts as its Plan page plans them, one entry per part, each kept by a headless host
  (`PartDraftHost`, keyed by its part) for as long as the page is shown: the part's draft — its
  edits and their Undo history — what it reads of the part (`usePartInputs`) and the tree and views
  worked out from both (`planDetails`). A part switch keeps every part's; the part's page reads its
  own from here. A host is never handed another part, so edits held for one are never written under
  another's id; and it edits nothing until the part's model, which its rules come from, is in.
*/

/** What the Plan page reads of a part's plan: its tree, Toolpath's plan and the paint. */
export type PlanDetails = ReturnType<typeof planDetails>

/** One part of the assembly, as its host keeps it. */
export interface PartEntry {
  draft: PartDraft
  inputs: PartInputs
  /** Its tree and views (`planDetails`), worked out again only as what they read changes. */
  details: PlanDetails
  /**
   * Whether Toolpath's plan in hand is of the draft as saved, edits held or not: nothing changed
   * since it was saved, and the plan read.
   */
  planIsOfApplied: boolean
  /**
   * What it holds for an assembly's Apply (`heldPlan`): null for nothing. Throws (`HeldRefusal`),
   * saying why in words, where it holds something it can't send yet: region work staged on its page
   * (`setStaged`), still being read, not readable, or a stock its page says is wrong
   * (`setApplyBlock`).
   */
  held: () => HeldPlan | null
  /**
   * The pins its host last took off features Toolpath says have invalid geometry, in words: all of
   * them, said by its page whether it was open then or not, and those of each folder, marked on its
   * row. A new object each time; null for none.
   */
  unpinned: Unpinned | null
}

/** Pins taken off features of invalid geometry (`PartEntry.unpinned`), in words. */
export interface Unpinned {
  text: string
  /** By row (a frame, or a 3 axis setup): its id, and what it says of the pins it lost. */
  folders: ReadonlyArray<{ id: string; text: string }>
}

/** Each part's entry, held outside React so a page draws again only for its own part's. */
export interface DraftStore {
  /** Part `partId`'s entry, or null while its host has published none. */
  entryOf: (partId: string) => PartEntry | null
  /** Part `partId`'s draft, or null while its host has published none. */
  draftOf: (partId: string) => PartDraft | null
  subscribe: (listener: () => void) => () => void
  /** Part `partId`'s entry as `owner`, its host, has it: one the same is no change. */
  publish: (owner: object, partId: string, entry: PartEntry) => void
  /** Take part `partId`'s entry back, as its host goes, if `owner` published it. */
  withdraw: (owner: object, partId: string) => void
  /**
   * What every part but `except` holds, for an assembly's one Apply (`held`). Throws where one
   * can't be sent yet, its reason the part's.
   */
  heldPlans: (except: string | null) => Array<HeldPlan>
  /**
   * The part open, whose reads go first and whose page takes the keys; null for none. Made the
   * part pressed at once (`setActive`), before the address moves on.
   */
  activeId: () => string | null
  setActive: (partId: string | null) => void
  /** Whether the hosts read the parts' reports; a page on its own hands its viewer's over instead. */
  readsReports: boolean
  /** One Apply at a time among the parts: the part's own and the assembly's panel's. */
  applyLock: ApplyLock
  /** Whether an Apply is on its way now. */
  applying: () => boolean
  /**
   * Why part `partId`'s page says its Apply must wait — a stock it says is wrong — or null: an
   * assembly's Apply made from another part, or its panel, waits on it too.
   */
  setApplyBlock: (partId: string, reason: string | null) => void
  applyBlockOf: (partId: string) => string | null
  /**
   * Whether part `partId`'s page has region work staged: an assembly's Apply made from another part,
   * or its panel, waits for its Confirm or Discard (the leave rule, D-34).
   */
  setStaged: (partId: string, staged: boolean) => void
  stagedIn: (partId: string) => boolean
}

/** The same values, prop for prop. */
const shallowSame = (a: object, b: object): boolean => {
  const keys = Object.keys(a)
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => {
      const was: unknown = Reflect.get(a, key)
      const now: unknown = Reflect.get(b, key)
      return was === now
    })
  )
}

const sameEntry = (a: PartEntry, b: PartEntry): boolean =>
  shallowSame(a.draft, b.draft) &&
  a.inputs === b.inputs &&
  a.details === b.details &&
  a.planIsOfApplied === b.planIsOfApplied &&
  a.held === b.held &&
  a.unpinned === b.unpinned

export const createDraftStore = ({
  readsReports = true,
}: { readsReports?: boolean } = {}): DraftStore => {
  const entries = new Map<string, { owner: object; entry: PartEntry }>()
  const listeners = new Set<() => void>()
  const tell = () => listeners.forEach((listener) => listener())
  let active: string | null = null
  let applying = false
  const blocks = new Map<string, string>()
  const staged = new Set<string>()
  return {
    entryOf: (partId) => entries.get(partId)?.entry ?? null,
    draftOf: (partId) => entries.get(partId)?.entry.draft ?? null,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    publish: (owner, partId, entry) => {
      const was = entries.get(partId)
      if (was?.owner === owner && sameEntry(was.entry, entry)) {
        return
      }
      entries.set(partId, { owner, entry })
      tell()
    },
    withdraw: (owner, partId) => {
      if (entries.get(partId)?.owner === owner) {
        entries.delete(partId)
        tell()
      }
    },
    heldPlans: (except) =>
      [...entries]
        .filter(([partId]) => partId !== except)
        .map(([, { entry }]) => entry.held())
        .filter((plan) => plan !== null),
    activeId: () => active,
    setActive: (partId) => {
      if (active !== partId) {
        active = partId
        tell()
      }
    },
    readsReports,
    applyLock: {
      claim: () => {
        if (applying) {
          return false
        }
        applying = true
        tell()
        return true
      },
      release: () => {
        applying = false
        tell()
      },
    },
    applying: () => applying,
    setApplyBlock: (partId, reason) => {
      if (reason === null) {
        blocks.delete(partId)
      } else {
        blocks.set(partId, reason)
      }
    },
    applyBlockOf: (partId) => blocks.get(partId) ?? null,
    setStaged: (partId, now) => {
      if (now) {
        staged.add(partId)
      } else {
        staged.delete(partId)
      }
    },
    stagedIn: (partId) => staged.has(partId),
  }
}

const DraftStoreContext = createContext<DraftStore | null>(null)

export const DraftStoreProvider = DraftStoreContext.Provider

/** The assembly's parts around this page (`PlanShell`), or null: a page on its own. */
export const useDraftStore = (): DraftStore | null => useContext(DraftStoreContext)

/** Whether an Apply is on its way among `store`'s parts: every other Apply waits for it. */
export const useApplying = (store: DraftStore): boolean =>
  useSyncExternalStore(store.subscribe, store.applying)

/** Whether part `partId` is the one open in `store` (`activeId`), as it changes. */
export const useOpenInStore = (store: DraftStore, partId: string): boolean =>
  useSyncExternalStore(store.subscribe, () => store.activeId() === partId)

/** Part `partId`'s entry in `store`, as its host last published it. */
export const usePartEntry = (store: DraftStore, partId: string): PartEntry | null =>
  useSyncExternalStore(store.subscribe, () => store.entryOf(partId))

/**
 * Which of `parts` hold plan edits not yet applied, as their hosts have them (`toApply`) — a stock
 * body among them, the plan brought back from Review Plan, untouched, not. A part whose draft is not
 * read yet counts by the edits kept in the browser for it, which its draft will restore.
 */
export const useHostsHeld = (
  store: DraftStore | null,
  parts: ReadonlyArray<Pick<PartSummary, 'id'>>,
): ReadonlySet<string> => {
  const read = () =>
    store
      ? parts
          .filter((part) => {
            const draft = store.draftOf(part.id)
            return draft?.state.state === 'ready' ? draft.toApply : hasPlanEdits(part.id)
          })
          .map((part) => part.id)
          .join('\n')
      : ''
  const subscribe = store?.subscribe ?? NO_SUBSCRIBE
  const held = useSyncExternalStore(subscribe, read)
  return useMemo(() => new Set(held ? held.split('\n') : []), [held])
}

const NO_SUBSCRIBE = () => () => undefined

/**
 * Each of `partIds` whose draft holds a stock body other than the one saved (`stockBodyHeld`): the
 * body it holds, or null for a policy, by its id. What the parts' stock bodies read as on the Plan
 * page (`withHeldStock`) until they are applied.
 */
const useHeldStockBodies = (
  store: DraftStore | null,
  partIds: ReadonlyArray<string>,
): ReadonlyMap<string, number | null> => {
  const read = () =>
    store
      ? partIds
          .flatMap((partId) => {
            const draft = store.draftOf(partId)
            return draft?.stockBodyHeld && draft.state.state === 'ready'
              ? [`${partId}:${stockBodyIndexOf(draft.state.draft.inputs.stock.policy) ?? ''}`]
              : []
          })
          .join('\n')
      : ''
  const held = useSyncExternalStore(store?.subscribe ?? NO_SUBSCRIBE, read)
  return useMemo(
    () =>
      new Map(
        (held ? held.split('\n') : []).map((each) => {
          const [partId = '', index = ''] = each.split(':')
          return [partId, index === '' ? null : Number(index)]
        }),
      ),
    [held],
  )
}

/**
 * The bodies of assembly `assemblyId`'s file (`useAssemblyBodies`), each of `partIds` cut from the
 * body its draft in `store` holds (`withHeldStock`): as the Plan page reads them until Apply.
 */
export const useHeldAssemblyBodies = (
  store: DraftStore | null,
  assemblyId: string | null,
  partIds: ReadonlyArray<string>,
): ReturnType<typeof useAssemblyBodies> => {
  const read = useAssemblyBodies(assemblyId)
  const held = useHeldStockBodies(store, partIds)
  const bodies = useMemo(() => read.bodies && withHeldStock(read.bodies, held), [read.bodies, held])
  return { ...read, bodies }
}

/**
 * Hold `stock` as part `partId`'s, in its draft (`editInputs`): one step its Undo takes back, sent
 * with the assembly's next Apply. Why not, in words, where its draft can't take it now: not read
 * yet, or its plan can't be changed.
 */
export const holdStock = (
  store: DraftStore,
  partId: string,
  name: string,
  stock: PartInputsHeld['stock'],
): string | null => {
  const draft = store.draftOf(partId)
  if (draft?.state.state !== 'ready') {
    return `${name} is still being read: try again in a moment.`
  }
  return draft.editInputs({ ...draft.state.draft.inputs, stock })
    ? null
    : `${name}’s stock can’t be changed now.`
}

/**
 * The signal aborted as the component using it goes, read as a read is asked for: its reads, still
 * waiting their turn or out, are not wanted after. Undefined before it has mounted.
 */
const useGoneSignal = (): (() => AbortSignal | undefined) => {
  const controller = useRef<AbortController | null>(null)
  useEffect(() => {
    const mounted = new AbortController()
    controller.current = mounted
    return () => mounted.abort()
  }, [])
  return useCallback(() => controller.current?.signal, [])
}

/**
 * One part of the assembly, drawn as nothing and published to `store` (`PartEntry`): what it reads
 * of the part — its Engine-relayed reads in the app's queue (`engineRead`), the part open's first,
 * dropped as the host goes — its plan draft (`usePlanDraft`) edited by the rules its model gives,
 * and the tree worked out from both. Kept for as long as it is mounted; keyed by its part, and
 * handed the same part for its life. A split assembly's Apply takes the other parts' edits from
 * their hosts (`live`); a part alone's is its own.
 */
export const PartDraftHost: FC<{
  store: DraftStore
  part: PartSummary
  /** The revision is closed: nothing is edited or applied. */
  closed: boolean
  /** The part's assembly where it is split; null for a part alone ×1. */
  assembly: PlanAssembly | null
  /** The workspace's machines: what a setup added first runs, and how far each tilts. */
  machines: ProfilesState<MachineProfileSummary>
}> = ({ store, part, closed, assembly, machines }) => {
  // The part it was mounted for: a host is keyed by its part, never handed another.
  const [partId] = useState(part.id)
  if (part.id !== partId) {
    throw new Error(`A plan draft host of part ${partId} was handed part ${part.id}`)
  }
  // Declared before the reads, so its signal is in place as they are first asked for.
  const gone = useGoneSignal()
  const urgent = useCallback(() => store.activeId() === partId, [store, partId])
  const open = useOpenInStore(store, partId)
  const inputs = usePartInputs(part, {
    urgent,
    signal: gone,
    readsReport: store.readsReports,
    open,
    machines,
  })
  const askUnsendAbout = useAskUnsend('edit')
  // In a split assembly, the approval a change takes back is the assembly's.
  const askUnsend = () => askUnsendAbout(assembly ? 'assembly' : 'part')
  const analysis = modelOf(part.state)
  const readOnly = closed || isEditLocked(part.state, part.planned)
  const draft = usePlanDraft(
    partId,
    readOnly,
    askUnsend,
    // Null until the part's model is in: until then, nothing is edited, undone or applied.
    inputs.rules,
    closed,
    assembly,
    {
      name: part.name,
      // No model to come: its plan as saved is taken and put back without one.
      modelless: analysis === 'failed' || analysis === 'gone',
      lock: store.applyLock,
      reportKey: reportKeyOf(part),
    },
  )
  // When Toolpath plans a new one — its setups first, then their times — the plan is read again:
  // the server says whether it is still the plan Toolpath planned from (`changed`). Edits held stay
  // held. In Review Plan, for each calculation the summary names, its panels waiting on that read
  // (`draftRead`), a failed one offering Retry. In Plan Part, where edits are made, only as a new
  // plan is read — not on every move of the summary, which would split an edit's undo step — but
  // one read as a stream reconnects past a run's pending phases too.
  const { reload } = draft
  const { resultsKey, retryResults: retryInputs } = inputs
  const inReview = inputs.stage === 'review'
  const [draftRead, setDraftRead] = useState<{ key: string; ok: boolean | null }>({
    key: resultsKey,
    ok: true,
  })
  /** Read again for `key`, shown loading meanwhile: Retry's read. */
  const readDraft = useCallback(
    (key: string) => {
      setDraftRead({ key, ok: null })
      return reload().then((ok) => setDraftRead((held) => (held.key === key ? { key, ok } : held)))
    },
    [reload],
  )
  // A new calculation's read in Review Plan: shown loading by its key until it lands (`draftLoad`),
  // and let go if another is asked for first.
  useEffect(() => {
    if (!inReview || draftRead.key === resultsKey) {
      return
    }
    let wanted = true
    void reload().then((ok) => {
      if (wanted) {
        setDraftRead({ key: resultsKey, ok })
      }
    })
    return () => {
      wanted = false
    }
  }, [inReview, draftRead.key, resultsKey, reload])
  // Plan Part's folders follow each new plan read (below): of this calculation already. Set while
  // rendering, as the calculation changes, rather than by an effect's second pass.
  if (!inReview && draftRead.key !== resultsKey) {
    setDraftRead({ key: resultsKey, ok: true })
  }
  // The plan in hand, by run; `undefined` until its first read, which the draft read on opening is of.
  const planRead = inputs.planSettled
    ? inputs.enginePlan
      ? `${inputs.enginePlan.planId}:${inputs.enginePlan.jobId ?? ''}`
      : null
    : undefined
  const planSeen = useRef<string | null | undefined>(undefined)
  useEffect(() => {
    if (planRead === undefined) {
      return
    }
    const was = planSeen.current
    planSeen.current = planRead
    if (!inReview && was !== undefined && planRead !== was && planRead !== null) {
      void reload()
    }
  }, [planRead, inReview, reload])
  const retryResults = useCallback(() => {
    retryInputs()
    void readDraft(resultsKey)
  }, [retryInputs, readDraft, resultsKey])
  const draftLoad = useMemo(
    (): InputsLoad =>
      !inReview
        ? inputs.resultsLoad
        : draftRead.key !== resultsKey || draftRead.ok === null
          ? { state: 'loading' }
          : draftRead.ok
            ? inputs.resultsLoad
            : {
                state: 'error',
                message: 'Could not read the plan’s setups. Retry to read them again.',
              },
    [inReview, draftRead, resultsKey, inputs.resultsLoad],
  )

  const { state: draftState, saved, unsaved, toApply, discard } = draft
  // The plan brought back from Review Plan, untouched, is a look: as the part moves on from Plan
  // Part — its own page's move, another part's, the lanes' — it goes as if it had never come,
  // applied nowhere, whether or not the plan can be changed then (`discard`).
  const looking = unsaved && !toApply
  useEffect(() => {
    if (looking && inputs.stage !== 'setup') {
      discard()
    }
  }, [looking, inputs.stage, discard])
  /** An Apply on its way among the assembly's parts, from any of them or its panel. */
  const applyingAny = useApplying(store)
  const { enginePlan, model, directions, planSettled, materialFree } = inputs
  const unpinned = useInvalidPinsDropped(
    draft,
    inputs,
    // Where the plan can be edited now: its rules in, not locked, and in Plan Part.
    inputs.rules !== null && !readOnly && inputs.stage !== 'review',
  )
  const edited = draftState.state === 'ready' ? draftState.draft : null
  // The setups' own features, shown as part features of their own.
  const shownCustom = useMemo(() => customView(edited, model?.features ?? []), [edited, model])
  // Those picked from tilt directions, named by the type they were picked as.
  const tiltTypes = useMemo(
    () => draftTiltTypes(edited?.setups, directions.analyzed),
    [edited, directions],
  )
  // The plan in hand is named only once it is the one the draft is about, not the last run's while
  // the new one's read is out.
  const planIsOfApplied = edited !== null && !edited.changed && planSettled
  const planIsOfSaved = !unsaved && planIsOfApplied
  const { units } = useUnits()
  const editedThreads = edited?.threads
  const editedHoleSplits = edited?.holeSplits
  const shownInputs = useMemo(
    (): PartInputs => ({
      // The draft's say on holes: their threads, and those taken out of their groups.
      ...withDraftHoles(
        withCustomFeatures(inputs, shownCustom.features, units, tiltTypes),
        {
          ...(editedThreads === undefined ? {} : { threads: editedThreads }),
          holeSplits: editedHoleSplits ?? [],
        },
        inputs.rules?.preparationId ?? null,
        units,
      ),
      resultsLoad: draftLoad.state === 'ready' ? inputs.resultsLoad : draftLoad,
      retryResults,
    }),
    [
      inputs,
      shownCustom,
      tiltTypes,
      units,
      draftLoad,
      retryResults,
      editedHoleSplits,
      editedThreads,
    ],
  )
  const maxTiltOf = inputs.rules?.maxTiltOf
  const details = useMemo(
    () =>
      planDetails({
        draft: shownCustom.draft,
        // Changed since Toolpath's plan: the server stamps it on the draft it sends.
        saved: saved && {
          ...(customView(saved, []).draft ?? saved),
          changed: edited?.changed ?? false,
        },
        plan: enginePlan,
        part: shownInputs.planPart,
        analysis: model && {
          regions: model.regions,
          features: shownCustom.features,
          kernelVersion: model.kernelVersion,
          directions,
        },
        planIsOfSaved,
        // Review Plan reads none of the last run's results while an Apply is out or the run's
        // plan, estimate and folders are read (`resultsLoad`). Plan Part reads them throughout.
        resultsCurrent:
          shownInputs.stage !== 'review' ||
          (shownInputs.resultsLoad.state === 'ready' && !applyingAny),
        materialFree,
        ...(maxTiltOf ? { maxTiltOf } : {}),
      }),
    [
      shownCustom,
      edited,
      saved,
      enginePlan,
      shownInputs,
      model,
      directions,
      planIsOfSaved,
      applyingAny,
      materialFree,
      maxTiltOf,
    ],
  )

  // What it holds for an assembly's Apply, read as the Apply is made.
  const now = useRef({ draft, inputs, name: part.name, closed })
  useLayoutEffect(() => {
    now.current = { draft, inputs, name: part.name, closed }
  })
  const held = useCallback((): HeldPlan | null => {
    const { draft: at, inputs: read, name, closed: shut } = now.current
    if (shut) {
      return null
    }
    // Staged work isn't in the draft yet: Apply would leave it out (D-34).
    if (store.stagedIn(partId)) {
      throw new HeldRefusal(`${name}: Confirm or Discard first.`, partId)
    }
    if (at.state.state !== 'ready') {
      // Not read yet, or not readable: what is kept in the browser for it can't be sent as it is.
      if (!hasPlanEdits(partId)) {
        return null
      }
      throw new HeldRefusal(
        at.state.state === 'error'
          ? `Could not read the plan of ${name}: ${at.state.message}`
          : `${name} is still being read: apply again in a moment.`,
        partId,
      )
    }
    let plan: HeldPlan | null
    try {
      plan = at.heldPlan()
    } catch (error) {
      throw new HeldRefusal(
        read.load.state === 'error'
          ? `The changes to ${name} can't be applied: ${read.load.message}`
          : `${name} is still being read: apply again in a moment.`,
        partId,
        { cause: error },
      )
    }
    // What its page says must wait — a stock it says is wrong — waits here too.
    const blocked = plan && plan.sends !== false ? store.applyBlockOf(partId) : null
    if (blocked) {
      throw new HeldRefusal(`${name}: ${blocked}`, partId)
    }
    return plan
  }, [store, partId])

  const [owner] = useState(() => ({}))
  useLayoutEffect(() => {
    store.publish(owner, partId, {
      draft,
      inputs: shownInputs,
      details,
      planIsOfApplied,
      held,
      unpinned,
    })
  })
  useLayoutEffect(() => () => store.withdraw(owner, partId), [store, owner, partId])
  return null
}

/**
 * A host of its own (`PartDraftHost`), for a page outside an assembly's shell: it reads the
 * workspace's machines itself.
 */
export const LonePartDraftHost: FC<Omit<ComponentProps<typeof PartDraftHost>, 'machines'>> = (
  props,
) => {
  const machines = useProfiles(machineProfileApi.list)
  return <PartDraftHost {...props} machines={machines} />
}

/**
 * A pin on a feature left out of the part machines nothing and can't be selected: it goes from the
 * draft as the sheets flag it, for every part of the assembly, open or not — an edit held for
 * Apply, or, on the plan brought back from Review Plan, untouched, part of that look
 * (`EditOptions.automatic`) — and what went is said, in words, for its page to mark and announce.
 * Only where the plan can be edited now (`editable`), and only on a sheet's word: loading or a
 * failed read flags nothing. Read when the list, the plan as saved or being able to edit changes,
 * not as the draft does: Undo and Discard can put a pin back, and the person's say-so stands until
 * then.
 */
const useInvalidPinsDropped = (
  draft: PartDraft,
  { invalidTags, model, report, sheetValues }: PartInputs,
  editable: boolean,
): Unpinned | null => {
  const { units } = useUnits()
  const [unpinned, setUnpinned] = useState<Unpinned | null>(null)
  const edited = draft.state.state === 'ready' ? draft.state.draft : null
  useEffect(() => {
    if (!editable || !edited || !model || invalidTags.length === 0) {
      return
    }
    const dropped = new Set(invalidTags)
    const pins = assignmentsWhere(edited.setups, (tag) => dropped.has(tagKey(tag)))
    if (pins.length === 0) {
      return
    }
    // The page's own change: the plan brought back from Review Plan, untouched, stays a look.
    const done = draft.editPlan({ kind: 'remove', ids: [], features: pins }, { automatic: true })
    if (done && !('refused' in done)) {
      // The part's model has left these out, so their names are read from the whole report.
      const named = new Map(
        normalizePartReport(report).features.map((feature) => {
          const key = tagKey(feature.tag)
          return [key, featureName(feature.featureType, sheetValues?.[key], units)]
        }),
      )
      const said = (tags: ReadonlyArray<string>) => {
        const keys = [...new Set(tags.map(tagKey))]
        return `${keys.map((key) => named.get(key) ?? 'A feature').join(', ')} unpinned: invalid geometry`
      }
      // Marked on the row each was listed under: a 3 axis setup, or a 3+2 setup's frame.
      const rowOf = (pin: AssignedFeature) =>
        rowOfFeature(edited.setups, pin.setupId, { tag: pin.tag })
      const rows = [...new Set(pins.map(rowOf))]
      setUnpinned({
        text: said(pins.map((pin) => pin.tag)),
        folders: rows.map((id) => ({
          id,
          text: said(pins.filter((pin) => rowOf(pin) === id).map((pin) => pin.tag)),
        })),
      })
    }
    // Read as they stand when this runs: the draft changes by edits, and the report, units and
    // sheets only name what went.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invalidTags, editable, edited?.version])
  return unpinned
}
