import { createHash } from 'node:crypto'
import { In } from 'typeorm'
import { featureSheet, type FeatureSheet, invalidFeatureTags } from '@toolpath/dfm/model'
import {
  areaOf,
  notFinishedOf,
  type NotMachinedFeature,
  type NotMachinedWhy,
  type PlanDirection,
  planFeaturesOf,
  sortedKeys,
  trimmedOrigin,
  whyOf,
} from '@toolpath/plan'
import { classifyFaces, groupFaces, planTags } from '@toolpath/plan/parts'
import { materialFreeRegions } from '@toolpath/quoting/inputs'
import {
  dfmFlags,
  type DfmSummary,
  dfmSummary,
  type FeatureGeometry,
  type PartCoverage,
  type PartDfm,
} from '../../src/common/dfm-flags'
import { partRules, type DfmRuleRef } from '../../src/common/dfm-rule-sets'
import { dfmTimeAdjustments, type DfmTimeAdjustment } from '../../src/common/dfm-time'
import { holeShapeOf } from '../../src/common/hole-names'
import {
  estimateResponseOf,
  toBaselineLines,
  type PartEstimateResponse,
} from '../../src/estimate/adapter'
import { resolveEstimate } from '../../src/estimate/domain'
import { estimateStateFrom } from '../../src/estimate/profile-settings'
import { DEFAULT_SETTINGS, type EstimateState } from '../../src/estimate/types'
import { getDb } from '../data/db'
import { DfmRuleSet } from '../data/entities/dfm-rule-set'
import { partMade, piecesOf } from '@toolpath/quoting'
import { Assembly } from '../data/entities/assembly'
import { Part } from '../data/entities/part'
import { PartArtifact } from '../data/entities/part-artifact'
import { PartEstimate } from '../data/entities/part-estimate'
import { PartPlanDraft } from '../data/entities/part-plan-draft'
import { getFeatureGeometry, getMeasuredDatasheets } from './engine'
import { jsonBytes, readPartArtifact, storePartArtifact } from './part-artifacts'
import { findWorkspacePart } from './workspace-records'
import { withdrawApproval } from './assembly-approvals'
import { holdRevision, unsendForChange } from './revision-holds'
import { failure, log } from '../log'
import { isObject } from '../../src/common/is-record'

/*
  A part's DFM flags: checked on the server when the part is priced — its times land, its material
  changes — or when someone asks for a recheck, and stored with its estimate. Nothing else checks
  them: a rule edit changes no part until it is checked again, and says so (DfmSummary.stale).
*/

/** The workspace's rule sets, read once for however many parts are checked against them. */
type WorkspaceRules = Array<Pick<DfmRuleSet, 'id' | 'rules'>>

const workspaceRules = async (workspaceId: string): Promise<WorkspaceRules> => {
  await getDb()
  return DfmRuleSet.find({ select: { id: true, rules: true }, where: { workspaceId } })
}

/** What decides a part's rules: its material, and the sets it chose. */
type RulesOf = Pick<Part, 'materialId' | 'dfmRuleSetIds'>

/** The rules a part is checked against now (`partRules`). */
const rulesOf = (sets: WorkspaceRules, part: RulesOf): Array<DfmRuleRef> => partRules(sets, part)

/**
 * What a check stores, by version: a check stored by an older version is stale, as one against
 * other rules is. 2: what is not machined and not finished, listed from the part's faces. 3: the
 * feature rules measure as `@toolpath/dfm` does — a corner's own radius, L/D over the minimum
 * clearance, a sharp corner as a corner with no radius. 4: a tool's flag carries its kind and
 * diameter, to be named by them. 5: a circular wall standing on a floor is no wall. 6: a feature
 * whose geometry is invalid is left out of the flags and coverage, as the Plan page leaves it out.
 * 7: faces a setup took on under trimmed features' tags and left, every one of a feature's, read
 * as planned there, not as left out of every setup. 8: rules from `@toolpath/rules`: flags and hits
 * carry their rule's colour, ordered by its rank then the rules' order; every tool and operation
 * measure; outside the crib an ordinary tool rule; milled or drilled from the planned passes.
 */
const CHECK_VERSION = 8

/**
 * The same rules give the same key, in whatever order the sets and their fields were read; a check
 * of another version gives another.
 */
