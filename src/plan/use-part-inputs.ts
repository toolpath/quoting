import {
  featureProfile,
  invalidFeatureTags,
  unplannableFeatureTags,
  type FeatureSheets,
} from '@toolpath/dfm/model'
import {
  type DirectionsKnown,
  featureRow,
  type PlanDetailsPart,
  type PlanDirection,
  type PlanPart,
  type PlanRules,
  type ProcessesOf,
  tagKey,
  trimmedByTag,
  trimmedOrigin,
  statedThreadLookup,
  type HoleThread,
} from '@toolpath/plan'
import { isWaiting, modelOf, type PartStage } from '@toolpath/quoting'
import { type MachineTiltFields, tiltByProfile } from '@toolpath/quoting/inputs'
import { formatLength, type Units } from '@toolpath/quoting/units'
import type { Loadable } from '@toolpath/ui'
import { directionIndexOf, type PartModel, type PartModelFeature } from '@toolpath/viewer'
import { normalizePartReport } from '@toolpath/viewer/engine'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useSameJson } from '../common/use-same-list'
import {
  ApiError,
  fetchPartEstimate,
  type EstimateStatePayload,
  type MachineProfileSummary,
  type PartDfmView,
  type PartSummary,
} from '../api'
import { discoveredDirectionsIn, plannableDirections } from '../common/part-directions'
import { useUnits } from '../common/units-context'
import { holeName, holeShapeOf } from '../common/hole-names'
import type { HoleSplit } from '../common/hole-splits'
import { splitOf } from './hole-groups'
import { featureName } from '../estimate/dfm/not-machined'
import {
  forgetPartReport,
  landedPartReport,
  readPartReport,
  reportKeyOf,
} from '../estimate/part-reports'
import { isRenderable } from '../estimate/report-ready'
import type { FaceGraph } from './face-path'
import { candidateDirectionOf, draftDefaultsOf, isTiltDirection, partRulesOf } from './part-rules'
import type { ProfilesState } from '../profiles/use-profiles'
import { reportBehindOf } from './region-session'
import { CUSTOM_TYPE, customNames, namedApart } from './region-view'
import { materialFreeOf, preparationOf, type PartSummaryState } from './part-summary'
import { engineRead, throttledFor, type Queued } from './read-queue'
import { useEnginePlan } from './use-engine-plan'
import type { EnginePlanWithLibraries } from './plan-tool-library'
import { useFeatureSheets } from './use-feature-data'

/*
  What a part's Plan page reads of it, besides its draft: its report and the model read from it,
  its feature sheets, Toolpath's plan and its estimate, and what is worked out from them — the
  rules its edits go by, its features' names and the directions its folders can face. Read for
  every part of an assembly by its draft's host (`PartDraftHost`), the Engine-relayed reads in turn
  (`read-queue.ts`), and read by the part's page from the assembly's store.
*/

/** Whether the part has been read enough to be edited: its model, which its rules come from. */
export type InputsLoad =
  | { state: 'loading' }
  | { state: 'ready' }
  | { state: 'error'; message: string }

const NO_TAGS: ReadonlyArray<string> = []

/** The report can settle a moment after analysis succeeds: read again after each of these. */
const SETTLE_MS = [1500, 4000]
/** The longest wait before a report refused as too many is asked for again (`throttledFor`). */
const THROTTLED_MAX_MS = 120_000

/**
 * The part's features by tag, as its analysis read them: their type, label and surface. A hole is
 * named as the Kennametal Tool Finder names it once its sheet is in (`holeName`), on every list.
 */
