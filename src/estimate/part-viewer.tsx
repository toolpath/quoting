import {
  Component,
  Suspense,
  lazy,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type FC,
  type ReactNode,
} from 'react'
import type {
  FeatureHighlight,
  MeasureGroup,
  PartPick,
  SectionOptions,
  SectionState,
  ViewerHandle,
} from '@toolpath/viewer'
import { ApiError, fetchPartMesh, fetchPartReport } from '../api'
import { useCountdown } from '../common/countdown'
import { Loading } from '../common/loading'
import { createPortal } from 'react-dom'
import type { FeatureSheets } from '@toolpath/dfm/model'
import { Alert, Button, type AlertVariant, type Loadable } from '@toolpath/ui'
import type { ModelReadiness } from '@toolpath/quoting'
import { useUnits } from '../common/units-context'
import { useViewerPrefs } from '../common/viewer-prefs-context'
import type { SyntheticTool } from './adapter'
import { engineRead, throttledFor, URGENT } from '../plan/read-queue'
import { landedPartReport, readPartReport } from './part-reports'
import { isRenderable } from './report-ready'
import type { Direction } from './setup-direction'
import {
  DEFAULT_VIEWER_TOOLS,
  heldWhileExploded,
  shownTools,
  takesOverExplode,
  toolsPutDown,
  viewerToolGates,
  type ViewerToolState,
} from './viewer-toolbar-controls'
import { useExplode } from './use-explode'
import { createHoverStore } from '../viewer/hover-store'
import type { HoverNote } from '../viewer/part-hover-card'
import { PlaybackBar } from '../viewer/playback-bar'
import {
  createRemovalBridge,
  type RemovalBridge,
  type RemovalStatus,
} from '../viewer/removal/types'
import type { CanvasPlayback, ViewerLook } from '../viewer/tool-playback'
import type { StockStatus } from '../viewer/use-stock-artifacts'
import type { Playback } from '../viewer/use-playback'
import type { PartSceneProps, ViewerCanvasProps } from '../viewer/viewer-canvas'
import { type StatedThreads, statesAThread } from '../viewer/thread-marks'
import { usePublishPart, useViewerSlot } from '../viewer/viewer-slot'
import { ALWAYS_SHOWN, useAssemblyShown } from '../viewer/assembly-shown'
import { NOTHING_DRAWN, useDrawnIds } from '../viewer/drawn-round'
import type { ExplodePlan } from '../viewer/explode/input'

export type { RegionFrameRequest } from '../viewer/viewer-canvas'

/** The Estimate page's model rail: the cube in the top right of the model, under the DFM chips. */
const THUMBNAIL_CUBE: PartSceneProps['cubeCorner'] = { alignment: 'top-right', margin: [40, 40] }

/** The chunks that failed to load, each made afresh by the next Retry (`retryChunks`). */
const failedChunks = new Set<() => void>()
const retryChunks = () => {
  for (const renew of failedChunks) {
    renew()
  }
  failedChunks.clear()
}

/**
 * A component fetched with its chunk, as `lazy` is, whose failed fetch is made again by the next
 * Retry of a `ViewerErrorBoundary`: `lazy` keeps its first answer, a failure too. Only Retry fetches
 * it again, never a render, so a chunk that keeps failing is not fetched over and over.
 */
export const retriedChunk = <P extends object>(load: () => Promise<ComponentType<P>>): FC<P> => {
  const make = () =>
    lazy(() =>
      load().then(
        (component) => ({ default: component }),
        (error: unknown) => {
          failedChunks.add(renew)
          throw error
        },
      ),
    )
  let Lazy = make()
  const renew = () => {
    Lazy = make()
  }
  const Chunk: FC<P> = (props) => <Lazy {...props} />
  return Chunk
}

/** Keep Three, R3F, stock rendering and the removal worker integration off the dashboard bundle. */
const ViewerCanvas = retriedChunk(
  async () => (await import('../viewer/viewer-canvas')).ViewerCanvas,
)
const ViewerTools = retriedChunk(async () => (await import('./viewer-tools')).ViewerTools)
const PartHoverCard = retriedChunk(
  async () => (await import('../viewer/part-hover-card')).PartHoverCard,
)

/** The report can settle a moment after analysis succeeds. */
const SETTLE_MS = [1500, 4000]

/**
 * The part's report: the shared read of its version (`reportKey`) where it has one, made first in
 * the app's queue of Engine-relayed reads, and let go of with `signal`; else afresh.
 */
const reportOf = (
  partId: string,
  version: string | undefined,
  signal: AbortSignal,
): Promise<unknown> =>
  version === undefined
    ? fetchPartReport(partId, signal)
    : readPartReport(partId, version, { urgent: URGENT, signal })