export const rulesKey = (rules: ReadonlyArray<DfmRuleRef>): string =>
  createHash('sha256')
    .update(
      [`v${CHECK_VERSION}`, ...rules.map((rule) => JSON.stringify(sortedKeys(rule))).sort()].join(
        '\n',
      ),
    )
    .digest('base64url')
    .slice(0, 16)

/**
 * What a kept copy of a part's feature geometry holds, by version: a copy of an older version is
 * read from Toolpath again. 2: each sheet is `@toolpath/dfm`'s, read from the datasheet as sent.
 * 3: a T-slot's or dovetail's sheet carries its `undercut`, which `@toolpath/dfm` 0.4 added.
 * 4: a circular wall's sheet says whether it stands on a floor, which `@toolpath/dfm` 1.1 added.
 * 5: a sheet says whether its geometry is invalid and whether Toolpath plans it at all
 * (`invalidGeometry`, `unplannable`), as the `@toolpath/dfm` release that added `invalidGeometry`
 * reads them. 6: a circular wall's sheet carries its stud's thread (`threading`, `external`), and
 * any sheet's thread, a hole's or a stud's, says when it is left-hand (`leftHand`), which the
 * Thread row and the drawn threads read, as the `@toolpath/dfm` release that reads a stud's
 * thread does. 7: it carries the report's region space (`preparationId`), which a stock body's
 * material-free regions are read against. 8: it carries the features of the report's tilt
 * directions apart (`tiltFeatures`), whose datasheets one's details read by their ids, and what
 * Toolpath measured of a plan's own features (`datasheets`, `noSheet`).
 */
export const GEOMETRY_VERSION = 8

/**
 * A kept copy as the DFM rules read it now. One kept before `GEOMETRY_VERSION` 2 named a corner no
 * cutter reaches `sharpCorner`; `@toolpath/dfm`'s sheet names it `noToolFits`. Its version stays
 * as it was, so it is still read from Toolpath again where Toolpath has the part.
 */
const asCurrent = (kept: FeatureGeometry): FeatureGeometry => ({
  ...kept,
  sheets: Object.fromEntries(
    Object.entries(kept.sheets).map(([tag, sheet]) => {
      const { sharpCorner, ...rest } = sheet as FeatureSheet & { sharpCorner?: true }
      return [tag, sharpCorner ? { ...rest, noToolFits: true as const } : rest]
    }),
  ),
})

/** A kept copy of the geometry, as far as reading it needs: its sheets. */
const isKeptGeometry = (value: unknown): value is FeatureGeometry =>
  isObject(value) && isObject(value.sheets)

/** Keep a part's geometry as this version. Not kept, it is still answered: read again next time. */
const keep = async (
  workspaceId: string,
  partId: string,
  geometry: FeatureGeometry,
): Promise<FeatureGeometry> => {
  const kept = { ...geometry, version: GEOMETRY_VERSION }
  try {
    await storePartArtifact(workspaceId, partId, 'features', jsonBytes(kept), 'application/json')
  } catch (error) {
    log.error('Keeping the feature geometry failed', { partId, ...failure(error) })
  }
  return kept
}

/**
 * A part's features and datasheets: the stored copy — this part's, or a copy of the same model on
 * another revision — or Toolpath's, stored for next time. Toolpath drops a part's report after
 * fifteen days; the copy outlives it. Null when there is no report yet. Where Toolpath refuses and
 * nothing is kept, its refusal is thrown.
 */
