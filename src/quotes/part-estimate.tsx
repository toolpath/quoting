import {
  ArrowSquareOutIcon,
  XIcon,
  CaretLeftIcon,
  CircleNotchIcon,
  DownloadSimpleIcon,
  PencilSimpleIcon,
} from '@phosphor-icons/react'
import { Button, cn, EmptyState, Tooltip } from '@toolpath/ui'
import type { PartPick } from '@toolpath/viewer'
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FC,
  type MouseEvent,
} from 'react'
import { Link, NavigationType, useLocation, useNavigate, useNavigationType } from 'react-router'
import { ActionsBar } from '../common/actions-bar'
import { MessageSlot, ORDER, type SlotItem } from '../common/message-slot'
import { tourAnchor, useOfferTour, type PageTourStep } from '../common/tours'
import {
  estimateProfileApi,
  estimateWithoutTimes,
  retryPart,
  type PartSummary,
  type QuoteDetail,
} from '../api'
import { canEstimateWithoutTimes, hasTimes, modelOf, partMade } from '@toolpath/quoting'
import { withUnsendRetry } from '../common/with-confirm-retry'
import { useAskUnsend, useStageOptions } from '../plan/update-plan'
import { moveAssembly, movePart } from './quote-status'
import { EstimateWithoutTimesModal } from './estimate-without-times-modal'
import { DocsLink } from '../docs/docs-link'
import { TRY_AGAIN_TIP, viewOf } from './part-state-view'
import { EstimateSkeleton } from '../estimate/estimate-skeleton'
import { EstimateTable } from '../estimate/estimate-table'
import { lineEntries } from '../estimate/dfm/dfm-explain'
import { DfmStatus } from '../estimate/dfm/dfm-status'
import { DimensionsToggle } from '../common/units-toggle'
import { partSharpCorners, withToolsOnFeatures } from '../common/dfm-flags'
import { NotMachinedPanel } from '../estimate/dfm/not-machined-panel'
import { frameRequestFor } from '../plan/feature-view'
import { useFeatureSheets } from '../plan/use-feature-data'
import { reportKeyOf } from '../estimate/part-reports'
import { notMachinedLines, type NotMachinedLine } from '../estimate/dfm/not-machined'
import { Loading } from '../common/loading'
import { csvFilename, downloadCsv, toCsv } from '../estimate/csv'
import { PartViewer, type RegionFrameRequest } from '../estimate/part-viewer'
import { useActionToolpaths } from '../estimate/use-action-toolpaths'
import { estimateResponseOf } from '../estimate/adapter'
import { isRecord } from '../common/is-record'
import { createRemovalBridge, REMOVAL_BUSY, type RemovalStatus } from '../viewer/removal/types'
import { EstimateOverview, EstimateRail } from '../estimate/estimate-overview'
import { formatDuration } from '../estimate/duration'
import { ProgramView } from '../estimate/program/program-view'
import {
  focusOperations,
  programCatalog,
  programFlags,
  type ProgramFocus,
  type ProgramTarget,
} from '../estimate/program/catalog'
import {
  closeProgramOperation,
  emptyProgramSelection,
  pickProgramFocus,
  pickProgramOperation,
} from '../estimate/program/selection'
import { useProgramReads } from '../estimate/program/use-program-reads'
import { dfmPaint, splitDfmPaint } from '../plan/dfm-plan'
import { hatchPlan, paintPlan } from '../plan/plan-paint'
import { selectionColorsOf, selectionTheme } from '../plan/view-mode'
import { UNANALYZED_ARROW_COLOR } from '../viewer/plan-arrows'
import { usePlayback } from '../viewer/use-playback'
import { useRemovalPreview } from '../viewer/use-removal-preview'
import { modelSelection } from '../estimate/selection'
import { NO_REMOVAL_STOCK, useStockArtifacts } from '../viewer/use-stock-artifacts'
import { useFixtureModel } from '../viewer/use-fixture-model'
import type { RemovalUpcoming } from '../viewer/removal/stock'
import { runKey } from '../common/playback-artifacts'
import { initialStockDisplay } from '../estimate/stock-block'
import {
  directionForSelection,
  setupForSelection,
  toolpathActionIds,
} from '../estimate/setup-direction'
import { useUnits } from '../common/units-context'
import { usePartEstimate } from '../estimate/use-estimate'
import { RenamePartModal } from './rename-part-modal'
import { stockSizeNote } from './stock-size-note'
import { measureOffered } from './stock-size'
import { estimateActions } from './estimate-actions'
import { UNMACHINED_FACE_COLOR } from '../plan/face-colors'
import { useProfiles } from '../profiles/use-profiles'

/**
 * The Estimate page's tour: making the estimate the shop's own. The quantity and the rates on the
 * cost card, the way past a plan that will not come, then the table — typing over a figure,
 * leaving a line out, adding one — and the operations behind the price. The table's steps point at
 * its first group, Machining Time, and are left out where the revision cannot be edited;
 * Estimate without times only where it is on screen.
 */
const ESTIMATE_TOUR: ReadonlyArray<PageTourStep> = [
  {
    id: 'quantity',
    anchor: tourAnchor('estimate-quantity'),
    title: 'Quantity',
    body: 'How many to make. The costs under it are for the whole run, down to the Total.',
    side: 'left',
    docs: 'estimate#quantity',
  },
  {
    id: 'profile',
    anchor: tourAnchor('estimate-profile'),
    title: 'Estimate profile',
    body: 'The rates this part is priced at: the quote’s, or a profile of its own.',
    side: 'left',
    docs: 'estimate#estimate-profile',
  },
  {
    id: 'without-times',
    anchor: tourAnchor('estimate-without-times'),
    title: 'Estimate without times',
    body: 'Where the plan won’t come, price the part by hand, or from its last plan’s times.',
    docs: 'estimate#without-times',
  },
  {
    id: 'figure',
    anchor: tourAnchor('estimate-group'),
    title: 'Machining Time',
    body: 'Click a figure to type over it: typed ones turn blue, stay through a new plan and clear back to the plan’s. Untick a line to leave it out of the price.',
    side: 'top',
    docs: 'estimate#change-a-figure',
  },
  {
    id: 'add',
    anchor: tourAnchor('estimate-add'),
    title: 'Add item',
    body: 'Adds a line to the group: a material, a setup charge, any cost. Drag a line by its handle to reorder it, or an indent right to nest it.',
    side: 'top',
    docs: 'estimate#add-a-line',
  },
  {
    id: 'operation',
    anchor: tourAnchor('estimate-operation'),
    title: 'View program',
    body: 'Inspect the operations behind the price and play their toolpaths.',
    side: 'top',
    align: 'start',
    docs: 'estimate',
  },
]

type ViewIntent = { target: ProgramTarget } | { line: string }
const NO_OPS = 'No operations are available for this estimate'
const EMPTY_KEYS: ReadonlySet<string> = new Set()

/** The choice a navigation within this page carries, as `visit` set it. */
const intentOf = (state: unknown): unknown => (isRecord(state) ? state.estimateIntent : undefined)

