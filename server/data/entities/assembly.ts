import {
  BaseEntity,
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
} from 'typeorm'
import type { Workholding } from '@toolpath/plan'
import type { PartStage } from '@toolpath/quoting'
import type { ToolCrib } from '@toolpath/quoting/inputs'
import type { DeliveryMode } from '../../../src/quotes/offer'
import { PART_STAGE_COLUMN } from '../part-stage-column'
import type { Part } from './part'
import { QuoteRevision } from './quote-revision'

/**
 * One uploaded file on a revision, and the parts made of its distinct shapes
 * (`docs/specs/assemblies.md`). The stage, the approval, the quantity and No quote are the
 * assembly's: its parts move, are approved and are quoted together, read by `@toolpath/quoting`'s
 * assembly rules. A part uploaded before files is an assembly of one, with the part's id.
 */
@Entity({ name: 'assemblies' })
@Index('IDX_assemblies_revision_file', ['revisionId', 'engineFileId'], {
  unique: true,
  where: '"engineFileId" IS NOT NULL',
})
@Check('CHK_assemblies_quantity', '"quantity" > 0')
@Check('CHK_assemblies_delivery_mode', `"deliveryMode" IN ('assembly', 'parts')`)
export class Assembly extends BaseEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string

  @Index('IDX_assemblies_revision')
  @Column({ type: 'uuid' })
  revisionId!: string

  @ManyToOne(() => QuoteRevision, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'revisionId', foreignKeyConstraintName: 'FK_assemblies_revision' })
  revision!: QuoteRevision

  /** The file's name, as the upload's part is first named. */
  @Column({ type: 'varchar' })
  name!: string

  @Column({ type: 'varchar', nullable: true })
  sourceFilename!: string | null

  /** The Toolpath file its parts were made of; null for a part uploaded before files. */
  @Column({ type: 'uuid', nullable: true })
  engineFileId!: string | null

  /**
   * Where the assembly is in its quote — Plan Part, Review Plan, Estimate or Quote — set only by a
   * move (`moveForAssembly`) or an Apply. Read through `PART_STAGE_COLUMN`.
   */
  @Column({ type: 'varchar', default: 'setup', transformer: PART_STAGE_COLUMN })
  stage!: PartStage

  /** When its estimate was approved, or null: one approval for every part of it. */
  @Column({ type: 'timestamptz', nullable: true })
  completedAt!: Date | null

  /** How many assemblies are quoted. A part's pieces are this times its count (`piecesOf`). */
  @Column({ type: 'integer', default: 1 })
  quantity!: number

  /** Left off the quote: not priced, not counted toward its status, not on the document. */
  @Column({ type: 'boolean', default: false })
  noQuote!: boolean

  /**
   * Where its deliveries are set on the quote page: once for every part, or on each part (D-30).
   * Null while nobody has been asked, which behaves as 'assembly'.
   */
  @Column({ type: 'varchar', nullable: true })
  deliveryMode!: DeliveryMode | null

  /**
   * What the setups made in its parts' plans start with: the machine (`ON DELETE SET
   * NULL`, null for none), the tool crib and the workholding (null for the Engine's default in a
   * vise). Set from the file's machine and crib at upload, and on the Plan page. Only the values the
   * page gives new setups (`DraftDefaults`): nothing on the server plans or fingerprints
   * from them.
   */
  @Column({ type: 'uuid', nullable: true })
  machineProfileId!: string | null

  @Column({ type: 'jsonb', default: () => "'[]'" })
  toolCrib!: ToolCrib

  @Column({ type: 'varchar', nullable: true })
  workholding!: Workholding | null

  /** Its first part's place on the revision when it was made. */
  @Column({ type: 'integer', default: 0 })
  position!: number

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date

  @OneToMany('Part', (part: Part) => part.assembly)
  parts!: Array<Part>
}