export const featureGeometry = async (
  workspaceId: string,
  apiKey: string,
  part: Pick<Part, 'id' | 'enginePartId' | 'directionsVersion'>,
): Promise<FeatureGeometry | null> => {
  if (!part.enginePartId) {
    return null
  }
  const sibling = async () => {
    const artifact = await PartArtifact.createQueryBuilder('artifact')
      .innerJoin(Part, 'part', 'part.id = artifact.partId')
      .innerJoin('part.revision', 'revision')
      .innerJoin('revision.quote', 'quote')
      .where('artifact.kind = :kind', { kind: 'features' })
      .andWhere('part.enginePartId = :enginePartId', { enginePartId: part.enginePartId })
      .andWhere('quote.workspaceId = :workspaceId', { workspaceId })
      .getOne()
    return artifact ? readPartArtifact(artifact.partId, 'features') : null
  }
  // A copy that cannot be read or parsed is no copy: read from Toolpath again, and kept anew.
  const kept = await (async () => {
    try {
      const stored = (await readPartArtifact(part.id, 'features')) ?? (await sibling())
      if (!stored) {
        return null
      }
      const copy: unknown = JSON.parse(new TextDecoder().decode(stored.body))
      if (!isKeptGeometry(copy)) {
        throw new Error('The kept feature geometry is not of its shape')
      }
      return asCurrent(copy)
    } catch (error) {
      log.error('Reading the kept feature geometry failed', { partId: part.id, ...failure(error) })
      return null
    }
  })()
  // Kept geometry is current while it is of this version and no directions analysis has ended since
  // it was read. A copy of an older version is read again: it lacks faces, or the details' figures.
  // A copy without a directions version matches a part at 0; a part whose version moved re-reads once.
  const directionsVersion = part.directionsVersion
  if (kept?.version === GEOMETRY_VERSION && (kept.directionsVersion ?? 0) === directionsVersion) {
    return kept
  }
  const geometry = await getFeatureGeometry(apiKey, part.enginePartId).catch((error: unknown) => {
    if (!kept) {
      throw error
    }
    log.error('Reading feature datasheets failed', { partId: part.id, ...failure(error) })
    return 'refused' as const
  })
  if (typeof geometry === 'object' && geometry !== null) {
    return keep(workspaceId, part.id, { ...geometry, directionsVersion })
  }
  if (!kept) {
    return null
  }
  // Toolpath drops a report after fifteen days, for good: what was kept is all there is, so it is
  // kept as this version and not asked for again. Refused, or analysing it again, it is asked again.
  return geometry === null ? keep(workspaceId, part.id, { ...kept, directionsVersion }) : kept
}

/**
 * A recheck that could not read the part's datasheets (Toolpath refused, rate-limited or did not
 * answer): the part keeps the flags it has, and their stale notice, rather than fewer of them.
 */
export class DatasheetsUnread extends Error {
  readonly reason: unknown

  constructor(reason: unknown) {
    super('The part’s feature datasheets could not be read')
    this.reason = reason
  }
}

/** The geometry with what Toolpath measured, and why it could not be read where it was not. */
interface MeasuredRead {
  geometry: FeatureGeometry
  unread?: { reason: unknown }
}

/**
 * The geometry with what Toolpath measured of these tags (`getMeasuredDatasheets`): a plan's stated
 * and trimmed features, which the report does not list, measured with the plan. Each datasheet found
 * is kept with the geometry, as sent and as its sheet, so it is read from Toolpath once and still
 * read after Toolpath drops the part. A tag Toolpath has none for — a plan made before Toolpath
 * measured its features, a feature it refused or did not get to — is kept as having none for that
 * plan (`noSheet`, by `planId`), and asked again only of another plan, or once the part is read
 * again; with no `planId`, nothing is kept of it. A read that failed keeps nothing, and says why.
 */
const withMeasured = async (
  workspaceId: string,
  apiKey: string,
  part: Pick<Part, 'id' | 'enginePartId'>,
  geometry: FeatureGeometry,
  tags: ReadonlyArray<string>,
  planId: string | null,
): Promise<MeasuredRead> => {
  const noSheet =
    planId !== null && geometry.noSheet?.planId === planId ? geometry.noSheet.tags : []
  const missing = [...new Set(tags.map((tag) => tag.toLowerCase()))].filter(
    (tag) => geometry.datasheets?.[tag] === undefined && !noSheet.includes(tag),
  )
  if (!part.enginePartId || missing.length === 0) {
    return { geometry }
  }
  let entries
  try {
    entries = await getMeasuredDatasheets(apiKey, part.enginePartId, missing)
  } catch (error) {
    log.error('Reading measured feature datasheets failed', { partId: part.id, ...failure(error) })
    return { geometry, unread: { reason: error } }
  }
  if (planId === null && entries.every((entry) => entry.datasheet === null)) {
    return { geometry }
  }
  const datasheets = { ...geometry.datasheets }
  const sheets = { ...geometry.sheets }
  const none: Array<string> = []
  for (const { featureTag, datasheet } of entries) {
    if (datasheet === null) {
      none.push(featureTag)
    } else {
      datasheets[featureTag] = datasheet
      sheets[featureTag] = featureSheet(datasheet)
    }
  }
  return {
    geometry: await keep(workspaceId, part.id, {
      ...geometry,
      datasheets,
      sheets,
      ...(planId !== null ? { noSheet: { planId, tags: [...noSheet, ...none] } } : {}),
    }),
  }
}

