import { In, type EntityManager } from 'typeorm'
import { withdrawnApproval, type AssemblyApproval } from '@toolpath/quoting'
import { getDb } from '../data/db'
import { Assembly } from '../data/entities/assembly'

/*
  An assembly's stage and approval as its parts' standings read them, and taking the approval back.
  Below the assembly writes, which read the parts' standings in turn.
*/

/** What a part's standing reads of its assembly when the assembly is not found. */
export const NO_ASSEMBLY: AssemblyApproval = { stage: 'setup', approved: false }

/** An assembly's stage and approval, as the part rules read them. */
export const approvalOf = (
  assembly: Pick<Assembly, 'stage' | 'completedAt'>,
): AssemblyApproval => ({
  stage: assembly.stage,
  approved: assembly.completedAt !== null,
})

/** The assemblies' stages and approvals, by id, in one query. */
export const assemblyApprovals = async (
  assemblyIds: Iterable<string>,
  manager?: EntityManager,
): Promise<Map<string, AssemblyApproval>> => {
  const ids = [...new Set(assemblyIds)]
  if (ids.length === 0) {
    return new Map()
  }
  const options = {
    select: { id: true, stage: true, completedAt: true },
    where: { id: In(ids) },
  }
  await getDb()
  const rows = manager ? await manager.find(Assembly, options) : await Assembly.find(options)
  return new Map(rows.map((row) => [row.id, approvalOf(row)]))
}

/**
 * Take the assembly's approval back (`withdrawnApproval`): what was approved is no longer what is
 * offered. In Quote it goes back to Estimate; in any other stage it stays. In the caller's
 * transaction, under its revision hold.
 */
export const withdrawApproval = async (
  manager: EntityManager,
  assemblyId: string,
): Promise<void> => {
  const assembly = await manager.findOneBy(Assembly, { id: assemblyId })
  if (!assembly) {
    return
  }
  const { stage } = withdrawnApproval(assembly)
  await manager.update(Assembly, { id: assemblyId }, { stage, completedAt: null })
}
