import { invalidFeatureTags, type FeatureSheets } from '@toolpath/dfm/model'
import { currentFor } from '@toolpath/plan/parts'
import { planDetails, type DirectionsKnown, type EnginePlan } from '@toolpath/plan'
import { DIRECTION_COLORS, directionIndexOf } from '@toolpath/viewer'
import type { Loadable } from '@toolpath/ui'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { fetchPlanDraft, type EstimateStatePayload, type PartSummary } from '../../api'
import { readDirectionColors, readRowColors } from '../../common/direction-colors'
import { discoveredDirectionsIn } from '../../common/part-directions'
import { useUnits } from '../../common/units-context'
import { materialFreeOf, preparationOf } from '../../plan/part-summary'
import { reviewRowSetups, rowColorReader, type PickedColors } from '../../plan/row-colors'
import type { PlanDraft } from '../../plan/plan-draft'
import { engineRead, URGENT, type Queued } from '../../plan/read-queue'
import { useEnginePlan } from '../../plan/use-engine-plan'
import { usePlanFeatures, useReportModel } from '../../plan/use-part-inputs'
import { estimateResponseOf, type PartEstimateResponse } from '../adapter'

export const planMatchesEstimate = (
  baseline: PartEstimateResponse | null,
  run: EstimateStatePayload['artifactRun'],
  plan: Pick<EnginePlan, 'planId' | 'jobId'> | null,
): boolean =>
  !!baseline &&
  !!plan &&
  (run
    ? run.planId === plan.planId && run.jobId === plan.jobId
    : !plan.jobId && baseline.planId === plan.planId)

/**
 * Whether the report's region indices are the ones the times were worked out on. A baseline cached
 * without a `preparationId` takes the plan's; a part analyzed before region plans has none anywhere.
 */
export const sameRegionSpace = (baseline: unknown, report: unknown, plan: unknown): boolean =>
  Boolean(baseline) &&
  Boolean(report) &&
  (preparationOf(baseline) ?? preparationOf(plan)) === preparationOf(report)

export const useProgramReads = ({
  part,
  payload,
  report,
  sheets,
  program,
  accepted,
}: {
  part: PartSummary
  payload: EstimateStatePayload | null
  report: unknown
  sheets: Loadable<FeatureSheets>
  program: boolean
  accepted: boolean
}) => {
  const { units } = useUnits()
  const baseline = useMemo(() => estimateResponseOf(payload?.baseline), [payload?.baseline])
  const sheetValues = sheets.status === 'ready' ? sheets.value : null
  const invalid = useMemo(() => (sheetValues ? invalidFeatureTags(sheetValues) : []), [sheetValues])
  const { model, analyzed } = useReportModel(report, invalid)
  const [visited, setVisited] = useState(program)
  if (program && !visited) {
    setVisited(true)
  }
  const queue = useRef<AbortController | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    queue.current = controller
    return () => controller.abort()
  }, [part.id])
  const queued = useCallback<Queued>(
    (read) => engineRead(read, { urgent: URGENT, signal: queue.current?.signal }),
    [],
  )
  const { plan, settled, error, retry } = useEnginePlan(
    part.id,
    2,
    queued,
    part.resultsVersion,
    visited && accepted && !baseline?.withoutPlan,
  )
  const matched = settled && planMatchesEstimate(baseline, payload?.artifactRun, plan) ? plan : null
  const regionsMatch = sameRegionSpace(baseline, report, matched)
  const trimmed = regionsMatch ? (baseline?.trimmedFeatures ?? matched?.trimmedFeatures) : null
  const trimmedPlan = useMemo(() => (trimmed ? { trimmedFeatures: trimmed } : null), [trimmed])
  const features = usePlanFeatures(model, sheetValues, units, trimmedPlan)
  const directions = useMemo<DirectionsKnown>(
    () => ({
      analyzed,
      discovered: report === null || report === undefined ? null : discoveredDirectionsIn(report),
      pending: part.directionsPending,
      asked: part.directionsAsked,
    }),
    [analyzed, report, part.directionsPending, part.directionsAsked],
  )
  const [draftRead, setDraft] = useState<{ key: string; draft: PlanDraft | null } | null>(null)
  const [attempt, setAttempt] = useState(0)
  const refresh = () => {
    retry()
    setAttempt((n) => n + 1)
  }
  const draftKey = JSON.stringify([part.id, part.resultsVersion, attempt])
  useEffect(() => {
    if (!visited || !accepted || baseline?.withoutPlan) {
      return
    }
    const controller = new AbortController()
    void fetchPlanDraft(part.id, controller.signal).then(
      (draft) => {
        if (!controller.signal.aborted) {
          setDraft({ key: draftKey, draft })
        }
      },
      () => {
        if (!controller.signal.aborted) {
          setDraft({ key: draftKey, draft: null })
        }
      },
    )
    return () => controller.abort()
  }, [part.id, draftKey, visited, accepted, baseline?.withoutPlan])
  const draft = draftRead?.key === draftKey ? draftRead.draft : null
  const compatiblePlan =
    accepted &&
    !baseline?.withoutPlan &&
    matched &&
    regionsMatch &&
    (preparationOf(matched) === null || preparationOf(matched) === preparationOf(report))
      ? matched
      : null
  const details = useMemo(() => {
    if (!program || !compatiblePlan || !draft || !model) {
      return null
    }
    return planDetails({
      draft: null,
      saved: { ...draft, changed: draft.changed },
      plan: compatiblePlan,
      part: features.planPart,
      analysis: {
        regions: model.regions,
        features: model.features,
        kernelVersion: model.kernelVersion,
        directions,
      },
      planIsOfSaved: !draft.changed,
      materialFree: payload
        ? materialFreeOf({ state: 'ready', payload }, compatiblePlan.jobId ?? null, report)
        : [],
    })
  }, [program, compatiblePlan, draft, model, features.planPart, directions, payload, report])
  /** The colours picked for the part's rows, and for its directions by an earlier release. */
  const rowPicks = JSON.stringify(readRowColors(part.rowColors))
  const directionPicks = JSON.stringify(readDirectionColors(part.directionColors))
  const picks = useMemo(
    (): PickedColors => ({
      rows: readRowColors(JSON.parse(rowPicks)),
      directions: readDirectionColors(JSON.parse(directionPicks)),
    }),
    [rowPicks, directionPicks],
  )
  // Every setup and frame's colour as Review Plan reads it, so a setup is one colour on both pages.
  const colorOf = useMemo(() => {
    const results = details?.results
    const resultSetups = results?.setups ?? []
    return rowColorReader({
      rowSetups: reviewRowSetups(
        draft?.setups ?? [],
        new Set(results?.tree.map((view) => view.id)),
        resultSetups,
      ),
      resultSetups,
      picks,
      palette: DIRECTION_COLORS,
      directionIndex: (direction) => (model ? directionIndexOf(model, direction) : -1),
      directionCount: model?.candidateDirections.length ?? 0,
    }).colorOf
  }, [details, draft, picks, model])
  const ignored =
    draft && model && regionsMatch
      ? currentFor(draft.done, draft.doneKernel, model.kernelVersion)
      : null
  return {
    ...features,
    model,
    regionsMatch,
    details,
    ignored,
    colorOf,
    sheetValues,
    planError:
      error ?? (draftRead?.key === draftKey && !draft ? 'Could not read the saved plan.' : null),
    retry: refresh,
  }
}
export type ProgramReads = ReturnType<typeof useProgramReads>