/**
 * The datasheet Toolpath measured of a tag the part's report does not list, as sent, or null where
 * it measured none: the kept copy first, else Toolpath's, kept (`withMeasured`). Only what was
 * asked of a plan that has landed is kept as none — the part waits on no run — since the plan
 * Toolpath is making may not be measured yet. A read that failed throws {@link DatasheetsUnread}.
 */
export const measuredDatasheet = async (
  workspaceId: string,
  apiKey: string,
  part: Pick<Part, 'id' | 'enginePartId' | 'planId' | 'pipelineJobId'>,
  geometry: FeatureGeometry,
  tag: string,
): Promise<unknown> => {
  const { geometry: read, unread } = await withMeasured(
    workspaceId,
    apiKey,
    part,
    geometry,
    [tag],
    part.pipelineJobId === null ? part.planId : null,
  )
  if (unread) {
    throw new DatasheetsUnread(unread.reason)
  }
  return read.datasheets?.[tag.toLowerCase()] ?? null
}

/** A part's flags, and what its timed rules do to each pass's time. */
interface Checked {
  dfm: PartDfm
  adjustments: Record<string, DfmTimeAdjustment>
  /** Why the datasheets could not be read, where Toolpath refused or did not answer. */
  unread?: { reason: unknown }
}

/**
 * Check a part's times against its rules. Toolpath may be asked for the datasheets, so this runs
 * before any transaction that stores the result, never inside one.
 */
export const checkPart = async (
  workspaceId: string,
  apiKey: string,
  part: Pick<Part, 'id' | 'enginePartId' | 'directionsVersion'> & RulesOf,
  times: Record<string, unknown>,
): Promise<Checked> => {
  const rules = rulesOf(await workspaceRules(workspaceId), part)
  const response = timesOf(times)
  // Stored times are read without being checked: an old payload may name no plan.
  const timesPlan: unknown = response.planId
  const planId = typeof timesPlan === 'string' ? timesPlan : null
  const { geometry, unread } = await featureGeometry(workspaceId, apiKey, part).then(
    async (read): Promise<{ geometry: FeatureGeometry | null; unread?: { reason: unknown } }> =>
      // The plan's own features are measured by their own sheets where Toolpath measured them: one
      // the report lists has its sheet already. Unread, they are as unread as the report's.
      read
        ? withMeasured(
            workspaceId,
            apiKey,
            part,
            read,
            (response.trimmedFeatures ?? [])
              .map((feature) => feature.featureTag)
              .filter((tag) => read.sheets[tag.toLowerCase()] === undefined),
            planId,
          )
        : { geometry: null },
    (error: unknown) => {
      // Checked without the datasheets, it says less but still says it; a recheck reads them later.
      log.error('Reading feature datasheets failed', { partId: part.id, ...failure(error) })
      return { geometry: null, unread: { reason: error } }
    },
  )
  const draft = await PartPlanDraft.findOne({
    select: { partId: true, doneRegions: true },
    where: { partId: part.id },
  })
  // What the Plan page leaves out of the part, this leaves out too: no flag names one, and its
  // faces go to their other owners or stand bare. Time adjustments read the geometry as it is, so
  // leaving a feature out moves no price.
  const invalid = new Set(geometry ? invalidFeatureTags(geometry.sheets) : [])
  const isInvalid = (tag: string) => invalid.has(tag.toLowerCase())
  const coverage = geometry
    ? coverageFrom(
        { ...geometry, features: geometry.features.filter((feature) => !isInvalid(feature.tag)) },
        response,
        draft?.doneRegions ?? [],
      )
    : null
  return {
    dfm: {
      rulesKey: rulesKey(rules),
      checkedAt: new Date().toISOString(),
      geometry: geometry !== null,
      checked: { rules: rules.length, sets: new Set(rules.map((rule) => rule.setId)).size },
      // What is not machined is what coverage finds, where the faces were read (DM-90).
      flags: dfmFlags(
        response,
        geometry,
        rules,
        coverage?.notMachined
          ? { notMachined: coverage.notMachined.flatMap((each) => (each.tag ? [each.tag] : [])) }
          : {},
      ).filter((flag) => flag.target !== 'feature' || !isInvalid(flag.key)),
      ...(coverage ? { coverage } : {}),
    },
    adjustments: dfmTimeAdjustments(response, geometry, rules),
    ...(unread ? { unread } : {}),
  }
}

