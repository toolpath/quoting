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
import type { Part } from './part'
import { Quote } from './quote'
import type { PaidLine } from './quote-payment'
import type { AppliedJobLineItems } from '../../lib/profile-line-items'

/**
 * One revision of a quote: the parts as they stood, and how far that version got.
 *
 * Revisions are a single line, never a tree. Creating one locks the one before it, so exactly
 * one revision of a quote is ever editable — the newest. That is not merely a convention here:
 * the schema carries a unique index over `quoteId` where `lockedAt IS NULL`, so a second open
 * revision cannot be written even by a query that forgets to check.
 *
 * `sentAt` lives on the revision rather than the quote because it is a claim about a particular
 * version: a quote sent to a customer and then revised has not had the new version sent, and
 * saying otherwise would be a lie about what the customer has seen.
 */
@Entity({ name: 'quote_revisions' })
export class QuoteRevision extends BaseEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string

  @Index()
  @Column({ type: 'uuid' })
  quoteId!: string

  @ManyToOne(() => Quote, (quote) => quote.revisions, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'quoteId' })
  quote!: Quote

  /** 1-based and gapless, so `Revision 3` means the third one and not the third id ever issued. */
  @Column({ type: 'integer' })
  number!: number

  /**
   * When this revision was closed to editing; null while it is the open one. Set only by creating
   * the next revision, which is what makes "locked" and "not the newest" the same statement.
   */
  @Column({ type: 'timestamptz', nullable: true })
  lockedAt!: Date | null

  /**
   * A short note to the customer, printed on the quote. On the revision rather than the quote
   * because it is part of what was sent: revising must not rewrite the note on the version the
   * customer already has.
   */
  @Column({ type: 'text', nullable: true })
  customerNote!: string | null

  /**
   * How this revision's quote is presented: single quantity or a price break, the quantities, and
   * the discount at the largest of them.
   *
   * Held on the revision because it is part of the offer. Null until somebody opens the dialog,
   * which the browser reads as the defaults rather than as an empty quote.
   */
  @Column({ type: 'jsonb', nullable: true })
  pricing!: Record<string, unknown> | null

  /**
   * Charges quoted for the order rather than for any part on it — shipping, fees, tooling.
   *
   * On the revision for the same reason the note is: it is part of what was offered, and revising
   * must not rewrite the freight on the version the customer already has. `unknown` because the
   * column is `jsonb` and the shape is the browser's; the route validates what it stores.
   */
  @Column({ type: 'jsonb', default: () => `'[]'::jsonb` })
  lineItems!: Array<unknown>

  /** The profile's unedited job charges, as last applied to this revision. */
  @Column({ type: 'jsonb', nullable: true })
  appliedJobLineItems!: AppliedJobLineItems | null

  /**
   * The standard lead time and the faster ones on offer, read with `toLeadTime`. Part of the offer,
   * so on the revision; started from the shop's default and carried to the next revision, which
   * takes the default again when this one has none. Null when no lead time is quoted.
   */
  @Column({ type: 'jsonb', nullable: true })
  leadTime!: object | null

  /**
   * How the customer may order from this revision's link, read with `payByOf`: by card, by
   * purchase order, or either. Part of the offer, so on the revision and carried to the next one.
   * Null until the shop chooses, which reads as either.
   */
  @Column({ type: 'jsonb', nullable: true })
  payBy!: object | null

  /**
   * How this revision is priced — its rates, and the email template it is sent with. The quote's,
   * held per revision like its parts, so a locked revision keeps the rates it was priced at.
   * Nullable and `ON DELETE SET NULL`: without one it prices at the built-in rates.
   */
  @Column({ type: 'uuid', nullable: true })
  estimateProfileId!: string | null

  @Column({ type: 'timestamptz', nullable: true })
  sentAt!: Date | null

  /**
   * The secret in this revision's payment link, or null until somebody asks for one.
   *
   * A customer has no API key, so the link is what admits them — to this revision's payment page
   * and to nothing else. On the revision rather than the quote because a link pays a particular
   * offer: revising after the link went out makes a new offer, which gets a link of its own, and the
   * old one goes on showing what it was made for.
   */
  @Column({ type: 'varchar', nullable: true })
  payToken!: string | null

  /**
   * The template this revision was last emailed with, or null when it never was.
   *
   * The payment page follows it, so the customer pays from a page that looks like the email they
   * were sent. Not carried over by revising: a new revision has not been sent with anything yet.
   */
  @Column({ type: 'uuid', nullable: true })
  templateId!: string | null

  /**
   * How the quote ended, once it has. Null while it is still out with the customer.
   *
   * One column rather than a `wonAt` and a `lostAt`, because the two are exclusive and a pair of
   * nullable dates would let a revision claim both.
   */
  @Column({ type: 'varchar', nullable: true })
  outcome!: 'won' | 'lost' | null

  /**
   * The options the customer chose, as the shop recorded them when it marked the quote won by hand
   * (`markQuoteWon`): the same copy a payment or a purchase order keeps of an order, so an option
   * edited afterwards does not change what was ordered. Null otherwise, and read only while
   * `outcome` is `won`. Not carried over by revising.
   */
  @Column({ type: 'jsonb', nullable: true })
  wonLines!: Array<PaidLine> | null

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date

  @OneToMany('Part', (part: Part) => part.revision)
  parts!: Array<Part>
}
