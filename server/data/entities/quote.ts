import {
  BaseEntity,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
} from 'typeorm'
import { Customer } from './customer'
import { Workspace } from './workspace'
import type { QuoteRevision } from './quote-revision'

/**
 * A quote — the top-level thing an organization works on. It holds the customer it is for and
 * the reference it is known by; its parts and how far it has got belong to its revisions.
 *
 * The customer is referenced rather than copied, here or into each revision. A revision is the
 * priced content — what changed when the customer asked for a different quantity or a different
 * material — and correcting a misspelled address should not require revising a quote, nor leave
 * the old spelling frozen into the version that was sent.
 *
 * The customer lives on the quote rather than in a table of its own. A customer record that
 * outlives the quote implies address books, deduplication, and a merge story; a quoting app can
 * be built and demonstrated without any of that, and a `customers` table can be extracted later
 * without moving what the quote itself means.
 */
@Entity({ name: 'quotes' })
export class Quote extends BaseEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string

  @Index()
  @Column({ type: 'uuid' })
  workspaceId!: string

  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspaceId' })
  workspace!: Workspace

  /**
   * The shop's own identifier for this quote, like `XYZ-1234`. Unique within the workspace, not
   * globally, and null when they have not given it one — shops number their work in ways this app
   * has no business inventing, so an unnumbered quote is a real state rather than a gap to fill.
   */
  @Column({ type: 'varchar', nullable: true })
  reference!: string | null

  @Index()
  @Column({ type: 'uuid' })
  customerId!: string

  /** `RESTRICT`, so a customer with quotes cannot be deleted out from under them. */
  @ManyToOne(() => Customer, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'customerId' })
  customer!: Customer

  @Column({ type: 'timestamptz', nullable: true })
  dueAt!: Date | null

  /**
   * The last day the offer stands, as UTC midnight of that calendar day; null for no end. See
   * `isQuoteExpired` for when, exactly, it is over.
   */
  @Column({ type: 'timestamptz', nullable: true })
  expiresAt!: Date | null

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date

  @OneToMany('QuoteRevision', (revision: QuoteRevision) => revision.quote)
  revisions!: Array<QuoteRevision>
}