/**
 * How much of the surface the priced plan machines, by area (`classifyFaces` in its results view,
 * as the Plan page reads Toolpath's plan): a face no feature a pass cuts includes is a gap, and a
 * face ignored, or left at shape by the stock body (`materialFreeRegions`, only where the plan was
 * prepared as the report was), is not. A trimmed
 * feature of the plan owns its faces, as on the Plan page (`planFeaturesOf`): the faces the plan
 * machines are machined. The gaps are
 * gathered under features (`groupFaces`), each with why it is left: what is not machined, everywhere.
 * What a setup roughs but no pass finishes is listed apart (`notFinishedOf`). Null where the part's
 * faces were not read.
 */
const coverageFrom = (
  geometry: FeatureGeometry,
  times: PartEstimateResponse,
  ignored: ReadonlyArray<number>,
): PartCoverage | null => {
  if (!geometry.regions) {
    return null
  }
  const setups = times.setups
  const planFeatures = planFeaturesOf(geometry.features, times)
  const { total, faces } = classifyFaces({
    regions: geometry.regions,
    features: planFeatures,
    done: ignored,
    machined: planTags(setups),
    materialFree: materialFreeRegions(times.stock, {
      plan: times.preparationId ?? null,
      report: geometry.preparationId ?? null,
    }),
  })
  const features = new Map(planFeatures.map((feature) => [feature.tag.toLowerCase(), feature]))
  const areas = new Map(geometry.regions.map((region) => [region.idx, region.area]))
  /** A feature as stored: what every page names, zooms to and gathers identical holes by. */
  const stored = (
    tag: string | null,
    regions: Array<number>,
    why: (direction: PlanDirection | null) => NotMachinedWhy,
  ): NotMachinedFeature => {
    const feature = tag ? features.get(tag.toLowerCase()) : undefined
    // A trimmed feature reads its own datasheet where Toolpath measured one, else the one it
    // borrows (`trimmedOrigin`).
    const sheetTag =
      feature?.trimmed && !geometry.sheets[feature.tag.toLowerCase()]
        ? trimmedOrigin(feature, (each) => features.get(each.toLowerCase())?.featureType)
        : feature?.tag
    const sheet = sheetTag ? geometry.sheets[sheetTag.toLowerCase()] : undefined
    const direction = feature?.machiningDirection ?? null
    // The thread the model draws in a hole, so every page names it by its thread.
    const thread = feature ? holeShapeOf(feature.featureType, sheet, null)?.thread : null
    return {
      tag: feature?.tag ?? null,
      ...(feature ? { type: feature.featureType } : {}),
      regions,
      area: areaOf(regions.map((region) => ({ area: areas.get(region) ?? 0 }))),
      why: why(direction),
      ...(direction ? { direction } : {}),
      ...(sheet?.diameter !== undefined && sheet.zMin !== undefined && sheet.zMax !== undefined
        ? {
            hole: {
              diameter: sheet.diameter,
              depth: sheet.zMax - sheet.zMin,
              ...(thread ? { thread } : {}),
            },
          }
        : {}),
    }
  }
  return {
    faces: geometry.regions.length,
    total,
    cut: total - areaOf(faces.notMachined),
    gaps: faces.notMachined.map((face) => face.region),
    notMachined: groupFaces(faces.notMachined, planFeatures).map((group) =>
      stored(
        group.tag,
        group.faces.map((face) => face.region),
        (direction) =>
          whyOf(group.tag, setups, direction, {
            regions: group.faces.map((face) => face.region),
            trimmed: times.trimmedFeatures ?? [],
          }),
      ),
    ),
    notFinished: notFinishedOf(setups).flatMap(({ tag, setup }) => {
      const feature = features.get(tag.toLowerCase())
      return feature
        ? [
            stored(feature.tag, [...(feature.regionIdxs ?? [])], () => ({
              kind: 'notFinished',
              setup,
            })),
          ]
        : []
    }),
  }
}

/** The times with these adjustments in place of any they had: none leaves none. */
export const withAdjustments = (
  baseline: Record<string, unknown>,
  adjustments: Record<string, DfmTimeAdjustment>,
): Record<string, unknown> => {
  const { dfmAdjustments: _old, ...times } = baseline
  return Object.keys(adjustments).length > 0 ? { ...times, dfmAdjustments: adjustments } : times
}

