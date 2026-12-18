import { getDb } from '../data/db'
import { Assembly } from '../data/entities/assembly'
import { Part } from '../data/entities/part'

/**
 * The part, its revision's lock state, its assembly, and the workspace that owns it — in one query.
 *
 * Exported because every route that touches a part needs the same scoping, and a second copy of
 * this join is a second chance to forget the workspace.
 */
export const findWorkspacePart = async (
  workspaceId: string,
  partId: string,
): Promise<Part | null> => {
  await getDb()
  return Part.createQueryBuilder('part')
    .innerJoinAndSelect('part.revision', 'revision')
    .innerJoinAndSelect('part.assembly', 'assembly')
    .innerJoin('revision.quote', 'quote')
    .where('part.id = :partId', { partId })
    .andWhere('quote.workspaceId = :workspaceId', { workspaceId })
    .getOne()
}

/** The assembly, if it is the workspace's, with its revision. */
export const findWorkspaceAssembly = async (
  workspaceId: string,
  assemblyId: string,
): Promise<Assembly | null> => {
  await getDb()
  return Assembly.createQueryBuilder('assembly')
    .innerJoinAndSelect('assembly.revision', 'revision')
    .innerJoin('revision.quote', 'quote')
    .where('assembly.id = :assemblyId', { assemblyId })
    .andWhere('quote.workspaceId = :workspaceId', { workspaceId })
    .getOne()
}
