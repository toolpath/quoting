import {
  BaseEntity,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  OneToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm'
import { Part } from './part'
import type { PartDfm } from '../../../src/common/dfm-flags'
import type { ProfileLineItem } from '../../../src/estimate/profile-line-items'
import type { PartOffer } from '../../../src/quotes/offer'

/**
 * One part's estimate: the edits made to it, and a copy of what the analysis last said.
 *
 * **Only the edits are the record.** `patches` and `userLines` are keyed by the stable
 * `sourceKey` of the line they change, never by its position, so re-planning a part replaces
 * every baseline line while a machinist's correction to one operation's time survives. That is
 * the whole reason the baseline is not merged into the edits when it is stored.
 *
 * `baseline` is a cache of the Toolpath response, not a source of truth. It is here so the table
 * renders without a round trip on every visit and keeps working while the API is unreachable;
 * refreshing it re-reads Toolpath and throws this copy away.
 */
@Entity({ name: 'part_estimates' })
export class PartEstimate extends BaseEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string

  /** One estimate per part, which is why this is unique rather than merely indexed. */
  @Index({ unique: true })
  @Column({ type: 'uuid' })
  partId!: string

  @OneToOne(() => Part, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'partId' })
  part!: Part

  /** `sourceKey` → the fields a person overrode on that line. */
  @Column({ type: 'jsonb', default: () => `'{}'::jsonb` })
  patches!: Record<string, unknown>

  /** Null follows the resolved estimate profile. */
  @Column({ type: 'numeric', precision: 6, scale: 3, nullable: true })
  feedOverride!: string | null

  /** Lines added by hand, which have no baseline behind them. */
  @Column({ type: 'jsonb', default: () => `'[]'::jsonb` })
  userLines!: Array<unknown>

  /** The selected profile's Each Part rows as applied to this estimate. */
  @Column({ type: 'jsonb', default: () => `'[]'::jsonb` })
  defaultLineItems!: Array<ProfileLineItem>

  /**
   * The last `GET /v1/plans/{planId}/machining-time` response, as it arrived. Null until the
   * part's toolpaths have been calculated. A cache: safe to drop, refetched on demand.
   */
  @Column({ type: 'jsonb', nullable: true })
  baseline!: Record<string, unknown> | null

  @Column({ type: 'timestamptz', nullable: true })
  baselineFetchedAt!: Date | null

  /**
   * The part's DFM flags as last checked — when its times landed, its material changed, or it was
   * rechecked — against the shop's rules then. Null for a part never checked.
   */
  @Column({ type: 'jsonb', nullable: true })
  dfm!: PartDfm | null

  /**
   * The part's options: its quantities, deliveries and the pairs it offers
   * (`docs/specs/quote-options.md`). Null until first saved: the part then reads its starting
   * offer, computed from its profile and pieces, so no read ever writes one.
   */
  @Column({ type: 'jsonb', nullable: true })
  offer!: PartOffer | null

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date
}
