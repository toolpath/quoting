import { In, type EntityManager } from 'typeorm'
import {
  countPerAssembly,
  countRefusal,
  MAX_ASSEMBLY_COUNT,
  moveForAssembly,
  parseCountPerAssembly,
  PART_STAGE_LABELS,
  withCount,
  type AssemblyMember,
  type PartStage,
} from '@toolpath/quoting'
import { getDb } from '../data/db'
import { Assembly } from '../data/entities/assembly'
import { Part } from '../data/entities/part'
import { PartFlag } from '../data/entities/part-flag'
import { purgePartArtifacts } from './part-artifacts'
import { isWorkholding } from '@toolpath/plan'
import { bodyId } from '../routes/http'
import { cribEntries, parseCrib } from './crib-input'
import { machineProfiles } from './profiles'
import { isRefusal, refuse, type Refusal } from './refusal'
import { withdrawApproval } from './assembly-approvals'
import { findWorkspaceAssembly, findWorkspacePart } from './workspace-records'
import { recountWithCount, writeRecount } from './stock-bodies'
import { stockBodyParts, stockSizeRefusal, type StockSizeRefusal } from './stock-body-size'
import { partStandingsFor, runForPart, type AnalysisUnavailable } from './part-pipeline'
import {
  holdRevision,
  isRevisionOrdered,
  unsendForChange,
  unsendIfEmpty,
  unsendRevision,
} from './revision-holds'

/*
  An assembly's own facts and writes, as the server keeps them: its stage, approval, quantity and
  No quote, read for its parts' standings and changed under its revision's hold. The rules are
  `@toolpath/quoting`'s assembly-state (`docs/specs/assemblies.md`).
*/

/** Each part of the assembly as its rules read it, in its order on the revision. */
export const assemblyMembers = async (
  manager: EntityManager,
  assemblyId: string,
): Promise<Array<AssemblyMember>> => {
  const parts = await manager.find(Part, {
    where: { assemblyId },
    order: { position: 'ASC', createdAt: 'ASC' },
  })
  const standings = await partStandingsFor(parts, manager)
  return parts.map((part) => {
    const standing = standings.get(part.id)
    return {
      partId: part.id,
      state: standing?.state ?? { kind: 'gone' },
      plan: standing?.plan ?? 'not-requested',
      estimate: standing?.estimate ?? 'not-requested',
      count: countPerAssembly(part),
    }
  })
}

/**
 * The assembly moved on to Estimate as `moveForAssembly` says, its approval taken back: a part of it
 * priced without its times. Where its other parts refuse the move, or it is in Estimate already, it
 * stays where it is (`withdrawApproval`). In the caller's transaction, under its revision hold, after
 * the part's estimate is written.
 */
export const moveAssemblyToEstimate = async (
  manager: EntityManager,
  assemblyId: string,
): Promise<void> => {
  const assembly = await manager.findOneBy(Assembly, { id: assemblyId })
  if (!assembly) {
    return
  }
  const move = moveForAssembly(
    assembly.stage,
    await assemblyMembers(manager, assemblyId),
    'estimate',
  )
  if (move === null || move.kind === 'refused') {
    await withdrawApproval(manager, assemblyId)
    return
  }
  await manager.update(Assembly, { id: assemblyId }, { stage: 'estimate', completedAt: null })
}

/**
 * Whether the assembly's estimate can be approved as it stands: a part made, and every part made
 * priced from its inputs as they are. A part counted 0 needs no estimate.
 */
export const approvable = (members: ReadonlyArray<AssemblyMember>): boolean => {
  const made = members.filter((member) => member.count > 0)
  return made.length > 0 && made.every((member) => member.estimate === 'available')
}

/** Closed to editing, as its parts are: superseded, or ordered. */
const isAssemblyClosed = async (assembly: Assembly): Promise<boolean> =>
  assembly.revision.lockedAt !== null ||
  isRevisionOrdered((await getDb()).manager, assembly.revisionId)

/** Why an assembly write was refused, when "not found" would be the wrong thing to say. */
export type AssemblyFailure = 'not_found' | 'locked'

/**
 * Run a write on the workspace's assembly under its revision's hold, with the assembly as it stands
 * under it: refused `not_found` or `locked` as every part write is.
 */
