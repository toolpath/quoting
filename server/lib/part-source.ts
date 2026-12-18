import { PartArtifact } from '../data/entities/part-artifact'
import { Part } from '../data/entities/part'
import { findWorkspacePart } from './workspace-records'
import { readPartArtifact } from './part-artifacts'

/**
 * The bytes of a part's uploaded CAD file: its own copy, or for a revision copy the upload's (same
 * `enginePartId` in the workspace). `no_copy` when none was stored; storing at upload is
 * best-effort.
 */
export const readPartSource = async (
  workspaceId: string,
  partId: string,
): Promise<ArrayBuffer | 'not_found' | 'no_copy'> => {
  const part = await findWorkspacePart(workspaceId, partId)
  if (!part) {
    return 'not_found'
  }
  // A part without a Toolpath part matches only itself: `enginePartId = NULL` is never true.
  const artifact = await PartArtifact.createQueryBuilder('artifact')
    .innerJoin(Part, 'part', 'part.id = artifact.partId')
    .innerJoin('part.revision', 'revision')
    .innerJoin('revision.quote', 'quote')
    .where('artifact.kind = :kind', { kind: 'source' })
    .andWhere('quote.workspaceId = :workspaceId', { workspaceId })
    .andWhere('(part.id = :partId OR part.enginePartId = :enginePartId)', {
      partId,
      enginePartId: part.enginePartId,
    })
    .getOne()
  const stored = artifact ? await readPartArtifact(artifact.partId, 'source') : null
  return stored?.body ?? 'no_copy'
}
