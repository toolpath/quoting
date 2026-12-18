import type { EntityManager } from 'typeorm'
import { Part } from '../data/entities/part'
import { withdrawApproval } from './assembly-approvals'
import { partFingerprint } from './plan-hash'
import { unsendRevision } from './revision-holds'

/** A part of one more shape of a file, beside the part the file was uploaded as. */
export interface ShapePart {
  name: string
  enginePartId: string
  bodyIndex: number
  shapeIndex: number
  shapeCount: number
  /** The assembly's shape it is made of, as stored (`writeShapes`). */
  shapeId: string | null
  /** What its first analysis and plan are sent under: it is held for them from the start. */
  hold: string
}

/**
 * Add the parts of a file's further shapes right after the part it was uploaded as (or at `after`,
 * the place of the part they go after), in order, on its revision and in its assembly: with its
 * inputs but `stock` (the caller's choice for another body) and its source file, each held for its
 * first analysis and plan (`sending`) and recorded as asked for its inputs (`runFingerprint`) — so
 * a send lost is a failed run a save does not send again. The parts after it move down to make
 * room. In the caller's transaction, under its revision hold; the revision is unsent, and the
 * assembly's approval taken back, as adding a part does.
 */
export const insertShapeParts = async (
  manager: EntityManager,
  part: Part,
  shapes: ReadonlyArray<ShapePart>,
  stock: Pick<Part, 'stockProfileId' | 'machiningStock'>,
  after: number = part.position,
): Promise<Array<Part>> => {
  if (shapes.length === 0) {
    return []
  }
  await manager
    .createQueryBuilder()
    .update(Part)
    .set({ position: () => `"position" + ${shapes.length}` })
    .where('"revisionId" = :revisionId AND "position" > :position', {
      revisionId: part.revisionId,
      position: after,
    })
    .execute()
  const added = await manager.save(
    shapes.map((shape, offset) =>
      manager.create(Part, {
        revisionId: part.revisionId,
        name: shape.name,
        material: part.material,
        finish: part.finish,
        materialId: part.materialId,
        machineProfileId: part.machineProfileId,
        estimateProfileId: part.estimateProfileId,
        // Started from the same process as the upload row it is a body of.
        processId: part.processId,
        toolCrib: part.toolCrib,
        stockProfileId: stock.stockProfileId,
        machiningStock: stock.machiningStock,
        dfmRuleSetIds: part.dfmRuleSetIds,
        assemblyId: part.assemblyId,
        engineFileId: part.engineFileId,
        enginePartId: shape.enginePartId,
        bodyIndex: shape.bodyIndex,
        shapeIndex: shape.shapeIndex,
        shapeCount: shape.shapeCount,
        shapeId: shape.shapeId,
        pipeline: 'sending',
        pipelineJobId: shape.hold,
        pipelineMoves: 1,
        // Asked for as a part stating nothing is planned: with the upload's machine and crib.
        runFingerprint: partFingerprint(
          {
            materialId: part.materialId,
            machineProfileId: part.machineProfileId,
            toolCrib: part.toolCrib,
            machiningStock: stock.machiningStock,
          },
          null,
        ),
        sourceFilename: part.sourceFilename,
        position: after + 1 + offset,
      }),
    ),
  )
  await withdrawApproval(manager, part.assemblyId)
  await unsendRevision(manager, part.revisionId)
  return added
}