const featuresOf = (
  model: PartModel | null,
  sheets: FeatureSheets | null,
  units: Units,
  // The folders' own features too, where the draft has any (`customView`).
  shown: ReadonlyArray<PartModelFeature> = model?.features ?? [],
  // The types of those picked from tilt directions (`tiltTypesOf`).
  tiltTypes?: ReadonlyMap<string, string>,
) => {
  const custom = customNames(
    shown.filter((feature) => feature.featureType === CUSTOM_TYPE),
    model?.features ?? [],
    tiltTypes,
  )
  return new Map(
    shown.map((feature) => {
      const sheet = sheets?.[feature.tag.toLowerCase()]
      const profile = featureProfile(sheet, feature.featureType)
      const direction = candidateDirectionOf(model, feature.machiningDirection)
      const hole = holeShapeOf(feature.featureType, sheet, direction)
      const label =
        feature.featureType === CUSTOM_TYPE
          ? (custom.get(feature.tag.toLowerCase()) ??
            featureName(feature.featureType, sheet, units))
          : featureName(feature.featureType, sheet, units)
      // A hole's bore and shape, which the tree groups identical holes of a type by.
      const bore = hole
        ? { diameter: hole.diameter, label, hole }
        : profile.across?.kind === 'diameter'
          ? {
              diameter: profile.across.width,
              label: `⌀${formatLength(profile.across.width, units)}`,
            }
          : undefined
      return [
        feature.tag.toLowerCase(),
        {
          tag: feature.tag,
          type: feature.featureType,
          label,
          ...(bore === undefined ? {} : { bore }),
          profile,
          regions: feature.regionIdxs,
          direction,
        },
      ] as const
    }),
  )
}

export type PartFeatures = ReturnType<typeof featuresOf>
export type PartFeature = PartFeatures extends Map<string, infer F> ? F : never

/** Projection shared by the plan and program using each page's existing reads. */
export const usePlanFeatures = (
  model: PartModel | null,
  sheetValues: FeatureSheets | null,
  units: Units,
  plan: Parameters<typeof trimmedByTag>[0],
) => {
  const features = useMemo(() => featuresOf(model, sheetValues, units), [model, sheetValues, units])
  /** The part as the plan's rows read a tag: each direction's colour, and each tag's label and type. */
  const rowPart = useMemo(
    (): PlanPart => ({
      directionIndex: (direction) => (model ? directionIndexOf(model, direction) : -1),
      featureLabel: (tag) => features.get(tagKey(tag))?.label ?? 'Feature',
      featureType: (tag) => features.get(tagKey(tag))?.type,
      featureBore: (tag) => features.get(tagKey(tag))?.bore,
    }),
    [model, features],
  )
  /**
   * The plan's trimmed features by tag (`trimmedByTag`), as the page finds and names them — named
   * as the tree's rows name them (`featureRow`), on their own faces — beside the report's: a trimmed
   * tag is selected, zoomed to and assigned as one.
   */
  const trimmedFeatures = useMemo(() => {
    const trimmed = trimmedByTag(plan, rowPart)
    // Two read from one direction that would read the same add their regions (D-83).
    const labels = namedApart(
      [...trimmed].map(([key, feature]) => {
        const { x, y, z } = feature.machiningDirection
        return {
          key,
          group: `${x},${y},${z}`,
          name: featureRow(rowPart, trimmed, feature.featureTag).label,
          regions: feature.regionIdxs,
        }
      }),
    )
    return new Map(
      [...trimmed].map(([key, feature]) => {
        const row = featureRow(rowPart, trimmed, feature.featureTag)
        // Drawn as the feature it borrows its bore from (`trimmedOrigin`), as its label reads.
        const origin = trimmedOrigin(feature, (tag) => rowPart.featureType?.(tag))
        return [
          key,
          {
            tag: feature.featureTag,
            type: feature.featureType,
            label: labels.get(key) ?? row.label,
            ...(row.bore === undefined ? {} : { bore: row.bore }),
            profile:
              (origin ? features.get(tagKey(origin))?.profile : undefined) ??
              featureProfile(undefined, feature.featureType),
            regions: feature.regionIdxs,
            direction: candidateDirectionOf(model, feature.machiningDirection),
          },
        ] as const
      }),
    )
  }, [plan, rowPart, features, model])
  const featureOf = useCallback(
    (tag: string) => features.get(tagKey(tag)) ?? trimmedFeatures.get(tagKey(tag)) ?? null,
    [features, trimmedFeatures],
  )
  const isTrimmed = useCallback(
    (tag: string) => trimmedFeatures.has(tagKey(tag)),
    [trimmedFeatures],
  )
  /** The part as the plan's views read it: its rows, and each feature its checks name. */
  const planPart = useMemo(
    (): PlanDetailsPart => ({
      ...rowPart,
      trimmedLabel: (tag) => trimmedFeatures.get(tagKey(tag))?.label,
      feature: featureOf,
    }),
    [rowPart, trimmedFeatures, featureOf],
  )
  return { features, featureOf, isTrimmed, planPart }
}