interface PartViewerProps extends Pick<
  ViewerCanvasProps,
  | 'selection'
  | 'viewDirection'
  | 'stock'
  | 'stockGlb'
  | 'stockMeshKey'
  | 'stockScope'
  | 'onStockError'
  | 'stockPreview'
  | 'fixtureGlb'
  | 'pinches'
  | 'toolpaths'
  | 'removalCheckpoints'
  | 'removalUpcoming'
  | 'highlights'
  | 'arrows'
  | 'arrowColors'
  | 'bouncingArrow'
  | 'ownArrows'
  | 'tiltReach'
  | 'onPickArrow'
  | 'onPickFeature'
  | 'onHoverFeature'
  | 'onFaceGraph'
  | 'activeDirection'
  | 'pickedRegions'
  | 'theme'
  | 'regionHighlights'
  | 'regionHatches'
  | 'hoveredFeatures'
  | 'frameRegions'
  | 'isolate'
  | 'isolateRegions'
  | 'onMiss'
  | 'withoutFeatures'
> {
  partId: string
  /** Supplied only by Review Plan, once calculated assignments and evaluated rules are ready. */
  explodePlan?: ExplodePlan | null | undefined
  /** Explicit evaluated violations; feature selection/highlighting never determines membership. */
  explodeRuleTags?: ReadonlyArray<string> | undefined
  explodeRuleHighlights?: ReadonlyArray<FeatureHighlight> | undefined
  /** Inspect a feature without running the page's editing pick handler. */
  onInspectFeature?: ((pick: PartPick) => void) | undefined
  /** Where the stock's model stands (`useStockArtifacts`): marked on the Stock button. */
  stockStatus?: StockStatus | undefined
  /** Why the toolbar's Arrows has nothing to draw now, greyed and said on its tip; null where it has. */
  arrowsOff?: string | null | undefined
  playback?: Playback | undefined
  externalTransport?: boolean | undefined
  thumbnail?: boolean | undefined
  partLook?: ViewerLook | undefined
  toolLook?: ViewerLook | undefined
  standingTool?: Omit<CanvasPlayback, 'standing' | 'look' | 'onEnded' | 'clock'> | undefined
  removalBridge?: RemovalBridge | undefined
  onRemovalStatus?: ((actionId: string, status: RemovalStatus | null) => void) | undefined
  playbackTool?: SyntheticTool | null | undefined
  /** Calculated tool axis, independent of the table's pricing groups/view direction. */
  playbackDirection?: Direction | null | undefined
  removalPreview?: boolean | undefined
  onRemovalPreview?: ((enabled: boolean) => void) | undefined
  /** A report read, with the version (`reportKey`) it was read at. */
  onReport?: ((report: unknown, key: string | undefined) => void) | undefined
  /**
   * The report's version (`reportKeyOf`): moved on to read it again — directions added to it, or
   * the part analyzed again. Given, the report is read through the reads the page shares (`readPartReport`), so a part
   * already read as an assembly's ghost is not read again; omitted, it is read afresh.
   */
  reportKey?: string | undefined
  analysis: ModelReadiness
  /** Bumped to reset the camera after a list selection, never on first render. */
  refocus?: number | undefined
  /**
   * The features whose sharp corners the DFM rules flag (`sharpCornerFeatures`), for the toolbar's
   * Sharp corners; null while the part has no DFM check of its datasheets. Omitted, the page offers
   * no Sharp corners button.
   */
  sharpCorners?: ReadonlyArray<string> | null | undefined
  /**
   * The part's feature sheets as the page reads them (`useFeatureSheets`), for the toolbar's
   * Threads: the threads Toolpath cut out of its holes and studs, drawn back on. Omitted, the page
   * offers no Threads button.
   */
  sheets?: Loadable<FeatureSheets> | undefined
  /**
   * The threads stated in Plan Part, for the toolbar's Threads: drawn on their holes in place of the
   * modelled ones, and enough to offer Threads on a part that models none.
   */
  statedThreads?: StatedThreads | undefined
  /**
   * Whether the toolbar offers Directions, the wash of faces by machining direction. Off on the
   * plan page, which colours its folders and draws its own arrows.
   */
  directions?: boolean | undefined
  /**
   * Whether the toolbar's Feature hover can be turned on: its card says the way the feature under
   * the pointer is cut. Off on the plan page until Toolpath's plan is read, where it could only
   * say each direction's reading; the face under the pointer is still lit and reported to the page.
   */
  featureHover?: boolean | undefined
  /** What the hover card adds about a feature on this page: the operations that cut it, say. */
  hoverNote?: ((tag: string) => HoverNote | null) | undefined
  /** Which of the features under the pointer the hover card names: the one a click would show. */
  hoverFeature?: ((ranked: ReadonlyArray<string>) => string | null) | undefined
  hoverReadings?: ((pick: PartPick) => ReadonlyArray<{ tag: string; name: string }>) | undefined
  /**
   * Whether the exploded part shows the DFM rules' view, and the switch between it and the plan's,
   * where the page has a DFM view to show (its view toggle's DFM).
   */
  explodeByRules?: { on: boolean; onToggle: () => void } | undefined
  /**
   * In the Plan page's viewer (`PlanShell`), the assembly's other part whose shape this one is cut
   * from: drawn as the stock among the ghosts.
   */
  stockPartId?: string | null | undefined
  /**
   * The page says itself why the part has no model (the Plan page's messages): the viewer then
   * shows nothing in its place rather than saying it twice. Off, as on the Estimate page.
   */
  quietFailures?: boolean | undefined
  /**
   * Bumped as the page retries its own read of the part's model (its message's Retry, where
   * `quietFailures` hides the viewer's): the viewer reads it again too. Never on first render.
   */
  retryKey?: number | undefined
}