export const writeAssembly = async <Result>(
  workspaceId: string,
  assemblyId: string,
  write: (manager: EntityManager, assembly: Assembly) => Promise<Result>,
): Promise<Result | AssemblyFailure> => {
  const found = await findWorkspaceAssembly(workspaceId, assemblyId)
  if (!found) {
    return 'not_found'
  }
  if (await isAssemblyClosed(found)) {
    return 'locked'
  }
  const db = await getDb()
  return db.transaction(async (manager): Promise<Result | AssemblyFailure> => {
    if ((await holdRevision(manager, found.revisionId)) !== 'open') {
      return 'locked'
    }
    const assembly = await manager.findOneBy(Assembly, { id: assemblyId })
    return assembly ? write(manager, assembly) : 'not_found'
  })
}

/** A stage move refused: why, said as the client's `moveForAssembly` says it. */
export interface StageRefusal {
  error: 'not_a_move'
  message: string
  status: 409
}

/**
 * Move the assembly to a stage, as `moveForAssembly` says a move goes — any stage, up or down, the
 * stage set and nothing else: what it needs reads beside it as pending, failed or available.
 * Nothing is sent. Refused as its parts' moves refuse, naming none. Out of Quote, whichever way,
 * the approval is taken back — what was approved is no longer offered — and a sent revision
 * unsent; into Quote with every estimate available is that approval (`setAssemblyApproval`),
 * never this. The stage it is in already is refused with why.
 */
export const setAssemblyStage = async (
  workspaceId: string,
  assemblyId: string,
  to: PartStage,
): Promise<true | AssemblyFailure | AnalysisUnavailable | StageRefusal> =>
  writeAssembly(workspaceId, assemblyId, async (manager, assembly) => {
    if (assembly.stage === to) {
      return {
        error: 'not_a_move',
        message: `This assembly is already in ${PART_STAGE_LABELS[to]}.`,
        status: 409,
      } satisfies StageRefusal
    }
    const move = moveForAssembly(assembly.stage, await assemblyMembers(manager, assemblyId), to)
    if (move?.kind === 'refused') {
      return { error: 'analysis_unavailable', message: move.reason, status: 409 }
    }
    await manager.update(Assembly, { id: assemblyId }, { stage: to })
    if (assembly.stage === 'quote') {
      await manager.update(Assembly, { id: assemblyId }, { completedAt: null })
      // Taking a stage back is itself the person's say: nothing to ask, the offer just moved.
      await unsendRevision(manager, assembly.revisionId)
    }
    return true as const
  })

/**
 * Approve the assembly's estimate, or take the approval back, in the caller's transaction under
 * its revision hold. Approving needs every made part's estimate of its inputs as they stand
 * (`plan_changed` otherwise), and every made part cut from a body of the file its stock body's
 * size (`stock_size_pending`, naming the part), and moves it to Quote; approving it again keeps
 * when it was first approved, as Accept all does (`completeParts`). Taking it back moves it out of
 * Quote to Estimate and unsends the revision.
 */
export const setApproval = async (
  manager: EntityManager,
  assembly: Assembly,
  approved: boolean,
): Promise<true | 'plan_changed' | StockSizeRefusal> => {
  if (!approved) {
    await withdrawApproval(manager, assembly.id)
    await unsendRevision(manager, assembly.revisionId)
    return true
  }
  if (!approvable(await assemblyMembers(manager, assembly.id))) {
    return 'plan_changed'
  }
  // Its own parts, and its shapes with no part, are what a part of it is cut from.
  const parts = await manager.find(Part, { where: { assemblyId: assembly.id } })
  const pending = stockSizeRefusal(parts, await stockBodyParts(parts, manager))
  if (pending) {
    return pending
  }
  await manager.update(
    Assembly,
    { id: assembly.id },
    { stage: 'quote', completedAt: assembly.completedAt ?? new Date() },
  )
  return true
}

/** Approve the workspace's assembly, or take its approval back (`setApproval`). */
export const setAssemblyApproval = async (
  workspaceId: string,
  assemblyId: string,
  approved: boolean,
): Promise<true | AssemblyFailure | 'plan_changed' | StockSizeRefusal> =>
  writeAssembly(workspaceId, assemblyId, (manager, assembly) =>
    setApproval(manager, assembly, approved),
  )

/**
 * A quantity of assemblies as stored: a whole number, at least 1 and at most
 * {@link MAX_ASSEMBLY_COUNT}, which the route refuses beyond.
 */
export const assemblyQuantityOf = (quantity: number): number =>
  Math.min(MAX_ASSEMBLY_COUNT, Math.max(1, Math.floor(quantity)))

/**
 * Set how many assemblies are quoted: a whole number, at least 1 and at most
 * {@link MAX_ASSEMBLY_COUNT}. Edited in Estimate only, as the rest of the estimate is.
 */
