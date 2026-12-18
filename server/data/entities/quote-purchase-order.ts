import {
  BaseEntity,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm'
import type { PaidCharge, PaidExpedite, StoredPaidLine } from './quote-payment'
import { QuoteRevision } from './quote-revision'

/**
 * A purchase order a customer uploaded for a revision, where the shop cannot take payment.
 *
 * The record of the file, not the file: the PDF's bytes sit in the object store at
 * {@link storageKey}, and this row says which revision they answer. One per revision — the schema
 * says so — because the upload comes from a link with no sign-in behind it, and a second file
 * would be either a replacement nobody reviewed or a way to fill the store.
 *
 * It decides nothing about the quote by arriving. The shop reads it and confirms it, which wins
 * the quote and locks the revision at the prices ordered — see {@link confirmedAt}.
 */
@Entity({ name: 'quote_purchase_orders' })
export class QuotePurchaseOrder extends BaseEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string

  @Index({ unique: true })
  @Column({ type: 'uuid' })
  revisionId!: string

  @ManyToOne(() => QuoteRevision, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'revisionId' })
  revision!: QuoteRevision

  /** Where the bytes are in the object store. Named by this row's id, never by the filename. */
  @Column({ type: 'varchar' })
  storageKey!: string

  /** The uploaded file's name, sanitized, for the shop to recognize it by. Never used as a path. */
  @Column({ type: 'varchar' })
  filename!: string

  @Column({ type: 'integer' })
  sizeBytes!: number

  /*
    What the customer chose, priced by the server when the file arrived — the same copy a payment
    keeps. A part re-priced afterwards does not change the order the customer sent.
  */
  @Column({ type: 'varchar', length: 3 })
  currency!: string

  @Column({ type: 'jsonb', default: () => `'[]'::jsonb` })
  lines!: Array<StoredPaidLine>

  @Column({ type: 'jsonb', default: () => `'[]'::jsonb` })
  charges!: Array<PaidCharge>

  /** The faster lead time ordered, or null for the standard one. */
  @Column({ type: 'jsonb', nullable: true })
  expedite!: PaidExpedite | null

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date

  /**
   * When the shop accepted the order. A confirmed purchase order wins the quote and closes its
   * revision to editing, as a payment does; null until then.
   */
  @Column({ type: 'timestamptz', nullable: true })
  confirmedAt!: Date | null
}