/**
 * Whether Threads has anything to draw: true where Plan Part states a thread or a sheet carries
 * one; undefined while there are no sheets to read, null while they load, 'failed' where they could
 * not be read.
 */
const threadedOf = (
  sheets: Loadable<FeatureSheets> | undefined,
  statedThreads: StatedThreads | undefined,
): boolean | null | 'failed' | undefined => {
  if (statedThreads && statesAThread(statedThreads)) {
    return true
  }
  if (sheets === undefined) {
    return undefined
  }
  if (sheets.status === 'error') {
    return 'failed'
  }
  if (sheets.status !== 'ready') {
    return null
  }
  return Object.values(sheets.value).some((sheet) => sheet.threading !== undefined)
}

/** Why the part has no model to draw, and whether reading it again could help. */
interface Unavailable {
  variant: AlertVariant
  text: string
  retry: boolean
}

/** What stands in for a part Toolpath could not analyze, or no longer has: nothing to retry. */
const ANALYSIS_FAILED: Unavailable = {
  variant: 'danger',
  text: 'Model unavailable: Toolpath could not analyze this part.',
  retry: false,
}
const ANALYSIS_GONE: Unavailable = {
  variant: 'danger',
  text: 'Model unavailable: Toolpath no longer has this part.',
  retry: false,
}

