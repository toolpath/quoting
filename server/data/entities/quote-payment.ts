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
import { QuoteRevision } from './quote-revision'

/** The delivery an option was ordered at: its name, or null for Unspecified lead time, and days. */
export interface PaidDelivery {
  name: string | null
  businessDays: number | null
}

/**
 * One part of a line as it was charged: its count per assembly, its pieces and their price. A row
 * kept since quote options also names the option the customer chose of it (`quantityId`,
 * `deliveryId`), the delivery as it read then, and the note under it; older rows have none of
 * those and are never rewritten.
 */
export interface PaidPart {
  partId: string
  name: string
  count: number
  pieces: number
  /** Kept only before quote options: no price per piece goes to the customer since (D-19). */
  priceEach?: number
  total: number
  quantityId?: string
  deliveryId?: string
  delivery?: PaidDelivery
  note?: string
}

/**
 * One line as it was charged: the quantity the customer chose, what that came to, and each part
 * of it as charged, whose totals add to the line's exactly. Before quote options a line was a
 * whole assembly, in assemblies, an assembly of one part ×1 named as that part. Since, a line is
 * what the customer chose on (`customerLines`): a part alone in pieces, an assembly's combined
 * parts in assemblies, or a part priced apart from its assembly in pieces, so one assembly can
 * have several lines.
 */
export interface PaidLine {
  assemblyId: string
  name: string
  quantity: number
  /** Kept only before quote options. */
  priceEach?: number
  total: number
  parts: Array<PaidPart>
}

/** A line as payments and purchase orders kept it before assemblies: one part, in pieces. */
export interface LegacyPaidLine {
  partId: string
  name: string
  quantity: number
  priceEach: number
  total: number
}

/** A line as it is stored. Rows are never rewritten, so both shapes are in the tables. */
export type StoredPaidLine = PaidLine | LegacyPaidLine

/**
 * A stored line in the assembly shape: the one way every reader takes a stored line.
 *
 * A legacy line names a part from before assemblies. Each such part became an assembly of one with
 * the part's own id, so the line's assembly is its part's id, the part made once in it, the
 * quantity both the assemblies and the pieces. Its figures stay exactly as they were charged.
 */
export const paidLineOf = (line: StoredPaidLine): PaidLine =>
  'assemblyId' in line
    ? line
    : {
        assemblyId: line.partId,
        name: line.name,
        quantity: line.quantity,
        priceEach: line.priceEach,
        total: line.total,
        parts: [
          {
            partId: line.partId,
            name: line.name,
            count: 1,
            pieces: line.quantity,
            priceEach: line.priceEach,
            total: line.total,
          },
        ],
      }

/** Every stored line of a payment or purchase order, in the assembly shape. */
export const paidLinesOf = (lines: ReadonlyArray<StoredPaidLine>): Array<PaidLine> =>
  lines.map(paidLineOf)

/**
 * Why a payment was refunded rather than recorded: the revision was already paid, or ordered by
 * a confirmed purchase order (`duplicate`),
 * revised (`superseded`), marked lost (`closed`), or no longer comes to what was charged
 * (`changed`) — or, after it was recorded, because the shop gave it back (`shop`).
 */
export type RefundReason = 'duplicate' | 'superseded' | 'closed' | 'changed' | 'shop'

/** One of the quote's extra charges — freight, a fee — as it was charged. */
export interface PaidCharge {
  name: string
  quantity: number
  unitPrice: number
  total: number
}

/** The faster lead time the customer ordered: the days saved, the markup, and what it came to. */
export interface PaidExpedite {
  daysFaster: number
  markupPercent: number
  businessDays: number
  amount: number
}

/**
 * A Stripe Checkout Session opened to pay a revision, and whether it was paid.
 *
 * One row per session rather than one per revision, because a customer can open the payment form
 * more than once — close it, come back tomorrow, try a different card — and each of those is a
 * session Stripe knows by its own id. Which of them was paid is what {@link paidAt} records, and
 * the schema allows at most one paid row per revision: a revision is paid once.
 *
 * The lines are copied in as they were charged. The revision's parts can still be re-priced after
 * a payment — a shop can reopen a part — and the record of what the customer actually paid for has
 * to survive that. It is also the customer's receipt: the quantity they chose at each price break
 * is a decision recorded nowhere else.
 */
@Entity({ name: 'quote_payments' })
export class QuotePayment extends BaseEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string

  @Index()
  @Column({ type: 'uuid' })
  revisionId!: string

  @ManyToOne(() => QuoteRevision, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'revisionId' })
  revision!: QuoteRevision

  /** The Checkout Session's id (`cs_…`), which is how Stripe's answer is matched back to this row. */
  @Index({ unique: true })
  @Column({ type: 'varchar' })
  stripeSessionId!: string

  /** What was charged, in the currency's minor unit — cents for dollars — as Stripe counts it. */
  @Column({ type: 'integer' })
  amount!: number

  @Column({ type: 'varchar', length: 3 })
  currency!: string

  @Column({ type: 'jsonb', default: () => `'[]'::jsonb` })
  lines!: Array<StoredPaidLine>

  @Column({ type: 'jsonb', default: () => `'[]'::jsonb` })
  charges!: Array<PaidCharge>

  /** The faster lead time paid for, or null for the standard one. */
  @Column({ type: 'jsonb', nullable: true })
  expedite!: PaidExpedite | null

  /** When Stripe confirmed the money; null for a session that was opened and never paid. */
  @Column({ type: 'timestamptz', nullable: true })
  paidAt!: Date | null

  /**
   * When money this session took was given back — instead of recorded, for a revision paid twice or
   * paid after it was revised, lost or re-priced; or after, by the shop, which leaves {@link paidAt}
   * set so the revision stays paid for and locked. Null for every session that was not refunded.
   */
  @Column({ type: 'timestamptz', nullable: true })
  refundedAt!: Date | null

  /** Why it was refunded, beside {@link refundedAt}. */
  @Column({ type: 'varchar', nullable: true })
  refundReason!: RefundReason | null

  /** When the session was found closed with nothing paid on it; it can take no money after. */
  @Column({ type: 'timestamptz', nullable: true })
  expiredAt!: Date | null

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date
}