export const setAssemblyQuantity = async (
  workspaceId: string,
  assemblyId: string,
  quantity: number,
): Promise<true | AssemblyFailure | 'not_in_estimate'> =>
  writeAssembly(workspaceId, assemblyId, async (manager, assembly) => {
    if (assembly.stage !== 'estimate') {
      return 'not_in_estimate' as const
    }
    await manager.update(Assembly, { id: assemblyId }, { quantity: assemblyQuantityOf(quantity) })
    return true as const
  })

/**
 * Leave the assembly off the quote, or put it back on. Either way the offer changes, so a sent
 * revision is unsent; leaving it off clears its parts' flags, which are things to settle before
 * it goes out.
 */
export const setAssemblyNoQuote = async (
  workspaceId: string,
  assemblyId: string,
  noQuote: boolean,
): Promise<true | AssemblyFailure> =>
  writeAssembly(workspaceId, assemblyId, async (manager, assembly) => {
    await manager.update(Assembly, { id: assemblyId }, { noQuote })
    if (noQuote) {
      const parts = await manager.find(Part, { select: { id: true }, where: { assemblyId } })
      if (parts.length > 0) {
        await manager.delete(PartFlag, { partId: In(parts.map((part) => part.id)) })
      }
    }
    if (assembly.noQuote !== noQuote) {
      await unsendRevision(manager, assembly.revisionId)
    }
    return true as const
  })

/**
 * Why an assembly's defaults were refused: a machine or library not the workspace's, or a
 * workholding.
 */
const UNKNOWN_MACHINE = refuse('unknown_machine', 'That machine no longer exists.', 'machine')
const INVALID_WORKHOLDING = refuse('invalid_workholding', 'Choose how the setups are held.')
const MISSING_DEFAULTS = refuse(
  'missing_defaults',
  'Send the machine, the tool crib and the workholding, each null or none where not chosen.',
)

/**
 * Set what the setups made in the assembly's parts' plans start with, `{ machineProfileId,
 * toolCrib, workholding }`: a machine of the workspace's or null for none (`unknown_machine`); a
 * crib as a part's is checked (`parseCrib`: unchanged it stands, an entry naming a library deleted
 * or unknown is refused where it is new, a library named twice refused, none allowed); a
 * workholding of the Engine's or null for a vise (`invalid_workholding`). All three are sent, a
 * crib as a list (`missing_defaults`): one left out is never cleared. They are only what new setups
 * start with on the Plan page: no part is planned or fingerprinted from them, so nothing priced
 * moves and nothing is unsent. Under the revision's hold, as every assembly write is.
 */
export const setAssemblyDefaults = async (
  workspaceId: string,
  assemblyId: string,
  input: Record<string, unknown>,
): Promise<true | AssemblyFailure | Refusal> => {
  if (
    !('machineProfileId' in input) ||
    !('workholding' in input) ||
    !Array.isArray(input.toolCrib)
  ) {
    return MISSING_DEFAULTS
  }
  // Bounded before anything is looked up.
  const entries = cribEntries(input.toolCrib)
  if (isRefusal(entries)) {
    return entries
  }
  const { machineProfileId } = input
  const workholding =
    input.workholding === null || isWorkholding(input.workholding) ? input.workholding : undefined
  if (workholding === undefined) {
    return INVALID_WORKHOLDING
  }
  const machine = machineProfileId === null ? null : bodyId(machineProfileId)
  if (
    machineProfileId !== null &&
    !(machine && (await machineProfiles.find(workspaceId, machine)))
  ) {
    return UNKNOWN_MACHINE
  }
  return writeAssembly(workspaceId, assemblyId, async (manager, assembly) => {
    const toolCrib = await parseCrib(workspaceId, entries, {
      saved: assembly.toolCrib,
      unchanged: 'stands',
      repeats: 'refuse',
      empty: 'allow',
    })
    if (isRefusal(toolCrib)) {
      return toolCrib
    }
    await manager.update(
      Assembly,
      { id: assemblyId },
      { machineProfileId: machine, toolCrib, workholding },
    )
    return true as const
  })
}

/**
 * Rename the assembly: the name its line goes under on the quote once it is split, so part of what
 * a sent revision offers. Asked about first there (`would_unsend`), and unsent with `unsend`. The
 * approval stands: the name is not what was priced. The name it has already asks nothing.
 */
export const renameAssembly = async (
  workspaceId: string,
  assemblyId: string,
  name: string,
  unsend: boolean,
): Promise<true | AssemblyFailure | 'would_unsend'> =>
  writeAssembly(workspaceId, assemblyId, async (manager, assembly) => {
    if (assembly.name === name) {
      return true as const
    }
    const unsent = await unsendForChange(manager, assembly.revisionId, unsend)
    if (unsent !== true) {
      return unsent
    }
    await manager.update(Assembly, { id: assemblyId }, { name })
    return true as const
  })