/** DOM controls and model loading; all canvas-specific rendering lives behind the lazy boundary. */
const PartViewerBase: FC<PartViewerProps> = ({
  partId,
  explodePlan,
  explodeRuleTags,
  explodeRuleHighlights,
  onInspectFeature,
  selection,
  viewDirection,
  stock,
  stockGlb,
  stockMeshKey,
  stockScope,
  onStockError,
  stockStatus,
  stockPreview,
  fixtureGlb,
  pinches,
  toolpaths,
  playback,
  externalTransport = false,
  thumbnail = false,
  partLook,
  toolLook,
  standingTool,
  removalBridge: externalBridge,
  onRemovalStatus,
  playbackTool = null,
  playbackDirection,
  removalPreview = false,
  onRemovalPreview,
  removalCheckpoints,
  removalUpcoming,
  highlights,
  arrows,
  arrowsOff,
  arrowColors,
  bouncingArrow,
  ownArrows,
  tiltReach,
  onPickArrow,
  onPickFeature,
  onHoverFeature,
  onFaceGraph,
  activeDirection,
  pickedRegions,
  theme,
  regionHighlights,
  regionHatches,
  hoveredFeatures,
  onReport,
  reportKey,
  analysis,
  refocus = 0,
  frameRegions,
  isolate,
  isolateRegions,
  explodeByRules,
  onMiss,
  withoutFeatures,
  sharpCorners,
  sheets,
  statedThreads,
  directions = true,
  featureHover = true,
  hoverNote,
  hoverFeature,
  hoverReadings,
  stockPartId = null,
  quietFailures = false,
  retryKey = 0,
}) => {
  const { units } = useUnits()
  const { prefs: viewerPrefs, update: changeViewerPrefs } = useViewerPrefs()
  /** The Plan page's one viewer, where this part is drawn; none, a viewer of its own. */
  const slot = useViewerSlot()
  // The shell's Assembly toggle, not the part's own: offered where the viewer draws
  // other pieces round it.
  const assemblyShown = useAssemblyShown(slot?.assemblyShown ?? ALWAYS_SHOWN)
  const drawnRound = useDrawnIds(slot?.drawnRound ?? NOTHING_DRAWN)
  // A report the page has read already is drawn at once: a part switched to shows no wait.
  const [report, setReport] = useState<unknown>(() =>
    reportKey === undefined ? null : (landedPartReport(partId, reportKey) ?? null),
  )
  const [removalStatus, setRemovalStatus] = useState<RemovalStatus | null>(null)
  const [localBridge] = useState(createRemovalBridge)
  const removalBridge = externalBridge ?? localBridge
  const removalActive = Boolean(removalPreview && playback?.open && removalCheckpoints?.actionId)
  useLayoutEffect(() => {
    removalBridge.enabled = removalActive
    if (!removalActive) {
      removalBridge.phase = 'fallback'
    }
  }, [removalActive, removalBridge])
  // A caller passing a fresh function each render must not refetch the report.
  const onReportRef = useRef(onReport)
  useLayoutEffect(() => {
    onReportRef.current = onReport
  })
  // The report it opened with is told as one read here is.
  const openedWith = useRef(report)
  useEffect(() => {
    if (openedWith.current !== null) {
      onReportRef.current?.(openedWith.current, readKey.current)
    }
  }, [])
  const [tools, setTools] = useState<ViewerToolState>(DEFAULT_VIEWER_TOOLS)
  const explodeAvailable = Boolean(
    report !== null &&
    report !== undefined &&
    explodePlan?.orientations.some((orientation) => orientation.featureTags.length > 0) &&
    explodeRuleTags !== undefined &&
    explodeRuleHighlights !== undefined,
  )
  const explodeRules = Boolean(explodeByRules?.on)
  const explode = useExplode({
    available: explodeAvailable,
    partId,
    report,
    plan: explodePlan,
    rules: explodeRules,
    ruleTags: explodeRuleTags,
  })
  const closeExplode = explode.close
  // Playback, a list selection and a feature zoomed to each take the assembled part back.
  useEffect(() => {
    if (playback?.open) {
      closeExplode()
    }
  }, [playback?.open, closeExplode])
  useEffect(() => {
    if (frameRegions) {
      closeExplode()
    }
  }, [frameRegions, closeExplode])
  const ownViewer = useRef<ViewerHandle | null>(null)
  const viewerRef = slot?.viewerRef ?? ownViewer
  const toolbarPlayRef = useRef<HTMLButtonElement>(null)
  const barPlayRef = useRef<HTMLButtonElement>(null)
  const handFocusTo = useRef<'bar' | 'toolbar' | null>(null)
  const refocused = useRef(refocus)
  useEffect(() => {
    if (refocus !== refocused.current) {
      refocused.current = refocus
      closeExplode()
      viewerRef.current?.reset()
    }
  }, [refocus, closeExplode, viewerRef])
  // Holding measurements here lets a single toolbar press clear the viewer's whole list.
  const [measurements, setMeasurements] = useState<ReadonlyArray<MeasureGroup>>([])
  const [cut, setCut] = useState<SectionState | null>(null)
  const changeTools = (next: ViewerToolState) => {
    if (takesOverExplode(tools, next)) {
      closeExplode()
    }
    const { clearCut, clearMeasurements } = toolsPutDown(tools, next)
    if (clearCut) {
      viewerRef.current?.setSection(null)
    }
    if (clearMeasurements) {
      setMeasurements([])
    }
    setTools(next)
  }
  // In a viewer kept for the next part, a cut left on as this part goes goes with it.
  const sectioning = useRef(tools.sectioning)
  useLayoutEffect(() => {
    sectioning.current = tools.sectioning
  })
  useEffect(
    () => () => {
      if (slot && sectioning.current) {
        slot.viewerRef.current?.setSection(null)
      }
    },
    [slot],
  )
  // What the controls past the display mesh wait for. Keyed on values rather than the lists the
  // page hands down, which a quote re-read makes afresh with the same contents.
  const cornerKey =
    sharpCorners === undefined ? undefined : sharpCorners === null ? null : sharpCorners.join('\n')
  const selected = (selection?.length ?? 0) > 0
  const analyzed = report !== null
  // What Threads draws from, once read; and whether there is anything for it to draw.
  const readSheets = sheets?.status === 'ready' ? sheets.value : null
  const threaded = threadedOf(sheets, statedThreads)
  const gates = useMemo(
    () =>
      viewerToolGates({
        analyzed,
        selected,
        directions,
        featureHover,
        sharpCorners:
          cornerKey === undefined || cornerKey === null ? cornerKey : cornerFeatures(cornerKey),
        threaded,
      }),
    [analyzed, selected, directions, featureHover, cornerKey, threaded],
  )
  const shown = useMemo(() => shownTools(tools, gates), [tools, gates])
  // Exploded, the canvas holds back what draws on the assembled part; the bar keeps them pressed,
  // and they come back as they were once it is back together.
  const drawn = useMemo(
    () => (explode.active ? heldWhileExploded(shown) : shown),
    [explode.active, shown],
  )
  const explodePreview = useMemo(
    () =>
      explode.shown && explode.motion && explodePlan
        ? {
            motion: explode.motion,
            active: explode.active,
            plan: explodePlan,
            ...(explodeRules ? { ruleFeatureTags: explodeRuleTags ?? [] } : {}),
            ...(explodeRuleHighlights === undefined
              ? {}
              : { ruleHighlights: explodeRuleHighlights }),
            ...(onInspectFeature === undefined ? {} : { onInspect: onInspectFeature }),
            onProblem: explode.onProblem,
          }
        : undefined,
    [
      explode.shown,
      explode.motion,
      explode.active,
      explodePlan,
      explodeRuleTags,
      explodeRuleHighlights,
      explodeRules,
      onInspectFeature,
      explode.onProblem,
    ],
  )
  const canvasCorners = useMemo(
    () => (shown.sharpCorners && cornerKey ? { features: cornerFeatures(cornerKey) } : null),
    [shown.sharpCorners, cornerKey],
  )
  const threadSheets = shown.threads ? readSheets : null
  const shownStatedThreads = shown.threads ? (statedThreads ?? null) : null
  /*
    The face under the pointer, for the hover card, and then for the page. Held in a store, so only
    the card draws again as the pointer crosses the part. One forwarder to the page's latest
    callback, so the canvas is handed the same function every render. A face the page isolates
    away (`isolateRegions`) is not drawn, so it is no face under the pointer; exploded, the pieces
    stand in for the part, and are all drawn.
  */
  const [hoverStore] = useState(createHoverStore)
  const onHoverRef = useRef(onHoverFeature)
  const isolatedRef = useRef(isolateRegions)
  useLayoutEffect(() => {
    onHoverRef.current = onHoverFeature
    isolatedRef.current = explode.active ? undefined : isolateRegions
  })
  const handleHover = useCallback(
    (pick: PartPick | null) => {
      const drawn = isolatedRef.current
      const shown =
        pick && drawn !== undefined && drawn.length > 0 && !drawn.includes(pick.region)
          ? null
          : pick
      hoverStore.set(shown)
      onHoverRef.current?.(shown)
    },
    [hoverStore],
  )
  // A tool taking the pointer, or hover going off, puts the card down: the viewer stops reporting.
  const hoverLive =
    partLook !== 'hidden' && !thumbnail && drawn.hover && !drawn.measuring && !drawn.sectioning
  // Feature hover waiting (the plan page before Toolpath's plan) takes only its card: the canvas
  // still lights and reports the face under the pointer, which the page's hover and clicks read.
  const canvasTools = useMemo(
    () =>
      thumbnail
        ? { ...drawn, stock: false, hover: false }
        : partLook === 'hidden'
          ? { ...drawn, hover: false }
          : featureHover
            ? drawn
            : { ...drawn, hover: true },
    [featureHover, drawn, partLook, thumbnail],
  )
  useEffect(() => {
    if (!hoverLive) {
      hoverStore.set(null)
    }
  }, [hoverLive, hoverStore])
  const [meshUrl, setMeshUrl] = useState<string | null>(null)
  const [unavailable, setUnavailable] = useState<Unavailable | null>(null)
  const [throttledUntil, setThrottledUntil] = useState<number | null>(null)
  const retryIn = useCountdown(throttledUntil)
  /** Each Retry of the model's reads, counted: they are made again for each. */
  const [readTry, setReadTry] = useState(0)
  const retryRead = useCallback(() => {
    setUnavailable(null)
    setReadTry((count) => count + 1)
  }, [])
  const retried = useRef(retryKey)
  useEffect(() => {
    if (retryKey !== retried.current) {
      retried.current = retryKey
      retryRead()
    }
  }, [retryKey, retryRead])

  // Tessellation finishes before planning: the display mesh fills the wait for EnginePart's report.
  const hasMesh = meshUrl !== null
  useEffect(() => {
    if (hasMesh) {
      return
    }
    const controller = new AbortController()
    engineRead((signal) => fetchPartMesh(partId, signal), {
      urgent: URGENT,
      signal: controller.signal,
    })
      .then(({ meshGlbUrl }) => !controller.signal.aborted && setMeshUrl(meshGlbUrl))
      .catch(() => undefined)
    return () => controller.abort()
  }, [partId, analysis, hasMesh, readTry])

  // A newer report — directions added to the part — replaces the one shown once it is read; until
  // then, and if it cannot be, the part stays as it was.
  const readKey = useRef(reportKey)
  useEffect(() => {
    if (reportKey === readKey.current) {
      return
    }
    readKey.current = reportKey
    const controller = new AbortController()
    reportOf(partId, reportKey, controller.signal)
      .then((next) => {
        if (!controller.signal.aborted && isRenderable(next)) {
          setReport(next)
          onReportRef.current?.(next, reportKey)
        }
      })
      .catch(() => undefined)
    return () => controller.abort()
  }, [partId, reportKey])

  const hasReport = report !== null
  /*
    What the analysis alone says, set as the render sees it rather than in an effect after: a
    report, or an analysis still running, is nothing unavailable; one failed or gone has nothing to
    read. Undefined leaves it to the read below.
  */
  const settled: Unavailable | null | undefined =
    hasReport || analysis === 'waiting'
      ? null
      : analysis === 'failed'
        ? ANALYSIS_FAILED
        : analysis === 'gone'
          ? ANALYSIS_GONE
          : undefined
  if (settled !== undefined && unavailable !== settled) {
    setUnavailable(settled)
  }
  const readsReport = settled === undefined
  useEffect(() => {
    if (!readsReport) {
      return
    }
    const controller = new AbortController()
    let timeout: ReturnType<typeof setTimeout> | undefined
    let settling = 0
    const notReady = () => {
      const delay = SETTLE_MS[settling]
      settling += 1
      if (delay === undefined) {
        setUnavailable({ variant: 'warning', text: 'Model not ready yet.', retry: true })
        return
      }
      timeout = setTimeout(() => void load(), delay)
    }
    const load = async (): Promise<void> => {
      try {
        // The version last asked for, through the ref: a newer one is read by the effect above,
        // and this wait for the first report goes on rather than starting again.
        const next = await reportOf(partId, readKey.current, controller.signal)
        if (controller.signal.aborted) {
          return
        }
        if (isRenderable(next)) {
          setThrottledUntil(null)
          setReport(next)
          onReportRef.current?.(next, readKey.current)
          return
        }
        notReady()
      } catch (error) {
        if (controller.signal.aborted) {
          return
        }
        if (error instanceof ApiError && error.body?.error === 'not_analyzed') {
          notReady()
          return
        }
        // Refused as too many still, once any queue has asked again: the wait shown, then again.
        const wait = throttledFor(error)
        if (wait !== null) {
          setThrottledUntil(Date.now() + wait)
          timeout = setTimeout(() => void load(), wait)
          return
        }
        setThrottledUntil(null)
        setUnavailable({
          variant: 'danger',
          text: error instanceof ApiError ? error.message : 'Model did not load.',
          retry: true,
        })
      }
    }
    void load()
    return () => {
      controller.abort()
      clearTimeout(timeout)
    }
  }, [partId, analysis, hasReport, readsReport, readTry])

  // Only a button that removed itself hands focus to its replacement. Selection changes leave
  // focus where the person moved it; browsers that do not focus clicked buttons do too.
  const barOpen = playback?.open ?? false
  useLayoutEffect(() => {
    const to = handFocusTo.current
    handFocusTo.current = null
    const lost = document.activeElement === null || document.activeElement === document.body
    if (to === null || !lost) {
      return
    }
    const target = to === 'bar' ? barPlayRef.current : toolbarPlayRef.current
    target?.focus()
  }, [barOpen])

  // What the canvas is handed, built once per change to it rather than once per render: a press on
  // the bar that only starts the clock, or a render of the page around the viewer, is not a change.
  const actionId = playback?.actionId ?? null
  const toolpath = playback?.toolpath
  const total = playback?.total ?? 0
  const clock = playback?.clock
  const onEnded = playback?.onEnded
  const removalInput = useMemo(
    () =>
      removalActive && clock
        ? { toolpath, tool: playbackTool, direction: playbackDirection ?? null, total, clock }
        : undefined,
    [removalActive, clock, toolpath, playbackTool, playbackDirection, total],
  )
  const canvasPlayback = useMemo(
    (): CanvasPlayback | null =>
      barOpen && actionId !== null && toolpath && clock && onEnded
        ? {
            actionId,
            toolpath,
            total,
            tool: playbackTool,
            direction: playbackDirection ?? viewDirection ?? null,
            clock,
            onEnded,
            ...(removalActive ? { removal: removalBridge } : {}),
            look: toolLook,
          }
        : standingTool && clock
          ? { ...standingTool, standing: true, look: toolLook, onEnded: () => {}, clock }
          : null,
    [
      standingTool,
      toolLook,
      barOpen,
      actionId,
      toolpath,
      clock,
      onEnded,
      total,
      playbackTool,
      playbackDirection,
      viewDirection,
      removalActive,
      removalBridge,
    ],
  )
  const onSectionChange = useCallback(
    (next: SectionState) => setCut(next.enabled ? next : null),
    [],
  )
  // The bar's presses go through the bridge first, so a seek or a start is a new epoch to removal.
  const barPlayback = useMemo(
    () =>
      playback
        ? {
            ...playback,
            onPlayPause: () => {
              if (!playback.clock.playing) {
                removalBridge.seekEpoch++
              }
              playback.onPlayPause()
            },
            onSeek: (seconds: number) => {
              removalBridge.seekEpoch++
              playback.onSeek(seconds)
            },
          }
        : null,
    [playback, removalBridge],
  )

  // What the canvas draws of the part, the same whether it is this part's own viewer or the Plan
  // page's: the canvas, memoized, compares it prop by prop, as the shell's store does.
  const publishRemovalStatus = useCallback(
    (status: RemovalStatus | null) => {
      if (externalTransport && actionId) {
        onRemovalStatus?.(actionId, status)
      } else {
        setRemovalStatus(status)
      }
    },
    [externalTransport, actionId, onRemovalStatus],
  )
  const scene: PartSceneProps = {
    partLook,
    cubeCorner: thumbnail ? THUMBNAIL_CUBE : undefined,
    refitOnResize: thumbnail,
    ...(explodePreview === undefined ? {} : { explodePreview }),
    report,
    meshUrl,
    selection,
    highlights,
    arrows,
    arrowColors,
    bouncingArrow,
    ownArrows,
    tiltReach,
    onPickArrow,
    onPickFeature,
    onHoverFeature: handleHover,
    onFaceGraph,
    activeDirection,
    pickedRegions,
    theme,
    regionHighlights,
    regionHatches,
    hoveredFeatures,
    viewDirection,
    frameRegions,
    isolate,
    isolateRegions,
    onMiss,
    withoutFeatures,
    stock,
    stockGlb,
    stockMeshKey,
    stockScope,
    onStockError,
    removalCheckpoints: removalActive ? removalCheckpoints : undefined,
    removalUpcoming: removalActive ? removalUpcoming : undefined,
    removalBridge: removalActive ? removalBridge : undefined,
    onRemovalStatus: publishRemovalStatus,
    removalInput,
    stockPreview,
    fixtureGlb,
    pinches,
    toolpaths,
    tools: canvasTools,
    sharpCorners: canvasCorners,
    threadSheets,
    statedThreads: shownStatedThreads,
    units,
    measurements,
    onMeasurements: setMeasurements,
    onSectionChange,
    playback: canvasPlayback,
  }
  /** Nothing to draw yet: what stands in the part's place, if anything (`waiting`). */
  const held = (unavailable !== null || !hasReport) && !meshUrl
  const waiting =
    unavailable && !meshUrl ? (
      quietFailures ? null : (
        <Frame>
          <Alert
            variant={unavailable.variant}
            className="max-w-sm text-left"
            action={
              unavailable.retry ? (
                <Button variant="secondary" size="sm" onClick={retryRead}>
                  Retry
                </Button>
              ) : undefined
            }
          >
            {unavailable.text}
          </Alert>
        </Frame>
      )
    ) : throttledUntil !== null && !hasReport && !meshUrl ? (
      <Loading extent="panel" label={retryIn > 0 ? `Retrying in ${retryIn}s…` : 'Retrying…'} />
    ) : !hasReport && !meshUrl ? (
      <ViewerLoader />
    ) : null
  usePublishPart(slot, { partId, stockPartId, scene: held ? null : scene })

  const overlays = thumbnail ? null : (
    <>
      <Suspense fallback={null}>
        {hasReport && hoverLive ? (
          <PartHoverCard
            store={hoverStore}
            report={report}
            {...(withoutFeatures === undefined ? {} : { withoutFeatures })}
            units={units}
            {...(hoverNote === undefined ? {} : { noteOf: hoverNote })}
            {...(hoverFeature === undefined ? {} : { chooseFeature: hoverFeature })}
            {...(hoverReadings === undefined ? {} : { readings: hoverReadings })}
          />
        ) : null}
      </Suspense>
      <Suspense fallback={null}>
        {!externalTransport && playback?.open && barPlayback ? (
          <PlaybackBar
            playback={barPlayback}
            removalPreview={removalPreview}
            {...(onRemovalPreview === undefined ? {} : { onRemovalPreview })}
            removalStatus={removalActive ? removalStatus : null}
            stockMissing={tools.stock && !removalActive && stockStatus === 'unavailable'}
            playRef={barPlayRef}
            onClose={() => {
              handFocusTo.current = 'toolbar'
              onRemovalPreview?.(false)
              playback.onClose()
            }}
          />
        ) : (
          <ViewerTools
            explode={
              explodeAvailable && explode.motion
                ? {
                    motion: explode.motion,
                    enabled: explode.enabled,
                    active: explode.active,
                    preparing: explode.preparing,
                    problem: explode.problem,
                    rules: explodeRules,
                    onToggle: explode.toggle,
                    onModeToggle: explodeByRules?.onToggle,
                  }
                : undefined
            }
            state={tools}
            gates={gates}
            stockStatus={stockStatus}
            // Offered only where the page hands a vise, or none yet (null): greyed then.
            vise={fixtureGlb === undefined ? undefined : fixtureGlb !== null}
            arrows={arrows !== undefined || Boolean(tiltReach)}
            arrowsOff={arrowsOff}
            onChange={changeTools}
            viewerRef={viewerRef}
            measurements={measurements.length}
            onClearMeasurements={() => setMeasurements([])}
            cutDepth={cutDepthOf(cut)}
            onCutDepth={(depth) => cut && viewerRef.current?.setSection(sweptTo(cut, depth))}
            onClearCut={() => viewerRef.current?.setSection(null)}
            playable={!externalTransport && (playback?.playable ?? false)}
            playRef={toolbarPlayRef}
            viewerPrefs={viewerPrefs}
            onViewerPrefs={changeViewerPrefs}
            {...(slot
              ? {
                  assembly: {
                    round: drawnRound,
                    subject: partId,
                    shown: assemblyShown,
                    onToggle: slot.assemblyShown.toggle,
                  },
                }
              : {})}
            onPlay={
              playback && !externalTransport
                ? () => {
                    changeTools({ ...tools, measuring: false, sectioning: false })
                    handFocusTo.current = 'bar'
                    playback.onOpen()
                  }
                : undefined
            }
          />
        )}
      </Suspense>
    </>
  )

  // In the Plan page's viewer, the canvas is the shell's: this part's waits and controls go over it.
  if (slot) {
    return slot.overlay
      ? createPortal(
          held ? (
            <div className="pointer-events-none absolute inset-0">{waiting}</div>
          ) : (
            <ViewerErrorBoundary>{overlays}</ViewerErrorBoundary>
          ),
          slot.overlay,
        )
      : null
  }
  if (held) {
    return waiting
  }
  return (
    <div className="relative h-full">
      <ViewerErrorBoundary>
        <Suspense fallback={<ViewerLoader />}>
          <ViewerCanvas viewerRef={viewerRef} {...scene} />
        </Suspense>
        {overlays}
      </ViewerErrorBoundary>
    </div>
  )
}