/**
 * The part's analysis as the viewer read it. The features of its tilt directions (`tiltDirections`)
 * are kept apart (`tiltFeatures`): only a 3+2 setup's Adopt offers them, so the model everything
 * else reads — coverage, the lists, the holes, clicks and the viewer's picks (`viewerWithout`) — is
 * the part as read for no tilt.
 */
export const useReportModel = (report: unknown, invalidTags: ReadonlyArray<string>) =>
  useMemo((): {
    model: PartModel | null
    analyzed: ReadonlyArray<PlanDirection> | null
    tiltFeatures: ReadonlyArray<PartModelFeature>
    viewerWithout: ReadonlyArray<string>
  } => {
    const none = { model: null, analyzed: null, tiltFeatures: [], viewerWithout: invalidTags }
    if (report === null || report === undefined) {
      return none
    }
    try {
      const whole = normalizePartReport(report, { withoutFeatures: invalidTags })
      const read = {
        ...whole,
        candidateDirections: plannableDirections(whole.candidateDirections, report),
      }
      // Of the directions analyzed alone: one Toolpath detected too, listed past them, is a tilt's.
      const tilt = whole.features.filter((feature) =>
        isTiltDirection(whole, feature.machiningDirection),
      )
      if (tilt.length === 0) {
        return {
          model: read,
          analyzed: whole.candidateDirections,
          tiltFeatures: [],
          viewerWithout: invalidTags,
        }
      }
      const without = [...invalidTags, ...tilt.map((feature) => feature.tag.toLowerCase())]
      return {
        model: {
          ...normalizePartReport(report, { withoutFeatures: without }),
          candidateDirections: read.candidateDirections,
        },
        analyzed: whole.candidateDirections,
        tiltFeatures: tilt,
        viewerWithout: without,
      }
    } catch (_error) {
      return none
    }
  }, [report, invalidTags])

/** What a part's page reads of it besides its draft, and what it does to what is read. */
export interface PartInputs {
  /**
   * Whether its model and the workspace's machines are in, which its rules — and so any edit — wait
   * for.
   */
  load: InputsLoad
  /** Its report as read; null until it is. */
  report: unknown
  sheets: Loadable<FeatureSheets>
  /** Only sheets that have come in: a fresh read's "loading" doesn't relabel anything. */
  sheetValues: FeatureSheets | null
  /** The features whose geometry the Engine says is invalid, by lower-cased tag: left out. */
  invalidTags: ReadonlyArray<string>
  /**
   * The features of its tilt directions, kept out of `model`: what a 3+2 setup's Adopt alone offers
   * (`SessionWorld.tiltReadings`).
   */
  tiltFeatures: ReadonlyArray<PartModelFeature>
  /** The features its viewer leaves out, by lower-cased tag: the invalid and the tilt ones. */
  viewerWithout: ReadonlyArray<string>
  /** The features Toolpath plans no pass for, by lower-cased tag: a pin of one is refused. */
  unplannable: ReadonlySet<string>
  /** The model read from its report, its directions every one a folder can face. */
  model: PartModel | null
  /** What its edits go by (`partRulesOf`); null until its model is in. */
  rules: PlanRules | null
  /** The workspace's machines (`usePartInputs`' own): the page's pickers read the same list. */
  machines: ProfilesState<MachineProfileSummary>
  /** Which of its faces touch, from the mesh its viewer draws (`takeFaceGraph`); null until then. */
  faceGraph: FaceGraph | null
  enginePlan: EnginePlanWithLibraries | null
  /** Whether the plan in hand is the one Toolpath's step is at (`useEnginePlan`). */
  planSettled: boolean
  /**
   * Whether Review Plan's calculated panels can be shown: the plan and estimate in hand both read
   * for the calculation the summary names (`resultsKey`), with Toolpath done.
   */
  resultsLoad: InputsLoad
  /** The calculation the summary names: its run, state, artifacts' standing and stock version. */
  resultsKey: string
  /** Read the plan and estimate again, after a read failed. */
  retryResults: () => void
  /** Read the part's model again, after its read failed; null where no read of its own failed. */
  retryModel: (() => void) | null
  /** Each Retry of the model's read, counted: its viewer reads it again for each too (`retryKey`). */
  modelTry: number
  summary: PartSummaryState
  /** Its DFM flags as last priced, and whether it has times to have been checked against. */
  dfm: PartDfmView | null
  hasTimes: boolean
  directions: DirectionsKnown
  /**
   * Whether the report held is older than the one the summary calls for (`reportKeyOf`), or none is
   * held yet; false once that one's read has failed.
   */
  reportBehind: boolean
  features: PartFeatures
  /** A feature by tag: the report's, else one the plan trimmed (`trimmedByTag`). */
  featureOf: (tag: string) => PartFeature | null
  /** Whether a tag is one the plan trimmed, which the report and so the viewer don't list. */
  isTrimmed: (tag: string) => boolean
  /** The part as the plan's views read it: each direction's colour, each tag's label and faces. */
  planPart: PlanDetailsPart
  /**
   * The faces its stock body leaves at shape, while the timed run is the plan shown and was prepared
   * as its report was (`preparationId`).
   */
  materialFree: ReturnType<typeof materialFreeOf>
  /** The stage the last Apply moved it to, until the quote is read again (`moveTo`); else null. */
  movedTo: PartStage | null
  /** Its stage: where the last Apply moved it, else the quote's. */
  stage: PartStage
  /** Take a report its viewer read, with the version it was read at: the newest it has. */
  takeReport: (report: unknown, key: string | undefined) => void
  /** Read its report afresh: Toolpath has a newer one than the one held, at the same version. */
  refreshReport: () => void
  /** Take the face graph its viewer worked out from its mesh, which its rules cut leftovers by. */
  takeFaceGraph: (graph: FaceGraph) => void
  /** Take its estimate as just answered. */
  takeEstimate: (payload: EstimateStatePayload) => void
  /** Read its estimate again: after an Apply, a stock body chosen, a check. */
  refreshEstimate: () => void
  /** Show it in `stage` until the quote, read again, says so too: an Apply moved it there. */
  moveTo: (stage: PartStage) => void
}

