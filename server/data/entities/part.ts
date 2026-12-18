import {
  BaseEntity,
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm'
import type { DirectionColor, RowColor } from '../../../src/common/direction-colors'
import type { PlanDirection } from '@toolpath/plan'
import type { PlanStock, ToolCrib } from '@toolpath/quoting/inputs'
import type { PartPipeline } from '@toolpath/quoting'
import { Assembly } from './assembly'
import { AssemblyShape } from './assembly-shape'
import { QuoteRevision } from './quote-revision'

/**
 * One part on a revision of a quote: the workpiece, its material and finish, and its bounding
 * size, alongside the identifiers Toolpath gave the CAD file it was uploaded from.
 *
 * A part belongs to a revision, not to the quote. Revising a quote copies its parts forward, so
 * the locked revision keeps the parts it was priced with rather than sharing rows that would
 * change underneath it.
 *
 * A part is one distinct shape of its assembly — the file it was uploaded in — whose stage is set
 * only by a move; whether the part has what the stage needs — a plan, an estimate for its inputs as
 * they stand — is a consequence of the data (`@toolpath/quoting`, artifact-state) rather than a
 * second copy of it that can drift.
 */
@Entity({ name: 'parts' })
@Check('CHK_parts_count_override', '"countOverride" >= 0')
@Check('CHK_parts_shape_count', '"shapeCount" >= 0')
@Check(
  'CHK_parts_stock_body',
  `"machiningStock"->>'mode' IS DISTINCT FROM 'body' OR ("machiningStock" ? 'bodyIndex' AND jsonb_typeof("machiningStock"->'bodyIndex') = 'number' AND ("machiningStock"->>'bodyIndex')::integer >= 0 AND ("machiningStock"->'shapeIndex' IS NULL OR jsonb_typeof("machiningStock"->'shapeIndex') = 'null' OR (jsonb_typeof("machiningStock"->'shapeIndex') = 'number' AND ("machiningStock"->>'shapeIndex')::integer >= 0)))`,
)
@Check('CHK_parts_stock_bodies_taken', '"stockBodiesTaken" >= 0')
export class Part extends BaseEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string

  @Index()
  @Column({ type: 'uuid' })
  revisionId!: string

  @ManyToOne(() => QuoteRevision, (revision) => revision.parts, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'revisionId' })
  revision!: QuoteRevision

  /**
   * The uploaded file the part is one shape of, whose stage, approval, quantity and No quote are
   * the part's too (`docs/specs/assemblies.md`).
   */
  @Index('IDX_parts_assembly')
  @Column({ type: 'uuid' })
  assemblyId!: string

  @ManyToOne(() => Assembly, (assembly) => assembly.parts, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'assemblyId', foreignKeyConstraintName: 'FK_parts_assembly' })
  assembly!: Assembly

  @Column({ type: 'varchar' })
  name!: string

  @Column({ type: 'varchar', nullable: true })
  material!: string | null

  /**
   * What this part is quoted with: the material it is cut from, the machine it runs on, and its tool
   * crib — the tool libraries its tools come from. Chosen when the file is
   * uploaded, changeable from the estimate's cog.
   *
   * The material and machine are nullable, and `ON DELETE SET NULL`, so deleting one does not take
   * the parts quoted with it: a part without a material plans as the kernel's default and prices its
   * stock at nothing; one without a machine takes the default tool change time. Plain ids rather
   * than relations: parts are read in bulk, and the few readers that need the rows load them.
   *
   * The machine and crib are written at upload, and planned from only where the part's draft states
   * no setup (`planInputsOf` in `@toolpath/quoting/pipeline`), or was saved before setups had their
   * own (`plannedDraft` in `server/lib/plan-hash.ts`): a draft's setups each name their own.
   */
  @Column({ type: 'uuid', nullable: true })
  materialId!: string | null

  @Column({ type: 'uuid', nullable: true })
  machineProfileId!: string | null

  /**
   * The estimate profile the part is priced at in place of its revision's (`partsPricing`); null
   * follows the revision's. `ON DELETE SET NULL`, so deleting it returns the part to its revision's
   * profile, as deleting the revision's returns the revision to the built-in rates. Not a planning
   * input, and never the template: the revision's profile picks that.
   */
  @Column({ type: 'uuid', nullable: true })
  estimateProfileId!: string | null

  /**
   * The process the part was started with: provenance only. Its settings were copied onto the part,
   * which is never planned or fingerprinted from it. `ON DELETE SET NULL`.
   */
  @Column({ type: 'uuid', nullable: true })
  processId!: string | null

  @Column({ type: 'jsonb', default: () => "'[]'" })
  toolCrib!: ToolCrib

  @Column({ type: 'uuid', nullable: true })
  stockProfileId!: string | null

  /**
   * Machining input snapshot, one mode: a policy, whose resolved blank also determines material
   * pricing, or the body of the part's file it is cut from (`BodyStock`, never the part's own
   * body), with the shape that body is — its material priced as a block the size of the assembly's
   * part of that shape (`stockBodySizeOf`). What is planned from is `effectiveStock` of it.
   */
  @Column({ type: 'jsonb', nullable: true })
  machiningStock!: PlanStock | null

  /**
   * The DFM rule sets the part is checked against, chosen in Plan Part, sorted; none is every set
   * (`partRules`). Not keys: a deleted set is passed over, and a part whose sets are all gone is
   * checked against every set. Not a planning input — it changes no fingerprint.
   */
  @Column({ type: 'uuid', array: true, default: () => "'{}'" })
  dfmRuleSetIds!: Array<string>

  /** Optimistic concurrency for stock edits from another tab. */
  @Column({ type: 'integer', default: 0 })
  stockVersion!: number

  /** A secondary operation, shown under the material — anodize, powder coat, and so on. */
  @Column({ type: 'varchar', nullable: true })
  finish!: string | null

  /**
   * Bounding-box size in millimetres — the Engine's own unit, and the app's canonical. Stored as
   * three numerics rather than one formatted string so the unit toggle is a rendering change and not
   * a migration. `numeric` is read back as a string by the driver; {@link Part} consumers parse it.
   */
  @Column({ type: 'numeric', precision: 10, scale: 3, nullable: true })
  length!: string | null

  @Column({ type: 'numeric', precision: 10, scale: 3, nullable: true })
  width!: string | null

  @Column({ type: 'numeric', precision: 10, scale: 3, nullable: true })
  height!: string | null

  /**
   * The part as the Toolpath API knows it — what `POST /v1/parts` returned when the CAD file was
   * uploaded, or `POST /v1/files/{id}/parts` made of a body of its file once the file was read — and
   * the analysis job `PATCH /v1/parts/{id}` queued for it. Held so this app can ask
   * Toolpath about the part later: the geometry, the recognized features, the analysis result.
   *
   * Null on a part created before the upload path existed. Copied forward when a
   * quote is revised: the new revision's parts are the same CAD files, so they are the same
   * Toolpath parts.
   */
  @Column({ type: 'uuid', nullable: true })
  enginePartId!: string | null

  @Column({ type: 'uuid', nullable: true })
  analysisJobId!: string | null

  /**
   * The file the part was uploaded as (`POST /v1/files`), read for its solid bodies before any of
   * them is a part at Toolpath: while it is read (`inspecting`) the part has no
   * {@link Part.enginePartId}. Null on a part uploaded before files.
   */
  @Column({ type: 'uuid', nullable: true })
  engineFileId!: string | null

  /** The body of the file the Toolpath part was made from: its shape's first. */
  @Column({ type: 'integer', nullable: true })
  bodyIndex!: number | null

  /** Which of the file's distinct shapes the part is, from 0, in the order of their first bodies. */
  @Column({ type: 'integer', nullable: true })
  shapeIndex!: number | null

  /**
   * The assembly's shape the part is made of, as stored when the file was read; null for a part
   * whose shape is not stored. A shape deleted leaves the part.
   */
  @Index('IDX_parts_shape')
  @Column({ type: 'uuid', nullable: true })
  shapeId!: string | null

  @ManyToOne(() => AssemblyShape, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'shapeId', foreignKeyConstraintName: 'FK_parts_shape' })
  shape!: AssemblyShape | null

  /**
   * How many of the file's bodies are the part's shape: one for a body with no copies, or a part
   * uploaded before files. Its count per assembly, less its bodies used as stock, unless the shop's
   * {@link Part.countOverride}.
   */
  @Column({ type: 'integer', default: 1 })
  shapeCount!: number

  /**
   * How many of the shape's copies are stock for parts of the assembly (their `BodyStock`):
   * one per piece of each part cut from a body of the shape, never more than `shapeCount`. Stock
   * only, they come off its default count (`countPerAssembly`). Worked out again
   * (`stockBodiesTakenOf`) whenever a stock body of the assembly is chosen or cleared, a part is
   * deleted, or a count is set.
   */
  @Column({ type: 'integer', default: 0 })
  stockBodiesTaken!: number

  /**
   * The shop's count per assembly in place of the shape's, or null to follow it
   * (`countPerAssembly`). 0 is a part not made: not priced, ordered or sent to Toolpath.
   */
  @Column({ type: 'integer', nullable: true })
  countOverride!: number | null

  /**
   * Not marked a part by the shop: a body of its file, counted 0 (`countPerAssembly`) and so not
   * priced, ordered or sent to Toolpath until it is marked again. Only the upload's row of a file
   * whose shape 0 is not marked, or a part unmarked, is (`docs/specs/assemblies.md`, Lifecycle):
   * another shape not marked has no part. Its inputs and plan are kept for when it is marked.
   */
  @Column({ type: 'boolean', default: false })
  unmarked!: boolean

  /**
   * The job that plans and calculates this part's toolpaths, which is where machining times come
   * from. Separate from {@link Part.analysisJobId}: that one is the analysis behind the viewer and
   * the feature list, and a single column could not say which job an id belonged to.
   */
  @Column({ type: 'uuid', nullable: true })
  planJobId!: string | null

  /**
   * The analysis adding directions to the part (`requestDirections`), or null when none is running.
   * Beside the pipeline rather than in it: it adds features a plan can be stated with, and changes
   * no times, so the part is priced as it was while it runs. Cleared once Toolpath says it ended.
   */
  @Column({ type: 'uuid', nullable: true })
  directionsJobId!: string | null

  /**
   * The directions that analysis was asked for, held until it ends: every send is metered, and the
   * report does not list a direction until the job adds it, so a repeat ask meanwhile would send
   * it again. Cleared with the job it belongs to.
   */
  @Column({ type: 'jsonb', nullable: true })
  directionsAsked!: Array<PlanDirection> | null

  /**
   * How many directions analyses have ended for the part: its report changed each time. A page reads
   * the report again when it moves, even one that never saw the analysis pending.
   */
  @Column({ type: 'integer', default: 0 })
  directionsVersion!: number

  /**
   * The colours releases before {@link rowColors} picked for the part's directions. Read only, as
   * a fallback (`rowColorsOf`), and copied with the part: no longer written by this release, while
   * pods of an earlier one still write it during a rolling deploy. Awaits removal by the migration
   * that contracts the old columns, with `part_plan_drafts.setups` and `additionalDirections`
   * (`docs/design-patterns.md`, expand-then-contract).
   */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  directionColors!: Array<DirectionColor>

  /**
   * The colours picked for the part's setup and frame rows (`RowColor`: a setup's id, or a frame's,
   * and its colour), at most `MAX_DIRECTION_COLORS`. The part's, not the plan's: saved as picked,
   * changing no fingerprint, copied with the part.
   */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  rowColors!: Array<RowColor>

  /**
   * The plan those times are read from. Plans are addressed by their own id in the Engine API and
   * a part may have several, so which one this estimate is quoting from is recorded rather than
   * guessed at.
   */
  @Column({ type: 'uuid', nullable: true })
  planId!: string | null

  /**
   * The fingerprint of the inputs the part's last run was asked for (`fingerprintOf`), written as
   * the job is recorded and kept through its failure: compared with the inputs as they stand, it
   * says whether that run is theirs. The baseline the run lands is stamped with it.
   */
  @Column({ type: 'varchar', nullable: true })
  runFingerprint!: string | null

  /**
   * Where the part stands at Toolpath: the job it is waiting on, or how its last one ended. Moved
   * only by `server/lib/part-pipeline.ts`, and only from the job it names — so an old job's answer
   * can never move a part that has since been sent again.
   */
  @Column({ type: 'varchar', default: 'analyzing' })
  pipeline!: PartPipeline

  /** The job {@link Part.pipeline} is waiting on, or null when it is waiting on nothing. */
  @Column({ type: 'uuid', nullable: true })
  pipelineJobId!: string | null

  /**
   * The pipeline job whose plan Toolpath has built but not yet timed, so the Plan page can show its
   * setups while their times are on the way; a display hint, never provenance. Cleared with every
   * move of the pipeline, and read beside {@link Part.pipelineJobId}: only the job being waited on
   * counts.
   */
  @Column({ type: 'uuid', nullable: true })
  plannedJobId!: string | null

  /** Toolpath's words for the last failure, or null. */
  @Column({ type: 'varchar', nullable: true })
  pipelineError!: string | null

  /** When the pipeline last moved: what the quote's stream compares to tell a part has news. */
  @Column({ type: 'timestamptz', default: () => 'now()' })
  pipelineChangedAt!: Date

  /**
   * How many times this release has moved the pipeline since the release before did, if ever: what
   * tells the two apart while pods of both run (`PlanHierarchyRollout1797436000000`), and read only
   * there. Every move counts one (`movePipeline`) and every insert states 1: an update of
   * {@link pipeline} or {@link pipelineJobId} that counts none, by hand too, is taken for the older
   * release's, and passed over on a part whose saved plan that release can't read.
   */
  @Column({ type: 'integer', default: 0 })
  pipelineMoves!: number

  /** The uploaded file's own name, kept so a person can tell which file a part came from. */
  @Column({ type: 'varchar', nullable: true })
  sourceFilename!: string | null

  /** Where the part sits in the revision's list; ties are broken by `createdAt`. */
  @Column({ type: 'integer', default: 0 })
  position!: number

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date
}