/**
 * Rendered again only when a prop changes. The pages memoize what they pass, so a quote re-read
 * that changes nothing the viewer shows stops here rather than at the canvas.
 */
export const PartViewer = memo(PartViewerBase)
PartViewer.displayName = 'PartViewer'

const cornerFeatures = (key: string): Array<string> => (key === '' ? [] : key.split('\n'))

/** Normalize the viewer's depth/offset to the toolbar slider's 0–1 range. */
const cutDepthOf = (cut: SectionState | null): number | null => {
  if (!cut) {
    return null
  }
  if (cut.depthRange && cut.depth !== null) {
    const { min, max } = cut.depthRange
    return max === min ? 0 : (cut.depth - min) / (max - min)
  }
  return cut.offset
}
const sweptTo = (cut: SectionState, t: number): SectionOptions => {
  if (cut.plane && cut.depthRange) {
    const { min, max } = cut.depthRange
    return { enabled: true, plane: cut.plane, depth: min + t * (max - min) }
  }
  return { enabled: true, normal: cut.normal, offset: t }
}
const Frame: FC<{ children: ReactNode }> = ({ children }) => (
  <div className="grid h-full place-items-center px-6 text-center text-sm text-gray-300 dark:text-zinc-400">
    {children}
  </div>
)
const Bare: FC<{ children: ReactNode }> = ({ children }) => (
  <div className="grid h-full place-items-center text-sm text-gray-300 dark:text-zinc-400">
    {children}
  </div>
)
const ViewerLoader: FC = () => <Loading extent="panel" />

/**
 * Report, mesh and lazy-chunk failures must not take down the estimate beside the canvas. A
 * failure stays until Retry, or until `resetKey` changes: the Plan page's viewer drawing another
 * part tries again. `quiet` shows nothing in its place, for what lies over a canvas rather than
 * filling it. What failed inside stays out of the page: the words are the viewer's, not the error's.
 */
export class ViewerErrorBoundary extends Component<
  { children: ReactNode; resetKey?: string | null | undefined; quiet?: boolean },
  { failed: boolean; resetKey?: string | null | undefined }
> {
  override state = { failed: false, resetKey: this.props.resetKey }
  static getDerivedStateFromProps(
    props: { resetKey?: string | null },
    state: { resetKey?: string | null },
  ) {
    return props.resetKey !== state.resetKey ? { failed: false, resetKey: props.resetKey } : null
  }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  override render() {
    if (!this.state.failed) {
      return this.props.children
    }
    return this.props.quiet ? null : (
      <Bare>
        <Alert
          variant="danger"
          className="max-w-sm text-left"
          action={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                retryChunks()
                this.setState({ failed: false })
              }}
            >
              Retry
            </Button>
          }
        >
          Model could not be displayed.
        </Alert>
      </Bare>
    )
  }
}