/**
 * `inputs` with the folders' own features (`customView`'s `features`)
 * among the part's, as the page names, finds and lists them; `inputs` itself where there are none.
 */
export const withCustomFeatures = (
  inputs: PartInputs,
  shown: ReadonlyArray<PartModelFeature>,
  units: Units,
  tiltTypes?: ReadonlyMap<string, string>,
): PartInputs => {
  const custom = featuresOf(
    inputs.model,
    null,
    units,
    shown.filter((feature) => feature.featureType === CUSTOM_TYPE),
    tiltTypes,
  )
  if (custom.size === 0) {
    return inputs
  }
  const featureOf = (tag: string) => custom.get(tagKey(tag)) ?? inputs.featureOf(tag)
  const { planPart } = inputs
  return {
    ...inputs,
    features: new Map([...inputs.features, ...custom]),
    featureOf,
    planPart: {
      ...planPart,
      featureLabel: (tag) => custom.get(tagKey(tag))?.label ?? planPart.featureLabel(tag),
      featureType: (tag) => custom.get(tagKey(tag))?.type ?? planPart.featureType?.(tag),
      featureBore: (tag) => {
        const own = custom.get(tagKey(tag))
        return own ? own.bore : planPart.featureBore?.(tag)
      },
      feature: featureOf,
    },
  }
}

/**
 * `inputs` with the plan draft's say on its holes: a thread stated on one (of this analysis) is its
 * thread — in its name and among what identical holes share — and a plain hole stated is plain
 * (D-14); a hole taken out of its group by hand (`HoleSplit`) is listed apart from the holes
 * identical to it (D-13). `inputs` itself where the draft says nothing.
 */
