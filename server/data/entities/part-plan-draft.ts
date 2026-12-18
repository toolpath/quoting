import {
  BaseEntity,
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  OneToOne,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm'
import type { DraftPlan, HoleThread, PlanDirection } from '@toolpath/plan'
import type { HoleSplit } from '../../../src/common/hole-splits'
import { Part } from './part'

/** A plan as stored: stamped with the row's `version` it was saved at (`stampedPlan`). */
export type StoredDraftPlan = DraftPlan & { version: number }

/**
 * A part's plan as somebody has edited it, before it is sent to Toolpath: the setups it states, in
 * order. A row exists once somebody has saved the plan; until then the draft is empty. It goes
 * with its part, and a new revision copies it. Whether it has been planned from is read by
 * comparing fingerprints (`partFingerprint` in `server/lib/plan-hash.ts`), never stored here.
 *
 * Named apart from the plan-mode prototype's `part_plans`, which some development databases hold.
 */
@Entity({ name: 'part_plan_drafts' })
export class PartPlanDraft extends BaseEntity {
  /** One draft per part: the part is the key. */
  @PrimaryColumn({ type: 'uuid' })
  partId!: string

  @OneToOne(() => Part, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'partId' })
  part!: Part

  /**
   * The plan: its setups, each with its features and the directions they are cut from, in machining
   * order, and whether Toolpath may add setups (`DraftPlan`), stamped with the {@link version} it
   * was saved at. Null for a draft saved before it, read from {@link setups} (`upgradeDraft`), as is
   * one whose stamp a save by an earlier release has since passed (`currentPlan`): either is written
   * here on its next save.
   */
  @Column({ type: 'jsonb', nullable: true })
  plan!: StoredDraftPlan | null

  /**
   * The draft as saved before `plan`: setups as a tree of folders, read only to upgrade it. No
   * longer written once `plan` is; a new row holds none.
   */
  @Column({ type: 'jsonb' })
  setups!: Array<unknown>

  /** The kernel whose tags the pins name; null until something is pinned. */
  @Column({ type: 'varchar', nullable: true })
  kernelVersion!: string | null

  /**
   * How many times it has been saved. A save names the version it edits, and one made from an older
   * copy is refused: only saves move it, so the server's own writes never make a save stale.
   */
  @Column({ type: 'integer', default: 0 })
  version!: number

  /** Faces already at their final surface, as indices into the part report's regions, sorted. */
  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  doneRegions!: Array<number>

  /**
   * The kernel version of the part report {@link doneRegions} were marked on — whose numbering they
   * are — or null with none marked.
   */
  @Column({ type: 'varchar', nullable: true })
  doneKernelVersion!: string | null

  /**
   * The directions Toolpath could add setups in after the stated ones, as saved before `plan`: null
   * for any, `[]` for none. Read only to upgrade a draft (`upgradeDraft`); no longer written.
   */
  @Column({ type: 'jsonb', nullable: true })
  additionalDirections!: Array<PlanDirection> | null

  /** Threads stated on holes, by region; none, every hole as its model draws it. */
  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  threads!: Array<HoleThread>

  /** Holes taken out of their group by hand: the Plan page's grouping only, never sent. */
  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  holeSplits!: Array<HoleSplit>

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date

  /** When it was last changed — what the page reads as "edited". */
  @UpdateDateColumn({ type: 'timestamptz' })
  editedAt!: Date
}