export const PartEstimate: FC<{
  part: PartSummary
  locked: boolean
  /** Bumped whenever the quote is re-read, so a change to its estimate profile re-prices the table. */
  pricingVersion: number
  /** The quote's estimate profile, which the part is priced at unless it has its own. */
  quoteEstimateProfile: QuoteDetail['estimateProfile']
  onChanged: () => void
  program?: boolean
  estimateHref?: string
  programHref?: string
  /**
   * The part's assembly where it is split: its parts, moved and approved together, and its own
   * Estimate page, where the counts are, and a part's own estimate.
   */
  assembly?:
    | {
        parts: ReadonlyArray<PartSummary>
        href: string
        partHref?: (part: PartSummary) => string
      }
    | undefined
  /** Its assembly's Plan page, where a body of its file not quoted is linked to. */
  planHref?: string
}> = ({
  part,
  locked,
  pricingVersion,
  quoteEstimateProfile,
  onChanged,
  assembly,
  planHref,
  program = false,
  estimateHref = '',
  programHref = '',
}) => {
  const navigate = useNavigate()
  const location = useLocation()
  const navigation = useNavigationType()
  // What the page shows and allows is the part's state's (`part-state-view.ts`).
  const view = viewOf(part.state, part.planned)
  const {
    payload,
    setPayload,
    replacePayload,
    estimate,
    assemblyQuantity,
    state,
    feedOverride,
    setFeedOverride,
    addToolCharges,
    resumeEditing,
    error,
    saving,
    patchLine,
    patchLines,
    addUserLine,
    removeUserLine,
    duplicateLine,
    convertLine,
    moveLine,
    setQuantity,
    setEstimateProfile,
    settle,
    current,
    retry: readAgain,
  } = usePartEstimate(part.id, part.assemblyId, pricingVersion, part.resultsVersion)
  const estimateProfiles = useProfiles(estimateProfileApi.list)
  const [retryError, setRetryError] = useState<string | null>(null)
  /** The page's last failed request, said in its messages: Back and Confirm point at it. */
  const retryErrorId = useId()
  const [busy, setBusy] = useState(false)
  /** The choice between the previous estimate and a blank one is open. */
  const [choosing, setChoosing] = useState(false)
  const askUnsend = useAskUnsend('estimate')
  /** Whose approval a change takes back, and what moves: the part alone, or its split assembly. */
  const subject = assembly ? 'assembly' : 'part'
  const [renaming, setRenaming] = useState(false)
  const { units, setUnits } = useUnits()
  /** The rows a person has selected. Their features are what the model lights up. */
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  /** Features a DFM badge was clicked to show: lit in place of the selected rows', until a row is. */
  const [shown, setShown] = useState<Array<string> | null>(null)
  /**
   * The Not machined line picked out on the part, by key; whether it is isolated (isolation follows
   * the line picked, and ends with the pick); and the zoom last asked for.
   */
  const [linePick, setLinePick] = useState<string | null>(null)
  const [isolated, setIsolated] = useState(false)
  const [frame, setFrame] = useState<RegionFrameRequest | null>(null)
  const pickLine = (line: NotMachinedLine | null) => {
    setLinePick(line?.key ?? null)
    setShown(line && line.tags.length > 0 ? line.tags : null)
    if (!line) {
      setIsolated(false)
    }
  }
  const select = (next: ReadonlySet<string>) => {
    pickLine(null)
    setSelected(next)
  }

  /**
   * The row playback last moved the selection to, for the table to bring into view. A new object
   * each move, so the same row can be asked for twice.
   */
  const [reveal, setReveal] = useState<{ sourceKey: string } | null>(null)

  // The last good price, from a plan the part has moved on from: shown, greyed out and locked.
  const stale = view.estimate === 'stale'
  // While the part's newest calculation is read, the last one's figures stay to look at, not to edit.
  const readOnly = busy || locked || (payload?.locked ?? false) || stale || !current
  /** Counted 0, the part is not made: no figures to stand behind, nothing to confirm. */
  const made = partMade(part)
  /** Counted 0, yet a part made waits on its size: Measure measures it (`measureOffered`). */
  const measure = !readOnly && assembly !== undefined && measureOffered(part, assembly.parts)

  /*
    What the estimate's times are, where they are not the current plan's own: none (priced without
    a plan) or an earlier plan's, said in the page's messages. Where they are the plan's, a
    machining or setup-charge total typed at the top — while there was no plan, say — outlives the
    plan that comes after it: its cell says so (`plannedTimes`).
  */
  const pricedFrom = useMemo(() => estimateResponseOf(payload?.baseline), [payload?.baseline])
  const plannedTimes = !!pricedFrom && !pricedFrom.withoutPlan && pricedFrom.setups.length > 0
  const withoutTimesNote = !pricedFrom?.withoutPlan
    ? null
    : pricedFrom.setups.length > 0
      ? 'Estimated from the last plan’s times, not the current plan’s'
      : locked || payload?.locked
        ? 'Estimated without machining times'
        : 'Estimated without machining times: enter machining time and setup costs by hand'

  /*
    Tell the quote when this page learns a size it does not have.

    The list and this page are the same component, so walking back to the list re-renders rather
    than re-reads: the row would go on showing the size the quote was loaded with, which for a part
    measured while it was being looked at is no size at all. The measurement happens here, so
    saying so here is what stops a row pulsing over a dimension already on the screen behind it.

    Once: the reload brings a part that has the size, and the condition stops being true.
  */
  const sizeMm = payload?.sizeMm ?? null
  useEffect(() => {
    if (sizeMm && part.size === null) {
      onChanged()
    }
  }, [sizeMm, part.size, onChanged])

  /*
    Open the part in its shop's units: the system its tool crib sizes tools in,
    so its tool diameters, feeds and stock read most naturally in that system — the toggle starts
    there when the part (or a newly chosen crib) arrives.

    Once per part and crib, not on every refresh of the estimate: a reader who flips the toggle
    while looking at the part keeps what they chose. A part with an empty crib leaves the toggle alone.
  */
  const toolUnits = payload?.toolUnits ?? null
  const crib = JSON.stringify(payload?.toolCrib ?? [])
  useEffect(() => {
    if (toolUnits) {
      setUnits(toolUnits)
    }
    // Keyed on the part and its crib's units, never on the toggle itself, so a manual flip holds.
  }, [part.id, crib, toolUnits, setUnits])

  /**
   * The estimate profiles the part can be priced at: its quote's — an id of none, saved as null — or
   * one of its own. The parts list and the quote's count of them read the quote again.
   */
  const quoteProfile = {
    id: '',
    name: `${quoteEstimateProfile?.name ?? 'Built-in rates'} (quote’s)`,
  }
  const ownProfileId = payload?.ownEstimateProfileId ?? null
  const chosenProfile = ownProfileId
    ? (estimateProfiles.profiles.find((profile) => profile.id === ownProfileId) ?? null)
    : quoteProfile
  const chooseProfile = async (id: string) => {
    if (await setEstimateProfile(id || null)) {
      onChanged()
    }
  }

  /** Send a plan Toolpath refused again (billed); the quote's stream says how it goes. */
  const retry = async () => {
    setBusy(true)
    setRetryError(null)
    try {
      await retryPart(part.id)
      onChanged()
    } catch (err) {
      setRetryError(err instanceof Error ? err.message : 'Could not send the plan again.')
    } finally {
      setBusy(false)
    }
  }

  /**
   * Price the part without the plan it is stuck on: blank, or from its previous times. Plan results
   * that arrive later are not saved. Asks before unsending a sent quote.
   */
  const estimateWithout = async (source: 'blank' | 'previous') => {
    setBusy(true)
    setRetryError(null)
    try {
      const next = await withUnsendRetry(
        (unsend) => estimateWithoutTimes(part.id, source, { unsend }),
        () => askUnsend(subject),
      )
      if (next) {
        replacePayload(next)
        onChanged()
      }
      setChoosing(false)
    } catch (err) {
      setRetryError(err instanceof Error ? err.message : 'Could not estimate the part.')
    } finally {
      setBusy(false)
    }
  }

  /** With earlier times there is a choice to make; without, the estimate starts blank. */
  const startWithoutTimes = () => {
    if (hasTimes(part.state)) {
      setChoosing(true)
    } else {
      void estimateWithout('blank')
    }
  }

  /** The way past a plan that will not come, for a part stuck on one, where it can be written. */
  const withoutTimesButton =
    canEstimateWithoutTimes(part.state) && !locked && !(payload?.locked ?? false) ? (
      <Button
        variant="secondary"
        size="sm"
        onClick={startWithoutTimes}
        disabled={busy}
        data-tour="estimate-without-times"
      >
        Estimate without times
      </Button>
    ) : null

  /**
   * Send the part back to Review Plan — and from there to Plan Part, to change its plan, stock,
   * material or machine — the same move as
   * dragging its card there.
   */
  const stageOptions = useStageOptions()
  /** The part's own move, or its split assembly's, judged over every part of it. */
  const moving = subject
  const moveTo = (to: 'review' | 'quote') =>
    assembly
      ? moveAssembly(
          { lead: assembly.parts.find(partMade) ?? part, parts: assembly.parts },
          to,
          stageOptions(part.id, subject),
        )
      : movePart(part, to, stageOptions(part.id))
  const replan = async () => {
    setBusy(true)
    setRetryError(null)
    try {
      await moveTo('review')
      onChanged()
    } catch (err) {
      setRetryError(
        err instanceof Error ? err.message : `Could not move the ${moving} back to Review Plan.`,
      )
    } finally {
      setBusy(false)
    }
  }

  /**
   * Approve the estimate, moving the part into Quote — the same move as dragging its card there,
   * for doing it from the page it was worked on. Its last edits are saved first: once it is in
   * Quote the estimate takes no more, and the approval is of what is on screen.
   */
  const confirmEstimate = async () => {
    const field = document.activeElement
    if (
      field instanceof HTMLInputElement &&
      field.closest('[data-estimate-editor]') &&
      field.getAttribute('aria-invalid') !== 'true'
    ) {
      field.blur()
    }
    setBusy(true)
    setRetryError(null)
    try {
      if (!(await settle(true))) {
        throw new Error(`The estimate could not be saved, so the ${moving} was not moved.`)
      }
      await moveTo('quote')
      onChanged()
    } catch (err) {
      resumeEditing()
      setRetryError(err instanceof Error ? err.message : `Could not move the ${moving} to Quote.`)
    } finally {
      setBusy(false)
    }
  }

  const baseline = pricedFrom ?? null
  const lines = estimate?.lines
  const catalog = useMemo(() => programCatalog(baseline, lines ?? []), [baseline, lines])
  const artifactRun = !current || stale ? null : (payload?.artifactRun ?? null)
  const resultKey = JSON.stringify([
    part.id,
    part.resultsVersion,
    baseline?.planId,
    runKey(payload?.artifactRun ?? null),
    baseline?.withoutPlan,
  ])
  const routeKey = `${location.key}:${String(program)}:${resultKey}`
  const [programState, setProgramState] = useState({
    routeKey,
    selection: emptyProgramSelection,
    tab: 'operations' as 'operations' | 'tools',
    arriveAt: null as ProgramTarget | null,
  })
  const programSelection =
    program && programState.routeKey === routeKey ? programState.selection : emptyProgramSelection
  const setProgramSelection = (selection: typeof emptyProgramSelection) =>
    setProgramState((held) => ({ ...held, routeKey, selection }))
  const intent = useRef<{
    id: string
    resultKey: string
    destination: string
    choice: ViewIntent
  } | null>(null)
  const visit = (destination: string, choice?: ViewIntent) => {
    const id = crypto.randomUUID()
    intent.current = choice ? { id, resultKey, destination, choice } : null
    void navigate(destination, { state: choice ? { estimateIntent: id } : null })
  }
  const [isolationKey, setIsolationKey] = useState<string | null>(null)
  const lastRoute = useRef(routeKey)
  useLayoutEffect(() => {
    if (lastRoute.current === routeKey) {
      return
    }
    lastRoute.current = routeKey
    const queued = intent.current
    intent.current = null
    const choice =
      navigation === NavigationType.Push &&
      queued?.resultKey === resultKey &&
      queued.destination === (program ? programHref : estimateHref) &&
      queued.id === intentOf(location.state)
        ? queued.choice
        : null
    select(EMPTY_KEYS)
    setIsolationKey(null)
    setFrame(null)
    setReveal(null)
    let selection = emptyProgramSelection
    let tab: 'operations' | 'tools' = 'operations'
    if (program && choice && 'target' in choice) {
      const target = choice.target
      if (target.kind === 'folder' || target.kind === 'tool') {
        selection = { ...selection, focus: { kind: target.kind, key: target.key } }
        tab = target.kind === 'tool' ? 'tools' : 'operations'
      } else if (target.kind === 'operation') {
        selection = { ...selection, current: catalog.byKey.has(target.key) ? target.key : null }
      } else if (target.kind === 'operations') {
        selection = { ...selection, carried: target.keys, tags: target.tags ?? [] }
        tab = target.tab ?? 'operations'
      } else {
        tab = 'tools'
      }
    }
    if (!program && choice && 'line' in choice) {
      const sourceKey = `user:${choice.line}`
      setSelected(new Set([sourceKey]))
      setReveal({ sourceKey })
    }
    const arriveAt = program && choice && 'target' in choice ? choice.target : null
    setProgramState({ routeKey, selection, tab, arriveAt })
  }, [routeKey, resultKey, program, programHref, estimateHref, catalog, navigation, location.state])

  const reportKey = reportKeyOf(part)
  const [reported, setReport] = useState<{ key: string | undefined; report: unknown } | null>(null)
  const onReport = useCallback(
    (report: unknown, key: string | undefined) => setReport({ report, key }),
    [],
  )
  const report = reported?.key === reportKey ? reported.report : null
  const sheets = useFeatureSheets(part.id, modelOf(part.state) === 'ready', reportKey)
  const reads = useProgramReads({
    part,
    payload,
    report,
    sheets,
    program,
    accepted: current && !stale,
  })
  const members = useMemo(
    () => focusOperations(catalog, programSelection.focus),
    [catalog, programSelection.focus],
  )
  const currentOperation = programSelection.current
    ? catalog.byKey.get(programSelection.current)
    : undefined
  const programHighlights = programSelection.focus
    ? members.map((operation) => operation.sourceKey)
    : programSelection.carried
  const transportOrder = useMemo(
    () => members.map((op) => ({ ...op, enabled: op.line.enabled })),
    [members],
  )
  const [prefetch, setPrefetch] = useState<Array<string>>([])
  const [bridge] = useState(createRemovalBridge)
  const beginSeek = useCallback(() => {
    bridge.seekEpoch++
  }, [bridge])
  const legacyPaths = toolpathActionIds(lines ?? [], selected)
  const [knownPaths, setKnownPaths] = useState<ReadonlySet<string>>(new Set())
  const standing =
    !currentOperation && programSelection.focus?.kind === 'tool'
      ? members.find(
          (operation) =>
            operation.line.enabled &&
            operation.total !== null &&
            !knownPaths.has(operation.actionId),
        )
      : undefined
  const pathActions = program
    ? currentOperation
      ? [currentOperation.actionId]
      : catalog.operations
          .filter((op) => programHighlights.includes(op.sourceKey))
          .map((op) => op.actionId)
    : legacyPaths
  const { toolpaths, toolpathOf, failedOf } = useActionToolpaths(
    part.id,
    artifactRun ? pathActions : [],
    program && artifactRun ? prefetch : [],
    artifactRun,
  )
  // Which operations turned out to have no path, taken note of as the paths land. Done while
  // rendering rather than in an effect, and only where what is known has changed.
  const missingPaths = new Set(
    catalog.operations.filter((op) => toolpathOf(op.actionId) === null).map((op) => op.actionId),
  )
  if (
    knownPaths.size !== missingPaths.size ||
    ![...missingPaths].every((id) => knownPaths.has(id))
  ) {
    setKnownPaths(missingPaths)
  }

  const playbackScope = `${String(program)}:${resultKey}:${runKey(artifactRun)}`
  const playback = usePlayback({
    scope: playbackScope,
    // Autoplay starts on at each visit to Program and keeps its setting through the visit, a new
    // calculation included.
    visit: program ? 'program' : 'estimate',
    actionId: currentOperation?.actionId ?? null,
    selection: [],
    order: transportOrder,
    toolpathOf,
    failedOf,
    select: (sourceKey) =>
      setProgramSelection({ ...programSelection, current: sourceKey, carried: [], tags: [] }),
    prefetch: setPrefetch,
    inspection: true,
    canPlay: program && artifactRun !== null,
    skipCurrent: programSelection.focus !== null,
    beforeSeek: beginSeek,
  })
  const pause = () => {
    if (playback.playing) {
      playback.onPlayPause()
    }
  }
  const pick = (key: string) => {
    pause()
    const next = pickProgramOperation(catalog, programSelection, key)
    if (next.current && next.current === programSelection.current) {
      playback.onSeek(playback.total)
    }
    setProgramSelection(next)
  }
  const pickFocus = (focus: ProgramFocus) => {
    pause()
    const next = pickProgramFocus(
      catalog,
      programSelection,
      focus,
      (id) =>
        catalog.operations.some(
          (operation) =>
            operation.actionId === id && operation.line.enabled && operation.total !== null,
        ) && toolpathOf(id) !== null,
    )
    if (next.current && next.current === programSelection.current) {
      playback.onSeek(playback.total)
    }
    setProgramSelection(next)
  }
  const clearProgram = () => {
    pause()
    setProgramSelection(emptyProgramSelection)
  }
  const closeCurrent = () => {
    pause()
    setProgramSelection(closeProgramOperation(catalog, programSelection))
  }
  const clearFocus = () => {
    pause()
    setProgramSelection({ ...emptyProgramSelection, current: programSelection.current })
  }
  const goBack = () => visit(estimateHref)
  const escape = () => {
    if (programSelection.current) {
      closeCurrent()
    } else if (
      programSelection.focus ||
      programSelection.carried.length > 0 ||
      programSelection.tags.length > 0 ||
      linePick
    ) {
      clearProgram()
      pickLine(null)
      setIsolationKey(null)
    } else {
      goBack()
    }
  }
  const removalOpen = program && artifactRun !== null && currentOperation !== undefined
  const { enabled: removalPreview, change: setRemovalPreview } = useRemovalPreview(
    removalOpen,
    playbackScope,
  )
  const stockMesh = useStockArtifacts(
    part.id,
    program ? artifactRun : null,
    pathActions,
    playback.autoplay && playback.open ? prefetch : [],
    removalPreview && currentOperation ? currentOperation.actionId : null,
  )
  const [removalReading, setRemovalReading] = useState<{
    scope: string
    actionId: string
    status: RemovalStatus | null
  } | null>(null)
  const onRemovalStatus = useCallback(
    (actionId: string, status: RemovalStatus | null) => {
      setRemovalReading({ scope: playbackScope, actionId, status })
    },
    [playbackScope],
  )
  const removalStatus: RemovalStatus | null = !currentOperation
    ? null
    : !artifactRun
      ? { kind: 'unavailable', reason: 'Playback is unavailable for this calculation' }
      : currentOperation.total === null || playback.toolpath === null
        ? { kind: 'unavailable', reason: 'No toolpath for this operation' }
        : removalPreview &&
            removalReading?.scope === playbackScope &&
            removalReading.actionId === currentOperation.actionId
          ? removalReading.status
          : removalPreview && stockMesh.checkpoints.status === 'loading'
            ? REMOVAL_BUSY
            : removalPreview && stockMesh.checkpoints.message
              ? { kind: 'unavailable', reason: NO_REMOVAL_STOCK }
              : null
  // The way the part is held for what Program shows: the operation's setup, else the focused
  // folder's. The viewer eases the part round to it, so the setup faces the camera; nothing picked
  // leaves it as it is held.
  const programDirection =
    currentOperation?.setupDirection ??
    (programSelection.focus?.kind === 'folder'
      ? catalog.byFolder.get(programSelection.focus.key)?.operations[0]?.setupDirection
      : undefined) ??
    null
  const activeTool = currentOperation
    ? (catalog.tools.get(currentOperation.toolKey)?.spec ?? null)
    : null
  const removalUpcoming = useMemo(
    (): Array<RemovalUpcoming> =>
      stockMesh.upcomingCheckpoints.flatMap((checkpoints) => {
        const op = catalog.operations.find(
          (operation) => operation.actionId === checkpoints.actionId,
        )
        if (!op) {
          return []
        }
        const direction = op.direction
        return [
          {
            checkpoints,
            toolpath: toolpathOf(op.actionId),
            tool: catalog.tools.get(op.toolKey)?.spec ?? null,
            direction: direction ? [direction.x, direction.y, direction.z] : null,
            total: op.total ?? 0,
          },
        ]
      }),
    [stockMesh.upcomingCheckpoints, catalog, toolpathOf],
  )
  const flags = payload?.dfm?.flags
  const projectedFlags = useMemo(() => programFlags(flags ?? []), [flags])
  // A check without the part's faces has no Not machined list, so the rail's rules say it.
  const listed = payload?.dfm?.coverage?.notMachined !== undefined
  const railFlags = useMemo(() => programFlags(flags ?? [], listed), [flags, listed])
  const sharpCorners = useMemo(() => partSharpCorners(payload?.dfm), [payload?.dfm])
  const modelKeys = useMemo(() => modelSelection(lines ?? [], selected), [lines, selected])
  const selectedDirection = directionForSelection(lines ?? [], modelKeys)
  // What holds the part in the setup in view: the current operation's on View program, a focused
  // setup's, or the folder picked on the estimate (Review Plan's vise). None with nothing picked, or
  // rows of several setups.
  const viseGlb = useFixtureModel(
    part.id,
    artifactRun,
    setupForSelection(
      lines ?? [],
      program
        ? new Set(
            currentOperation
              ? [currentOperation.sourceKey]
              : programSelection.focus?.kind === 'folder'
                ? [programSelection.focus.key]
                : [],
          )
        : modelKeys,
      pricedFrom?.setups ?? [],
    ),
    // Every setup's read up front, so playback moves from one to the next without a gap.
    { prefetch: true },
  )
  const estimateTags = catalog.operations
    .filter((op) => legacyPaths.includes(op.actionId))
    .flatMap((op) => op.tags)
  const tagsOf = (tags: ReadonlyArray<string>) =>
    [...new Set(tags)].filter((tag) => reads.featureOf(tag) !== null)
  const isolatedTags = tagsOf(shown ?? estimateTags)
  const useRegions = isolatedTags.some(reads.isTrimmed)
  const regionsOf = (tags: ReadonlyArray<string>) => [
    ...new Set(tags.flatMap((tag) => reads.featureOf(tag)?.regions ?? [])),
  ]
  const gaps = reads.regionsMatch ? (payload?.dfm?.coverage?.gaps ?? []) : []
  const setIsolate = (key: string, tags: Array<string>) => {
    select(EMPTY_KEYS)
    const next = isolationKey === key ? null : key
    setIsolationKey(next)
    setIsolated(next !== null)
    setShown(next === null ? null : tags)
  }
  const programTagsOn = (event: PartPick) => {
    const trimmed = [...catalog.byFeature.keys()].filter(
      (tag) => reads.isTrimmed(tag) && reads.featureOf(tag)?.regions.includes(event.region),
    )
    return [
      ...new Set([
        ...trimmed,
        ...event.ranked.map((tag) => tag.toLowerCase()),
        ...event.owners.map((tag) => tag.toLowerCase()),
      ]),
    ]
  }
  const onProgramPick = (event: PartPick) => {
    if (event.doubled || event.modifiers.secondary) {
      return
    }
    const tag = programTagsOn(event).find((tag) => catalog.byFeature.has(tag))
    if (tag) {
      pickFocus({ kind: 'feature', key: tag })
    }
  }
  const linkProgram = (label: string, target?: ProgramTarget, compact = false) =>
    catalog.operations.length > 0 && programHref ? (
      <Link
        to={programHref}
        aria-label={label}
        className={cn(
          'inline-flex min-w-0 shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium text-gray-600 hover:bg-gray-50 focus-visible:outline-info dark:text-zinc-200 dark:hover:bg-zinc-800',
          !compact && 'border border-gray-100 dark:border-zinc-800',
        )}
        onClick={(event: MouseEvent<HTMLAnchorElement>) => {
          event.stopPropagation()
          if (
            target &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.altKey &&
            !event.shiftKey &&
            event.button === 0
          ) {
            event.preventDefault()
            visit(programHref, { target })
          }
        }}
      >
        {!compact ? label : null}
        <ArrowSquareOutIcon aria-hidden />
      </Link>
    ) : (
      <Tooltip tip={NO_OPS}>
        <button
          type="button"
          aria-label={label}
          aria-disabled="true"
          className="px-1.5 py-0.5 text-xs text-gray-400"
        >
          {compact ? <ArrowSquareOutIcon /> : label}
        </button>
      </Tooltip>
    )
  useOfferTour(
    'estimate',
    ESTIMATE_TOUR,
    !program && made && Boolean(estimate) && (payload?.baseline ?? null) !== null,
  )

  if (!payload || !estimate) {
    return error ? (
      <EmptyState
        title="Estimate not loaded"
        description={<span role="alert">{error}</span>}
        action={
          <div className="flex gap-2">
            <Button variant="secondary" onClick={readAgain}>
              Retry
            </Button>
            {program ? (
              <Button variant="secondary" onClick={goBack}>
                Back to estimate
              </Button>
            ) : (
              linkProgram('View program')
            )}
          </div>
        }
      />
    ) : (
      <div className="grid gap-2">
        <Loading extent="panel" />
        {program ? (
          <Button variant="secondary" onClick={goBack}>
            Back to estimate
          </Button>
        ) : (
          linkProgram('View program')
        )}
      </div>
    )
  }

  const { totals, settings } = estimate

  const dfmFlags = flags ?? []
  const coverage = payload.dfm?.coverage
  const dfmEntries = lineEntries(estimate.lines, projectedFlags)
  // What is left, a group per reason: what nothing machines, then what is roughed but not finished.
  const notMachinedSections = notMachinedLines(
    [...(coverage?.notMachined ?? []), ...(coverage?.notFinished ?? [])],
    dfmFlags,
    units,
    pricedFrom?.issues,
  )

  /*
    The page's messages, at the top of the table. A part not made has no figures for them to be
    about: only a failed request is said. Where the revision is locked, what only an edit gets
    past is not said.
  */
  const tryAgain = (
    <Tooltip tip={TRY_AGAIN_TIP}>
      <Button variant="secondary" size="sm" onClick={() => void retry()} disabled={busy}>
        Try again
      </Button>
    </Tooltip>
  )
  // The plan was edited and not yet planned: the way to its page, where it is asked for.
  const openPlan =
    part.state.kind === 'priced' && planHref ? (
      <Link
        to={planHref}
        className="whitespace-nowrap font-medium underline underline-offset-2 hover:text-gray focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75"
      >
        Open plan
      </Link>
    ) : null
  const messages: Array<SlotItem> = [
    ...(retryError
      ? [
          {
            id: 'request',
            variant: 'danger' as const,
            order: ORDER.actionError,
            text: <span id={retryErrorId}>{retryError}</span>,
          },
        ]
      : []),
    ...(error
      ? [
          {
            id: 'estimate',
            variant: 'danger' as const,
            order: ORDER.actionError,
            text: error,
            // The newest calculation could not be read: reading it again is the way on.
            action: !current ? (
              <Button variant="secondary" size="sm" onClick={readAgain}>
                Retry
              </Button>
            ) : undefined,
          },
        ]
      : []),
    ...(made && stale && !locked && view.note
      ? [
          {
            id: 'stale',
            // Toolpath still at work is a wait; anything else stands until somebody acts.
            variant: part.state.kind === 'updating' ? ('info' as const) : ('warning' as const),
            order: ORDER.stale,
            text: view.note,
            ...(view.docs ? { docs: view.docs } : {}),
            action:
              view.retry || withoutTimesButton || openPlan ? (
                <div className="flex gap-2">
                  {view.retry ? tryAgain : null}
                  {withoutTimesButton}
                  {openPlan}
                </div>
              ) : undefined,
          },
        ]
      : []),
    ...(made && withoutTimesNote
      ? [
          {
            id: 'without-times',
            variant: 'info' as const,
            order: ORDER.withoutTimes,
            text: withoutTimesNote,
          },
        ]
      : []),
    ...[
      made
        ? stockSizeNote({
            part,
            parts: assembly?.parts ?? [part],
            partHref: assembly?.partHref,
            planHref,
          })
        : null,
    ].filter((item) => item !== null),
  ]

  const actions = estimateActions(
    {
      stage: part.stage,
      locked: locked || payload.locked,
      hasTimes: payload.baseline !== null,
      stale,
      busy,
      subject,
      made,
      reading: !current,
      describedBy: retryError ? retryErrorId : undefined,
    },
    {
      export: () => downloadCsv(csvFilename(part.name), toCsv(estimate, units)),
      back: () => void replan(),
      confirm: () => void confirmEstimate(),
    },
    <DownloadSimpleIcon className="size-3.5" aria-hidden />,
  )
  // View program opens another view of the part rather than acting on the estimate, so it leads
  // the bar, set apart from the actions, where a first visit reads first.
  const headerActions = [
    {
      key: 'program',
      label: 'View program',
      icon: <ArrowSquareOutIcon className="size-3.5" aria-hidden />,
      tour: 'estimate-operation',
      divided: true,
      disabled: catalog.operations.length > 0 && programHref ? null : NO_OPS,
      onClick: () => {
        if (programHref) {
          visit(programHref)
        }
      },
    },
    ...actions,
  ]
  const notMachined = (
    <NotMachinedPanel
      sections={notMachinedSections}
      selected={linePick}
      onSelect={(line) => {
        pickLine(line)
        setIsolationKey(null)
      }}
      onZoom={(line) => {
        pickLine(line)
        if (reads.regionsMatch) {
          setFrame(frameRequestFor(line.regions, line.features[0]?.direction))
        }
      }}
      isolated={isolated}
      onIsolate={(line) => {
        const off = isolated && linePick === line.key
        pickLine(line)
        setIsolationKey(off ? null : 'not-machined')
        setIsolated(!off)
      }}
      {...(planHref === undefined ? {} : { planHref })}
    />
  )
  // The one folder the model is showing the paths of, for the caption on it.
  const railFolder = selected.size === 1 ? catalog.byFolder.get([...selected][0]!) : undefined
  const clearEstimate = () => {
    select(EMPTY_KEYS)
    setIsolationKey(null)
  }
  if (program) {
    const result = reads.details?.results
    const focusFolder =
      programSelection.focus?.kind === 'folder' ? programSelection.focus.key : null
    const selectedSetup = result?.setups.find((setup) => `setup:${setup.idx}` === focusFolder)
    const colorOf = (key: string) => {
      const setup = result?.setups.find((each) => `setup:${each.idx}` === key)
      const direction = setup?.orientations[0]
      const color =
        setup && direction
          ? reads.colorOf({ ...direction, setupId: setup.id })
          : UNANALYZED_ARROW_COLOR
      return `#${color.toString(16).padStart(6, '0')}`
    }
    const standingPath = standing ? toolpathOf(standing.actionId) : null
    const charged = new Map(
      state.userLines.flatMap((line) => (line.fromTool ? [[line.fromTool, line] as const] : [])),
    )
    return (
      <div data-estimate-editor className="relative h-full">
        <ProgramView
          key={routeKey}
          title={part.name}
          dimensions={sizeMm ? <DimensionsToggle sizeMm={sizeMm} /> : part.size}
          actions={
            <>
              <Button variant="secondary" onClick={goBack}>
                Back to estimate
              </Button>
              <ActionsBar actions={actions.slice(-1)} />
            </>
          }
          messages={
            reads.planError
              ? [
                  ...messages,
                  {
                    id: 'program-plan',
                    variant: 'warning',
                    order: ORDER.stale,
                    text: reads.planError,
                    action: (
                      <Button variant="secondary" size="sm" onClick={reads.retry}>
                        Retry
                      </Button>
                    ),
                  },
                ]
              : messages
          }
          back={goBack}
          catalog={catalog}
          current={currentOperation}
          focus={programSelection.focus}
          members={new Set(programHighlights)}
          reads={reads}
          entries={dfmEntries}
          leftOut={notMachinedSections.length > 0 ? notMachined : null}
          currency={settings.currency}
          price={totals.extended}
          pieces={totals.quantity}
          each={totals.quantity > 0 ? totals.extended / totals.quantity : 0}
          charged={charged}
          readOnly={readOnly || !made}
          saving={saving}
          playback={playback}
          removal={removalPreview}
          removalStatus={removalStatus}
          colorOf={colorOf}
          startTab={programState.routeKey === routeKey ? programState.tab : 'operations'}
          arriveAt={programState.routeKey === routeKey ? programState.arriveAt : null}
          pickFocus={pickFocus}
          pick={pick}
          close={closeCurrent}
          whole={closeCurrent}
          clearFocus={clearFocus}
          escape={escape}
          changeRemoval={setRemovalPreview}
          changeDuration={(key, value) => patchLine(key, 'durationSeconds', value)}
          charge={addToolCharges}
          reveal={(line) => visit(estimateHref, { line })}
          emptyReason={catalog.operations.length === 0 ? NO_OPS : null}
          viewer={({ mode, partLook, toolLook }) => {
            const openId = selectedSetup?.id ?? null
            const selectedTags = tagsOf(
              linePick && shown
                ? shown
                : programSelection.focus?.kind === 'feature'
                  ? [programSelection.focus.key]
                  : currentOperation
                    ? currentOperation.tags
                    : programSelection.tags,
            )
            const selectedRegions = selectedTags.some(reads.isTrimmed)
              ? regionsOf(selectedTags)
              : []
            const dfm =
              mode === 'dfm' && result
                ? splitDfmPaint(
                    dfmPaint(withToolsOnFeatures(projectedFlags), null),
                    reads.isTrimmed,
                    (tag) => reads.featureOf(tag)?.regions ?? [],
                  )
                : { byTag: [], byFace: [] }
            const painted = paintPlan({
              coverage: result?.coverage?.faces ?? null,
              setups: result?.setups ?? [],
              openId,
              colorOf: reads.colorOf,
              mode,
              notMachined: false,
              dfm: dfm.byFace,
              pickedFlag: null,
              pickedFeature: selectedTags.length > 0 && !selectedSetup,
              showReach: false,
              results: true,
            })
            const sharing =
              mode === 'directions'
                ? reads.details?.faces({ tab: 'results', openId, everyFrame: true })
                : undefined
            const faces = sharing?.faces ?? []
            const shared = sharing?.shared ?? []
            return (
              <PartViewer
                partId={part.id}
                reportKey={reportKey}
                onReport={onReport}
                analysis={modelOf(part.state)}
                sheets={sheets}
                externalTransport
                partLook={partLook}
                toolLook={toolLook}
                directions={false}
                onMiss={() => {
                  clearProgram()
                  pickLine(null)
                  setIsolationKey(null)
                }}
                onPickFeature={onProgramPick}
                hoverReadings={(pick) => {
                  const tags = programTagsOn(pick)
                  const winner = tags.find((tag) => catalog.byFeature.has(tag))
                  return [...new Set(winner ? [winner, ...tags] : tags)].flatMap((tag) => {
                    const feature = reads.featureOf(tag)
                    return feature ? [{ tag, name: feature.label }] : []
                  })
                }}
                hoverNote={(tag) => {
                  const operations = catalog.byFeature.get(tag.toLowerCase()) ?? []
                  return operations.length > 0
                    ? { title: 'Operations', lines: operations.map((op) => op.line.name) }
                    : null
                }}
                selection={selectedRegions.length > 0 ? [] : selectedTags}
                pickedRegions={selectedRegions}
                highlights={dfm.byTag}
                regionHighlights={painted}
                regionHatches={hatchPlan(faces, shared, reads.colorOf)}
                theme={selectionTheme(selectionColorsOf(mode))}
                isolate={isolated && selectedRegions.length === 0 && selectedTags.length > 0}
                isolateRegions={
                  isolated
                    ? isolationKey === 'not-machined'
                      ? gaps
                      : selectedRegions.length > 0
                        ? selectedRegions
                        : undefined
                    : undefined
                }
                frameRegions={frame}
                sharpCorners={sharpCorners}
                {...initialStockDisplay(payload)}
                stockGlb={stockMesh.glb}
                stockMeshKey={stockMesh.key}
                stockScope={stockMesh.scope}
                stockStatus={stockMesh.status}
                onStockError={stockMesh.onDecodeError}
                toolpaths={toolpaths}
                playback={playback}
                playbackTool={activeTool}
                playbackDirection={currentOperation?.direction}
                fixtureGlb={viseGlb}
                viewDirection={programDirection}
                standingTool={
                  standing && standingPath
                    ? {
                        actionId: standing.actionId,
                        total: standing.total ?? 0,
                        toolpath: standingPath,
                        tool: catalog.tools.get(standing.toolKey)?.spec ?? null,
                        direction: standing.direction ?? null,
                      }
                    : undefined
                }
                removalBridge={bridge}
                removalPreview={removalPreview}
                onRemovalStatus={onRemovalStatus}
                removalCheckpoints={stockMesh.checkpoints}
                removalUpcoming={removalUpcoming}
              />
            )
          }}
        />
      </div>
    )
  }

  return (
    <div data-estimate-editor className="h-full overflow-auto px-3 pb-4 pt-3 [container-type:size]">
      <div className="grid gap-x-3 @[66rem]:grid-cols-[minmax(0,1fr)_19rem] @[72rem]:grid-cols-[minmax(0,1fr)_21rem] @[80rem]:grid-cols-[minmax(0,1fr)_24rem]">
        {/* Across both columns, so its actions have room on one line. */}
        <div className="order-first flex flex-wrap items-center justify-between gap-4 pb-2 @[66rem]:col-span-2 @[66rem]:row-start-1">
          <div className="group pointer-events-auto min-w-0">
            {/* A part of a split assembly: back to the assembly's own page, where its count is. */}
            {assembly ? (
              <Link
                to={assembly.href}
                className="mb-0.5 flex items-center gap-1 text-xs text-gray-300 hover:text-gray focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 dark:text-zinc-400 dark:hover:text-zinc-200"
              >
                <CaretLeftIcon className="size-3 shrink-0" aria-hidden />
                <span className="truncate">{part.assemblyName}</span>
                <span className="shrink-0 tabular-nums">{`· ×${part.count} per assembly`}</span>
              </Link>
            ) : null}
            <div className="flex flex-wrap items-baseline gap-x-3">
              <div className="flex items-center gap-1.5">
                <h1 className="truncate text-lg font-bold text-gray-600 dark:text-zinc-50">
                  {part.name}
                </h1>
                {/* Beside the name rather than pinned to a corner: the header floats over the model,
              so there is no panel edge for it to sit against. Nothing to rename on a locked
              revision, where the name is part of what was offered. */}
                {readOnly ? null : (
                  <button
                    type="button"
                    onClick={() => setRenaming(true)}
                    aria-label="Rename part"
                    className="rounded p-1 text-gray-300 dark:text-zinc-400 opacity-0 transition group-focus-within:opacity-100 group-hover:opacity-100 hover:bg-gray-100 hover:text-gray focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 dark:hover:bg-zinc-700 dark:hover:text-zinc-100 [@media(hover:none)]:opacity-100"
                  >
                    <PencilSimpleIcon className="size-3.5" aria-hidden />
                  </button>
                )}
              </div>
              {/*
          The measured size, from the estimate's own payload rather than the quote's copy of the
          part: the quote was read when the page opened and the measurement often lands after
          that, so reading it here is what makes the line appear during the wait instead of
          arriving with the price. The quote's copy is the fallback for a part measured long ago.
          */}
              {sizeMm ? (
                <DimensionsToggle sizeMm={sizeMm} />
              ) : part.size ? (
                <p className="text-xs text-gray-300 dark:text-zinc-400">{part.size}</p>
              ) : null}
            </div>
          </div>
          <div className="relative flex items-center gap-2">
            {/* The page at work, marked beside what it holds back: a save on its way, or the newest
            calculation read. A read that failed says so in the page's messages instead. It takes
            no width, which would wrap the actions onto a second line while it shows. */}
            {saving || (!current && !error) ? (
              <CircleNotchIcon
                weight="bold"
                role="img"
                aria-label={saving ? 'Saving' : 'Updating'}
                className="absolute right-full top-1/2 -mt-1.5 mr-px size-3 animate-spin text-gray-300 dark:text-zinc-400"
              />
            ) : null}
            {/* Export reads the estimate, so a closed revision exports too; Back and Confirm are the
            stage's own way back and on, from Estimate alone — each greyed with why where it does
            not apply (`estimateActions`). Confirm is the page's one way on. */}
            <ActionsBar actions={headerActions} />
          </div>
        </div>
        <div className="min-w-0 @[66rem]:col-start-1 @[66rem]:row-start-2">
          <EstimateOverview
            estimate={estimate}
            payload={payload}
            catalog={catalog}
            link={linkProgram}
            profile={chosenProfile}
            profiles={[quoteProfile, ...estimateProfiles.profiles]}
            profilesLoading={estimateProfiles.loading}
            assemblyQuantity={assemblyQuantity}
            feedOverride={feedOverride}
            readOnly={readOnly || !made || payload.baseline === null}
            made={made}
            stale={stale || !current}
            quantity={setQuantity}
            setFeed={setFeedOverride}
            setProfile={(id) => void chooseProfile(id)}
          />
          <section className="mt-2.5">
            <MessageSlot id="estimate-messages" items={messages} className="mb-2" />
            {!made ? (
              /*
                Counted 0: not priced, ordered or on the documents. Its count is the assembly's,
                opened from here. Where a part made is cut from a body of it, its size is what that
                part waits on: Measure sends its analysis alone (billed).
              */
              <EmptyState
                size="compact"
                title="Not made"
                description={
                  measure
                    ? 'Counted 0 per assembly; a part cut from it waits on its size'
                    : 'Counted 0 per assembly, so not priced'
                }
                action={
                  // Measure is offered only within an assembly (`measure` needs one).
                  assembly ? (
                    <span className="flex items-center gap-3">
                      {measure ? (
                        <Button variant="secondary" onClick={() => void retry()} disabled={busy}>
                          Measure
                        </Button>
                      ) : null}
                      <Link
                        to={assembly.href}
                        className="text-sm font-medium text-gray-600 underline underline-offset-2 hover:text-gray focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 dark:text-zinc-100"
                      >
                        Open assembly
                      </Link>
                    </span>
                  ) : undefined
                }
              />
            ) : payload.baseline === null ? (
              /*
                The table's own shape while the times are calculated, and nothing else. No message
                above it: a pulsing table already says "this is coming", and a sentence saying the
                same thing is one more line to read on a page that is mid-thought. The model beside
                it is there to look at meanwhile — the part was tessellated long before it was
                planned — so the page is half ready rather than not ready, and looks it. The way
                past a plan that will not come stays above it.

                A failure is different in kind: nothing is coming, and there is something to press.
              */
              view.estimate === 'failed' ? (
                <EmptyState
                  size="compact"
                  title={view.status.label ?? 'No estimate'}
                  description={
                    view.docs ? (
                      <>
                        {view.note} <DocsLink place={view.docs} />
                      </>
                    ) : (
                      view.note
                    )
                  }
                  action={
                    (view.retry && !readOnly) || withoutTimesButton ? (
                      <div className="flex justify-center gap-2">
                        {view.retry && !readOnly ? tryAgain : null}
                        {withoutTimesButton}
                      </div>
                    ) : undefined
                  }
                  className="rounded-xl border border-dashed border-gray-100 bg-white dark:border-zinc-800 dark:bg-zinc-900"
                />
              ) : (
                <>
                  {withoutTimesButton ? (
                    <div className="mb-3 flex justify-end">{withoutTimesButton}</div>
                  ) : null}
                  <EstimateSkeleton />
                </>
              )
            ) : (
              <div
                className={cn(
                  'transition-opacity',
                  stale
                    ? 'pointer-events-none select-none opacity-50'
                    : // The newest calculation on its way: these figures are the last one's.
                      !current && 'opacity-60',
                )}
                aria-disabled={stale || undefined}
              >
                <EstimateTable
                  estimate={estimate}
                  readOnly={readOnly}
                  selected={selected}
                  onSelect={(keys) => {
                    select(keys)
                    setIsolationKey(null)
                  }}
                  folderDepth
                  folderNote={(line) => {
                    const operations =
                      catalog.byFolder.get(line.sourceKey)?.operations ??
                      catalog.operations.filter((op) =>
                        toolpathActionIds(estimate.lines, new Set([line.sourceKey])).includes(
                          op.actionId,
                        ),
                      )
                    return `${operations.length} ops · ${new Set(operations.map((op) => op.toolKey)).size} tools · ${operations.filter((op) => op.toolChange).length} tool changes`
                  }}
                  folderLink={(line) =>
                    linkProgram(
                      `View ${line.name} in program`,
                      catalog.byFolder.has(line.sourceKey)
                        ? { kind: 'folder', key: line.sourceKey }
                        : {
                            kind: 'operations',
                            keys: catalog.operations
                              .filter((op) =>
                                toolpathActionIds(
                                  estimate.lines,
                                  new Set([line.sourceKey]),
                                ).includes(op.actionId),
                              )
                              .map((op) => op.sourceKey),
                          },
                      true,
                    )
                  }
                  reveal={reveal}
                  onPatchLine={patchLine}
                  onPatchLines={patchLines}
                  onAddLine={addUserLine}
                  onRemoveUserLine={removeUserLine}
                  onDuplicateLine={duplicateLine}
                  onConvertLine={convertLine}
                  onMoveLine={moveLine}
                  plannedTimes={plannedTimes}
                />
              </div>
            )}
          </section>

          {choosing ? (
            <EstimateWithoutTimesModal
              busy={busy}
              error={retryError}
              onChoose={(source) => void estimateWithout(source)}
              onClose={() => setChoosing(false)}
            />
          ) : null}

          {renaming ? (
            <RenamePartModal
              partId={part.id}
              name={part.name}
              onClose={() => setRenaming(false)}
              onRenamed={() => {
                setRenaming(false)
                // The name is the row in the parts list and the line on the quote, so the change has
                // to reach the copy of this part the page was handed.
                onChanged()
              }}
            />
          ) : null}
        </div>
        {/* One height, about the estimate's with its groups closed, so opening a folder doesn't
            stretch the model; the rail follows the scroll inside this. */}
        <div className="order-first mb-2.5 h-[16rem] @[66rem]:order-none @[66rem]:col-start-2 @[66rem]:row-start-2 @[66rem]:mb-0 @[66rem]:h-auto @[66rem]:min-h-[31.5rem]">
          <EstimateRail
            className="h-full @[66rem]:sticky @[66rem]:top-0 @[66rem]:h-[min(31.5rem,100cqh)]"
            payload={payload}
            catalog={catalog}
            flags={railFlags}
            thumbnail={
              <PartViewer
                thumbnail
                partId={part.id}
                reportKey={reportKey}
                onReport={onReport}
                analysis={modelOf(part.state)}
                selection={useRegions ? [] : isolatedTags}
                pickedRegions={useRegions ? regionsOf(isolatedTags) : undefined}
                isolate={isolated && !useRegions && isolatedTags.length > 0}
                isolateRegions={
                  isolationKey === 'not-machined' && gaps.length > 0
                    ? gaps
                    : isolated && useRegions
                      ? regionsOf(isolatedTags)
                      : undefined
                }
                regionHighlights={
                  isolationKey === 'not-machined'
                    ? gaps.map((region) => ({ region, color: UNMACHINED_FACE_COLOR, weight: 0.7 }))
                    : undefined
                }
                frameRegions={frame}
                onMiss={clearEstimate}
                toolpaths={toolpaths}
                viewDirection={selectedDirection}
                fixtureGlb={viseGlb}
              />
            }
            caption={
              railFolder ? (
                <span className="flex items-center gap-1 rounded-full bg-info/15 py-0.5 pl-2.5 pr-1 text-xs text-gray-600 dark:text-zinc-100">
                  <span className="tabular-nums">
                    {railFolder.name} · {railFolder.operations.length} ops ·{' '}
                    {formatDuration(railFolder.seconds)}
                  </span>
                  <button
                    type="button"
                    aria-label="Clear folder preview"
                    className="rounded-full p-0.5 hover:bg-info/20"
                    onClick={clearEstimate}
                  >
                    <XIcon className="size-3" aria-hidden />
                  </button>
                </span>
              ) : null
            }
            link={linkProgram}
            isolate={setIsolate}
            isolated={isolationKey}
            canIsolate={(tags) => tagsOf(tags).length > 0}
            recheck={
              <DfmStatus
                partId={part.id}
                dfm={payload.dfm}
                hasTimes={payload.baseline !== null}
                readOnly={readOnly}
                onChecked={(next) => {
                  setPayload(next)
                  onChanged()
                }}
              />
            }
            notMachined={notMachined}
          />
        </div>
      </div>
    </div>
  )
}

/** A row of the summary card; `sub` sets it under the row above, as that row's per-part figure. */