export const withDraftHoles = (
  inputs: PartInputs,
  draft: { threads?: ReadonlyArray<HoleThread>; holeSplits: ReadonlyArray<HoleSplit> },
  preparationId: string | null,
  units: Units,
): PartInputs => {
  const statedOn = statedThreadLookup(draft.threads, preparationId)
  const changed = new Map(
    [...inputs.features].flatMap(([key, feature]) => {
      const hole = feature.bore?.hole
      if (!hole) {
        return []
      }
      const stated = statedOn(feature.regions)
      const apart = splitOf(feature.regions, draft.holeSplits, preparationId) !== null
      if (stated === undefined && !apart) {
        return []
      }
      const shape =
        stated === undefined
          ? hole
          : {
              ...hole,
              thread: stated && {
                basicDiameter: stated.dimensions.basicDiameter,
                threadPitch: stated.dimensions.threadPitch,
                leftHand: stated.leftHand,
                percentage: stated.percentage,
                process: stated.process,
              },
            }
      const label = stated === undefined ? feature.label : holeName(shape, units)
      return [
        [
          key,
          {
            ...feature,
            label,
            bore: { ...feature.bore, label, hole: shape, ...(apart ? { apart: key } : {}) },
          },
        ] as const,
      ]
    }),
  )
  if (changed.size === 0) {
    return inputs
  }
  const features = new Map([...inputs.features, ...changed])
  const featureOf = (tag: string) => changed.get(tagKey(tag)) ?? inputs.featureOf(tag)
  const { planPart } = inputs
  return {
    ...inputs,
    features,
    featureOf,
    planPart: {
      ...planPart,
      featureLabel: (tag) => changed.get(tagKey(tag))?.label ?? planPart.featureLabel(tag),
      featureBore: (tag) => changed.get(tagKey(tag))?.bore ?? planPart.featureBore?.(tag),
      feature: featureOf,
    },
  }
}

/** Said where the part has no model to read. */
const noModelWords = (analysis: 'failed' | 'gone') =>
  analysis === 'failed'
    ? 'Toolpath could not analyze this part, so it has no model to plan on.'
    : 'Toolpath no longer has this part’s model.'

/**
 * Read part `part`'s inputs (`PartInputs`): its report — through the reads the page shares
 * (`readPartReport`), where `readsReport`, else only as its viewer hands it over (`takeReport`) —
 * then its feature sheets; Toolpath's plan, again as Toolpath gets further; and its estimate,
 * again as Toolpath stops working or its stock is saved. Every read is made in its turn in the
 * app's queue (`engineRead`): first while `urgent`, and dropped once `signal`, as it is asked for,
 * is aborted. A report still refused as too many once the queue has asked again is asked for again
 * after a wait, doubling each time, for as long as the hook is used — and at once as the part opens
 * (`open`).
 */