/**
 * A baseline as the times it states. An old payload can come without setups (see `setupsOf`): it
 * is read as stating none (`estimateResponseOf`), so its part is still checked and priced.
 */
const timesOf = (baseline: Record<string, unknown>): PartEstimateResponse => {
  const response = estimateResponseOf(baseline)
  if (response === null) {
    throw new Error('A baseline given setups did not read as times')
  }
  return response
}

/**
 * What the part bills from these times, as its estimate resolves them with the person's own edits:
 * its totals, at the default rates — the rates are the same either side, so only time can move them.
 */
const billed = (baseline: Record<string, unknown>, state: EstimateState) =>
  JSON.stringify(
    resolveEstimate(toBaselineLines(timesOf(baseline), DEFAULT_SETTINGS), state).totals,
  )

/**
 * Whether these adjustments change what the part bills, against the times it has now: its totals
 * as its estimate resolves them, with the person's edits. An adjustment under a typed-over time —
 * on the pass, its setup, its hold or the whole machining group — bills nothing different, so it
 * reprices nothing, as an adjustment that changes no figure does not.
 */
const reprices = (
  current: Pick<PartEstimate, 'patches' | 'userLines'> & { quantity: number },
  baseline: Record<string, unknown>,
  adjustments: Record<string, DfmTimeAdjustment>,
): boolean => {
  const state = estimateStateFrom(current)
  return billed(baseline, state) !== billed(withAdjustments(baseline, adjustments), state)
}

export type DfmRefusal = 'not_found' | 'locked' | 'no_times' | 'moved' | 'would_unsend'

/**
 * {@link checkPart}, where a failure must not stop what it rides along with — a part's times landing.
 * Null when it failed: the part is priced without flags or time adjustments, and says "Not checked",
 * with Check.
 */
export const checkPartOrNull = async (
  ...args: Parameters<typeof checkPart>
): Promise<Checked | null> => {
  try {
    return await checkPart(...args)
  } catch (error) {
    log.error('Checking the part against its DFM rules failed', {
      partId: args[2].id,
      ...failure(error),
    })
    return null
  }
}

/**
 * Why a part is checked again: someone asked (and, for a price that moves on a sent quote, said to
 * unsend it or not), or its material or rule sets changed — which reprices it as the material does,
 * and can never unsend anything.
 */
export type DfmCheck = { reason: 'recheck'; unsend: boolean } | { reason: 'material' }

/**
 * Check a part again and store what is found, with the time adjustments it makes — against the
 * times it was checked from only: times that landed meanwhile were checked as they landed.
 *
 * `why`: a `recheck` is someone asking: if that changes its price, its estimate has to be approved
 * again, and a sent quote is unsent — said out loud with `unsend`, or refused as `would_unsend`.
 * A `material` change reprices the part as its material does: never un-approved, never unsent.
 */
export const storeDfm = async (
  workspaceId: string,
  apiKey: string,
  partId: string,
  why: DfmCheck,
): Promise<true | DfmRefusal> => {
  const db = await getDb()
  const part = await Part.findOneBy({ id: partId })
  const estimate = await PartEstimate.findOne({
    select: { id: true, baseline: true, baselineFetchedAt: true, dfm: true },
    where: { partId },
  })
  if (!part) {
    return 'not_found'
  }
  if (!estimate?.baseline || !estimate.baselineFetchedAt) {
    return 'no_times'
  }
  const fetchedAt = estimate.baselineFetchedAt.getTime()
  const { dfm, adjustments, unread } = await checkPart(workspaceId, apiKey, part, estimate.baseline)
  // A check that could not read the datasheets would store fewer flags as current: a part already
  // checked keeps its flags, still stale, and says why (D-31).
  if (unread && estimate.dfm) {
    throw new DatasheetsUnread(unread.reason)
  }
  return db.transaction(async (manager) => {
    if ((await holdRevision(manager, part.revisionId)) !== 'open') {
      return 'locked' as const
    }
    // Read again under the hold: every change to the estimate's times holds the revision.
    const current = await manager.findOneBy(PartEstimate, { partId })
    if (!current?.baseline || current.baselineFetchedAt?.getTime() !== fetchedAt) {
      return 'moved' as const
    }
    // Billed at the part's pieces: its assembly's quantity times its count, both read under the
    // hold, so a count set to 0 or raised from it while the check ran decides. A part counted 0
    // is not priced, so its check changes no offer and takes no approval back.
    const counted = await manager.findOneBy(Part, { id: partId })
    if (!counted) {
      return 'not_found' as const
    }
    const assembly = await manager.findOneByOrFail(Assembly, { id: counted.assemblyId })
    const priced =
      partMade(counted) &&
      reprices(
        {
          patches: current.patches,
          userLines: current.userLines,
          quantity: piecesOf(assembly.quantity, counted),
        },
        current.baseline,
        adjustments,
      )
    if (
      priced &&
      why.reason === 'recheck' &&
      (await unsendForChange(manager, part.revisionId, why.unsend)) === 'would_unsend'
    ) {
      return 'would_unsend' as const
    }
    current.dfm = dfm
    current.baseline = withAdjustments(current.baseline, adjustments)
    await manager.save(current)
    if (priced && why.reason === 'recheck') {
      // What was approved was priced without these adjustments.
      await withdrawApproval(manager, part.assemblyId)
    }
    return true as const
  })
}