/**
 * Delete the assembly with its parts and their estimates (its foreign keys cascade). It changes
 * what a sent revision offers, so it is asked about first (`would_unsend`) and unsent with
 * `unsend`; the last one off a revision leaves it unsent as the last part does (`unsendIfEmpty`).
 * The parts' stored artifacts go after the commit; nothing is deleted at Toolpath.
 */
export const deleteAssembly = async (
  workspaceId: string,
  assemblyId: string,
  unsend: boolean,
): Promise<true | AssemblyFailure | 'would_unsend'> => {
  const deleted = await writeAssembly(workspaceId, assemblyId, async (manager, assembly) => {
    const unsent = await unsendForChange(manager, assembly.revisionId, unsend)
    if (unsent !== true) {
      return unsent
    }
    const parts = await manager.find(Part, { select: { id: true }, where: { assemblyId } })
    await manager.delete(Assembly, { id: assemblyId })
    await unsendIfEmpty(manager, assembly.revisionId)
    return parts.map((part) => part.id)
  })
  if (!Array.isArray(deleted)) {
    return deleted
  }
  await purgePartArtifacts(workspaceId, deleted)
  return true
}

/** A count refused: not a whole number of 0 or more, or 0 for the last part made. */
export interface CountRefusal {
  error: 'invalid_count'
  message: string
  status: 400 | 409
}

/**
 * Set a part's count per assembly (`withCount`: the shape's own count follows the shape again).
 * 0 leaves the part not made, refused for the assembly's last part made (`countRefusal`). A count
 * changes what a sent revision offers, so it is asked about first (`would_unsend`) and unsent with
 * `unsend`. A part cut from a body of its file takes a copy of that body's shape per piece
 * (`stockBodiesTakenOf`), so its count moves that shape's part's count too: the assembly's parts
 * are recounted (`recountWithCount`), and 0 is refused only where no part would be left made. The
 * approval stands — the approved price follows the count — except for a part counted again from 0,
 * which is a part added (`countWithdrawsApproval`); each such part is then asked for the run its
 * inputs need. Each is decided from the parts as read under the hold, so two edits at once can't
 * both count a part again from 0.
 */
export const setPartCount = async (
  workspaceId: string,
  apiKey: string,
  partId: string,
  value: unknown,
  unsend: boolean,
): Promise<true | AssemblyFailure | CountRefusal | 'would_unsend'> => {
  const count = parseCountPerAssembly(value)
  if (typeof count === 'string') {
    return { error: 'invalid_count', message: count, status: 400 }
  }
  const part = await findWorkspacePart(workspaceId, partId)
  if (!part) {
    return 'not_found'
  }
  const written = await writeAssembly(workspaceId, part.assemblyId, async (manager) => {
    const parts = await manager.find(Part, {
      where: { assemblyId: part.assemblyId },
      order: { position: 'ASC', createdAt: 'ASC' },
    })
    const current = parts.find((each) => each.id === partId)
    if (!current) {
      return 'not_found' as const
    }
    const counts = recountWithCount(parts, partId, count)
    const refused = countRefusal(
      counts.map((each) => ({
        partId: each.part.id,
        count: each.after,
        unmarked: each.part.unmarked,
      })),
      partId,
      count,
    )
    if (refused) {
      return { error: 'invalid_count', message: refused, status: 409 } satisfies CountRefusal
    }
    if (countPerAssembly(current) === count) {
      return true as const
    }
    const unsent = await unsendForChange(manager, current.revisionId, unsend)
    if (unsent !== true) {
      return unsent
    }
    await manager.update(Part, { id: partId }, withCount(current, count))
    const made = await writeRecount(manager, counts)
    if (made.length > 0) {
      await withdrawApproval(manager, part.assemblyId)
    }
    return made
  })
  if (!Array.isArray(written)) {
    return written
  }
  for (const id of written) {
    const after = await findWorkspacePart(workspaceId, id)
    if (after) {
      await runForPart(workspaceId, apiKey, after)
    }
  }
  return true
}

/**
 * After a part is deleted, in the same transaction: an assembly with no part left goes with it;
 * otherwise what was approved is no longer what is offered, and its approval is taken back.
 */
export const afterPartDeleted = async (
  manager: EntityManager,
  assemblyId: string,
): Promise<void> => {
  const left = await manager.count(Part, { where: { assemblyId } })
  if (left === 0) {
    await manager.delete(Assembly, { id: assemblyId })
  } else {
    await withdrawApproval(manager, assemblyId)
  }
}