export const usePartInputs = (
  part: PartSummary,
  {
    urgent,
    signal,
    readsReport,
    open,
    machines,
  }: {
    urgent: () => boolean
    signal: () => AbortSignal | undefined
    readsReport: boolean
    /** Whether it is the part open now (`urgent`), as it changes. */
    open: boolean
    /**
     * The workspace's machines, as the page reads them: what the assembly's default machine runs,
     * and how far each tilts. The rules wait for them.
     */
    machines: ProfilesState<MachineProfileSummary>
  },
): PartInputs => {
  const { units } = useUnits()
  const partId = part.id
  const reportKey = reportKeyOf(part)
  const analysis = modelOf(part.state)
  const queued = useMemo(
    (): Queued => (read) => engineRead(read, { urgent, signal: signal() }),
    [urgent, signal],
  )

  // The report: one already read is taken at once. A newer one — directions added — replaces it
  // once it is read; until then, and if it cannot be, the part stays as it was. Each is held with
  // the version it was read at (`reportKeyOf`), and a read's failure with the version it was of.
  const [held, setHeld] = useState<{ report: unknown; key: string | undefined } | null>(() => {
    const landed = landedPartReport(partId, reportKey)
    return landed ? { report: landed, key: reportKey } : null
  })
  const report = held?.report ?? null
  const [failedRead, setFailedRead] = useState<{ key: string; message: string } | null>(null)
  const reportError = failedRead?.message ?? null
  /** Each Retry of the model's read, counted: the read is made again for each. */
  const [reportTry, setReportTry] = useState(0)
  const takeReport = useCallback((next: unknown, key: string | undefined) => {
    setHeld({ report: next, key })
    setFailedRead(null)
  }, [])
  /** Ask for a report refused as too many again now, rather than after its wait; else null. */
  const askAgain = useRef<(() => void) | null>(null)
  useEffect(() => {
    if (!readsReport || analysis !== 'ready') {
      return
    }
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let settling = 0
    /** The last wait after a refusal as too many; 0 for none yet. */
    let backoff = 0
    const again = () => {
      clearTimeout(timer)
      askAgain.current = null
      void load()
    }
    const notReady = () => {
      const delay = SETTLE_MS[settling]
      settling += 1
      if (delay === undefined) {
        setFailedRead({ key: reportKey, message: 'The part’s model is not ready yet.' })
        return
      }
      timer = setTimeout(() => void load(), delay)
    }
    const load = async (): Promise<void> => {
      try {
        const next = await readPartReport(partId, reportKey, { urgent, signal: signal() })
        if (cancelled) {
          return
        }
        if (isRenderable(next)) {
          takeReport(next, reportKey)
          return
        }
        notReady()
      } catch (error) {
        if (cancelled) {
          return
        }
        if (error instanceof ApiError && error.body?.error === 'not_analyzed') {
          notReady()
          return
        }
        setFailedRead({
          key: reportKey,
          message: error instanceof Error ? error.message : 'Could not read this part’s model.',
        })
        // Refused as too many still, once the queue has asked again after Toolpath's waits: said,
        // and asked for again after a wait of its own, longer each time, or at once as it opens.
        const wait = throttledFor(error)
        if (wait !== null && !signal()?.aborted) {
          backoff = Math.min(THROTTLED_MAX_MS, backoff === 0 ? wait : backoff * 2)
          timer = setTimeout(again, backoff)
          askAgain.current = again
        }
      }
    }
    void load()
    return () => {
      cancelled = true
      clearTimeout(timer)
      askAgain.current = null
    }
    // Read again for each Retry too.
  }, [partId, reportKey, analysis, readsReport, urgent, signal, takeReport, reportTry])
  const retryModel = useCallback(() => {
    setFailedRead(null)
    setReportTry((count) => count + 1)
  }, [])
  const refreshReport = useCallback(() => {
    forgetPartReport(partId)
    setReportTry((count) => count + 1)
  }, [partId])
  useEffect(() => {
    if (open) {
      askAgain.current?.()
    }
  }, [open])

  const sheets = useFeatureSheets(partId, report !== null, reportKey, queued)
  const sheetValues = sheets.status === 'ready' ? sheets.value : null
  const invalidTags = useMemo((): ReadonlyArray<string> => {
    const tags = sheetValues ? invalidFeatureTags(sheetValues) : []
    return tags.length > 0 ? tags : NO_TAGS
  }, [sheetValues])
  const unplannable = useMemo(
    (): ReadonlySet<string> => new Set(sheetValues ? unplannableFeatureTags(sheetValues) : []),
    [sheetValues],
  )

  // Toolpath has answered: the plan and its times are read again when it stops working on them.
  const planDone = !isWaiting(part.state)
  // How far Toolpath has got: planning; its setups planned, their times on the way; done.
  const planStep = planDone ? 2 : part.planned ? 1 : 0
  // The calculation the summary names: what its plan, estimate and folders are read again for.
  const resultsKey = part.resultsVersion
  // Toolpath's plan: read again as soon as Toolpath has planned a new one, before its times, and
  // once they have landed — not as one is sent, when the plan in hand is all there is to show.
  const {
    plan: enginePlan,
    settled: planSettled,
    error: planError,
    retry: retryPlan,
  } = useEnginePlan(partId, planStep, queued, resultsKey)

  // The part's analysis, as the viewer read it: which way each direction is, and what each tag is.
  // Its directions are every one a folder can face — those analyzed, whose indices and colours are
  // the report's own, then the others Toolpath detected, which have no features until analyzed.
  const { model, analyzed, tiltFeatures, viewerWithout } = useReportModel(report, invalidTags)
  const [faceGraph, takeFaceGraph] = useState<FaceGraph | null>(null)
  // A setup added first starts with the assembly's defaults: the same rules while those stay the same.
  const assemblyDefaults = useSameJson(part.assemblyDefaults)
  const defaultProcesses = useSameJson(
    machines.profiles.find((machine) => machine.id === assemblyDefaults.machineProfileId)
      ?.processes ?? null,
  )
  const defaults = useMemo(
    () => draftDefaultsOf(assemblyDefaults, defaultProcesses),
    [assemblyDefaults, defaultProcesses],
  )
  // Each machine's tilt, what a 3+2 setup on it reaches (`tiltByProfile`): the same rules while no
  // tilt changes. Machines not read yet are no tilt at all: the rules wait for them, so nothing
  // reads a setup's reach as none meanwhile. A machine deleted since tilts none.
  // Read, not failed: a failed read is no machines, so every machine would tilt none.
  const machinesIn = !machines.loading && machines.error === null
  const tilts = useSameJson(
    machines.profiles.map(({ id, processes, maxTiltDeg }): [string, MachineTiltFields] => [
      id,
      { processes, maxTiltDeg },
    ]),
  )
  const maxTiltOf = useMemo(() => tiltByProfile(new Map(tilts)), [tilts])
  const processesOf = useMemo((): ProcessesOf => {
    const machinesById = new Map(tilts)
    return (id) => machinesById.get(id)?.processes ?? []
  }, [tilts])
  const rules = useMemo(
    () =>
      model && machinesIn
        ? partRulesOf(
            model,
            unplannable,
            enginePlan,
            preparationOf(report),
            faceGraph,
            defaults,
            maxTiltOf,
            processesOf,
          )
        : null,
    [
      model,
      unplannable,
      enginePlan,
      report,
      faceGraph,
      defaults,
      maxTiltOf,
      processesOf,
      machinesIn,
    ],
  )
  const load = useMemo((): InputsLoad => {
    if (model && machinesIn) {
      return { state: 'ready' }
    }
    // The machines' read failed: the page's failed read, its Retry reading them again.
    if (!machines.loading && machines.error !== null) {
      return { state: 'error', message: machines.error }
    }
    const message =
      analysis === 'failed' || analysis === 'gone'
        ? noModelWords(analysis)
        : (reportError ?? (report !== null ? 'The part’s model could not be read.' : null))
    return message === null ? { state: 'loading' } : { state: 'error', message }
  }, [model, machinesIn, machines.loading, machines.error, analysis, reportError, report])

  // The estimate: the summary's figures, and the DFM flags of the last one read. Read again for
  // each calculation (`resultsKey`), the last one held meanwhile: which calculation the summary in
  // hand answers, or why its read failed, is `estimateRead`.
  const [summary, setSummary] = useState<PartSummaryState>({ state: 'loading' })
  const [priced, setPriced] = useState<EstimateStatePayload | null>(null)
  const takeEstimate = useCallback((payload: EstimateStatePayload) => {
    setSummary({ state: 'ready', payload })
    setPriced(payload)
  }, [])
  const currentKey = useRef(resultsKey)
  useLayoutEffect(() => {
    currentKey.current = resultsKey
  })
  const [estimateRead, setEstimateRead] = useState<{ key: string; error: string | null } | null>(
    null,
  )
  const estimateAsk = useRef(0)
  /** Read the estimate for the calculation now: shown loading by its key until it lands. */
  const readEstimate = useCallback(() => {
    const ask = ++estimateAsk.current
    const key = currentKey.current
    queued((signal) => fetchPartEstimate(partId, signal)).then(
      (payload) => {
        if (ask === estimateAsk.current) {
          takeEstimate(payload)
          setEstimateRead({ key, error: null })
        }
      },
      (err: unknown) => {
        if (ask !== estimateAsk.current) {
          return
        }
        const message = err instanceof Error ? err.message : 'Could not read the estimate.'
        // The figures in hand stay, for what does not wait on the run; with none, it is said.
        setSummary((held) => (held.state === 'ready' ? held : { state: 'error', message }))
        setEstimateRead({ key, error: message })
      },
    )
  }, [queued, partId, takeEstimate])
  /** Read it again, the read in hand let go at once: asked for, of the same calculation too. */
  const refreshEstimate = useCallback(() => {
    setEstimateRead(null)
    readEstimate()
  }, [readEstimate])
  useEffect(() => {
    readEstimate()
    return () => {
      estimateAsk.current += 1
    }
    // Re-read for each calculation and stock save, here or in other tabs, even with the same state.
  }, [readEstimate, resultsKey])

  /**
   * Whether the calculated panels — Review Plan's setups, coverage and DFM — can be shown: Toolpath
   * done, and the plan and estimate in hand both read for the calculation the summary names, and
   * of one run. Loading while either is out or Toolpath works; an error, with `retryResults`, where
   * a read failed or the two disagree.
   */
  const resultsLoad = useMemo((): InputsLoad => {
    if (!planDone) {
      return { state: 'loading' }
    }
    if (planError) {
      return { state: 'error', message: planError }
    }
    // The estimate read for this calculation: none while it is out.
    const read = estimateRead?.key === resultsKey ? estimateRead : null
    if (read?.error) {
      return { state: 'error', message: read.error }
    }
    if (
      !planSettled ||
      read === null ||
      summary.state !== 'ready' ||
      isWaiting(summary.payload.state)
    ) {
      return { state: 'loading' }
    }
    const run = summary.payload.artifactRun
    // Priced of these inputs from a plan, the plan read must be the one priced: else one read
    // landed either side of a run. By plan alone: a run's times can be stamped with their own job,
    // and a plan read with none.
    if (
      part.estimate === 'available' &&
      summary.payload.baseline?.withoutPlan !== true &&
      run &&
      enginePlan &&
      run.planId !== enginePlan.planId
    ) {
      return {
        state: 'error',
        message: 'The plan and estimate are from different calculations. Retry to read them again.',
      }
    }
    return { state: 'ready' }
  }, [
    planDone,
    planError,
    planSettled,
    estimateRead,
    resultsKey,
    summary,
    enginePlan,
    part.estimate,
  ])
  const retryResults = useCallback(() => {
    retryPlan()
    refreshEstimate()
  }, [retryPlan, refreshEstimate])

  // The stage the server set with the last Apply, held until the part summary catches up: between
  // the save resolving and the quote being read again, `part.stage` is still Setup Part.
  const [movedTo, moveTo] = useState<PartStage | null>(null)
  const [stageWas, setStageWas] = useState(part.stage)
  if (stageWas !== part.stage) {
    setStageWas(part.stage)
    moveTo(null)
  }
  const stage = movedTo ?? part.stage

  // What the report and the pending request say of the directions folders face.
  const directions = useMemo<DirectionsKnown>(
    () => ({
      analyzed,
      discovered: report ? discoveredDirectionsIn(report) : null,
      pending: part.directionsPending,
      asked: part.directionsAsked,
    }),
    [analyzed, report, part.directionsPending, part.directionsAsked],
  )
  // The report held is not the one the summary calls for, or none is (`reportBehindOf`).
  const reportBehind = reportBehindOf(held, reportKey, failedRead)
  const { features, featureOf, isTrimmed, planPart } = usePlanFeatures(
    model,
    sheetValues,
    units,
    enginePlan,
  )
  const materialFree = useMemo(
    () => materialFreeOf(summary, enginePlan?.jobId ?? null, report),
    [summary, enginePlan, report],
  )

  return useMemo(
    (): PartInputs => ({
      load,
      report,
      sheets,
      sheetValues,
      invalidTags,
      tiltFeatures,
      viewerWithout,
      unplannable,
      model,
      rules,
      machines,
      faceGraph,
      enginePlan,
      planSettled,
      resultsLoad,
      resultsKey,
      retryResults,
      retryModel:
        reportError !== null ? retryModel : machines.error !== null ? machines.reload : null,
      modelTry: reportTry,
      summary,
      dfm: priced?.dfm ?? null,
      hasTimes: priced ? priced.baseline !== null : false,
      directions,
      reportBehind,
      features,
      featureOf,
      isTrimmed,
      planPart,
      materialFree,
      movedTo,
      stage,
      takeReport,
      refreshReport,
      takeFaceGraph,
      takeEstimate,
      refreshEstimate,
      moveTo,
    }),
    [
      load,
      report,
      sheets,
      sheetValues,
      invalidTags,
      tiltFeatures,
      viewerWithout,
      unplannable,
      model,
      rules,
      machines,
      faceGraph,
      enginePlan,
      planSettled,
      resultsLoad,
      resultsKey,
      retryResults,
      reportError,
      retryModel,
      reportTry,
      summary,
      priced,
      directions,
      reportBehind,
      features,
      featureOf,
      isTrimmed,
      planPart,
      materialFree,
      movedTo,
      stage,
      takeReport,
      refreshReport,
      takeFaceGraph,
      takeEstimate,
      refreshEstimate,
    ],
  )
}