/**
 * Check a part again because its material or rule sets changed, where that must not stop what it
 * rides along with — an Apply, times landing: a check that fails or finds the times moved leaves
 * the flags as they were, and says so in the log.
 */
export const recheckChangedRules = async (
  workspaceId: string,
  apiKey: string,
  partId: string,
): Promise<void> => {
  try {
    if ((await storeDfm(workspaceId, apiKey, partId, { reason: 'material' })) === 'moved') {
      log.warn('The part’s times moved while it was checked against its DFM rules', { partId })
    }
  } catch (error) {
    log.error('Checking the part against its DFM rules failed', { partId, ...failure(error) })
  }
}

/**
 * Recheck a part someone asked about. Only a part on an open revision: a superseded or paid-for one
 * is a record, and keeps the flags and the price it was quoted with.
 */
export const recheckDfm = async (
  workspaceId: string,
  apiKey: string,
  partId: string,
  unsend: boolean,
): Promise<true | DfmRefusal> =>
  (await findWorkspacePart(workspaceId, partId))
    ? storeDfm(workspaceId, apiKey, partId, { reason: 'recheck', unsend })
    : 'not_found'

/**
 * Whether a part's flags no longer describe it: they were kept from before its latest times
 * (`timesChanged`), or the rules it would be checked against now are not the ones they were found
 * with — a rule edited, or the workspace's sets or the part's own changed since.
 */
export const isDfmStale = async (
  workspaceId: string,
  part: RulesOf,
  dfm: PartDfm,
): Promise<boolean> =>
  dfm.timesChanged === true ||
  dfm.rulesKey !== rulesKey(rulesOf(await workspaceRules(workspaceId), part))

/**
 * What lists show of each part's flags, by part id: none for a part never checked. Whether the
 * rules have changed since is asked of the workspace's rules now, read once for every part.
 */
export const dfmSummaries = async (
  workspaceId: string,
  parts: ReadonlyArray<Pick<Part, 'id'> & RulesOf>,
): Promise<Map<string, DfmSummary>> => {
  if (parts.length === 0) {
    return new Map()
  }
  await getDb()
  const [rules, estimates] = await Promise.all([
    workspaceRules(workspaceId),
    PartEstimate.find({
      select: { partId: true, dfm: true },
      where: { partId: In(parts.map((part) => part.id)) },
    }),
  ])
  const dfmByPart = new Map(estimates.map((estimate) => [estimate.partId, estimate.dfm]))
  // Parts in the same material on the same sets have the same rules: each pair is hashed once.
  const keys = new Map<string, string>()
  const keyFor = (part: RulesOf) => {
    const pair = `${part.materialId ?? ''}|${[...part.dfmRuleSetIds].sort().join(',')}`
    const known = keys.get(pair)
    if (known !== undefined) {
      return known
    }
    const key = rulesKey(rulesOf(rules, part))
    keys.set(pair, key)
    return key
  }
  return new Map(
    parts.flatMap((part) => {
      const dfm = dfmByPart.get(part.id)
      return dfm ? [[part.id, dfmSummary(dfm, keyFor(part))] as const] : []
    }),
  )
}
