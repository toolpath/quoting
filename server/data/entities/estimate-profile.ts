import {
  BaseEntity,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm'
import { DEFAULT_PROFILE_DELIVERIES, type ProfileDeliveries } from '../../../src/quotes/offer'
import type { ProfileLineItem } from '../../../src/estimate/profile-line-items'

/**
 * How a quote is priced: the shop's commercial policy, held once and shared by the quotes that use
 * it, and the email template they are sent with.
 *
 * What an hour of machining is worth, what a setup costs, what every part carries once whatever
 * its quantity. Changing a rate here re-prices every quote on it rather than every quote being a separate
 * promise nobody remembers to update. What the stock costs is the material's, and what money it is
 * all in is the workspace's.
 *
 * Money is `numeric` — a rate of 137.50 stored as a float is not 137.50 — and comes back from the
 * driver as a string, which the summary parses.
 */
@Entity('estimate_profiles')
@Index('IX_estimate_profiles_workspace_name', ['workspaceId', 'name'])
export class EstimateProfile extends BaseEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string

  @Column({ type: 'uuid' })
  workspaceId!: string

  @Column({ type: 'varchar' })
  name!: string

  /** The shop rate every duration line is charged at unless the line overrides it. */
  @Column({ type: 'numeric', precision: 12, scale: 2, default: 150 })
  machiningRatePerHour!: string

  @Column({ type: 'numeric', precision: 6, scale: 3, default: 1 })
  feedOverride!: string

  /** A part's NRE: charged once per part, whatever the quantity (D-4). */
  @Column({ type: 'numeric', precision: 12, scale: 2, default: 0 })
  nre!: string

  /** Charged once per setup however many parts are made, which is what makes a run cheaper each. */
  @Column({ type: 'numeric', precision: 12, scale: 2, default: 150 })
  setupCost!: string

  /** The email template its quotes are sent with, or null for the workspace's default. */
  @Column({ type: 'uuid', nullable: true })
  templateId!: string | null

  /**
   * Its delivery options and whether new quotes start with them. Copied onto a part when its offer
   * is first saved; read live until then, and for what blue and "clear to reset" compare against.
   */
  @Column({
    type: 'jsonb',
    default: () => `'${JSON.stringify(DEFAULT_PROFILE_DELIVERIES)}'::jsonb`,
  })
  deliveries!: ProfileDeliveries

  @Column({ type: 'jsonb', default: () => `'[]'::jsonb` })
  defaultLineItems!: Array<ProfileLineItem>

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date
}
