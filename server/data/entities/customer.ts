import {
  BaseEntity,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm'
import { Workspace } from './workspace'

/**
 * Somebody an organization quotes for.
 *
 * A record of its own rather than fields on the quote, because a customer outlives any one of
 * them: their address changes once and every future quote should have the new one, and quoting
 * them again should not mean typing them again. What a quote keeps is a reference to them.
 *
 * Deliberately not deduplicated by name. Two customers may genuinely share one — a franchise, a
 * subsidiary — and merging them on a string would silently join two shops' work. Picking an
 * existing customer is how a person says "the same one", which is a judgement rather than a
 * comparison.
 */
@Entity({ name: 'customers' })
export class Customer extends BaseEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string

  @Index()
  @Column({ type: 'uuid' })
  workspaceId!: string

  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspaceId' })
  workspace!: Workspace

  /**
   * The person and the company they are at. All three are nullable because none is individually
   * required — what a customer must have is *a* name, which is a rule about the three together
   * and is enforced where the three are read as one (`displayName`).
   */
  @Column({ type: 'varchar', nullable: true })
  firstName!: string | null

  @Column({ type: 'varchar', nullable: true })
  lastName!: string | null

  @Column({ type: 'varchar', nullable: true })
  companyName!: string | null

  @Column({ type: 'varchar', nullable: true })
  email!: string | null

  @Column({ type: 'varchar', nullable: true })
  phone!: string | null

  @Column({ type: 'text', nullable: true })
  address!: string | null

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date
}
