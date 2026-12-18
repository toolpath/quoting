import { BaseEntity, Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm'

/**
 * A shop, as this app knows it: whose quotes, customers and settings these are. Quotes
 * and their revisions hang off this row.
 *
 * An app that serves one organization has one workspace (`onlyWorkspace`). Nothing here says which
 * Toolpath organization a workspace is: Toolpath owns that organization — its name, members, plan,
 * and billing — and an app that serves many keeps which workspace is whose in a table of its own.
 *
 * Every column declares an explicit `type`. TypeORM can otherwise infer one from
 * `emitDecoratorMetadata`, which esbuild — and so Vite's dev server, which transforms this
 * file — does not implement. Explicit types keep the entity identical under both.
 */
@Entity({ name: 'workspaces' })
export class Workspace extends BaseEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string

  /**
   * Who quotes are from, as it appears at the top of the document: the shop's own name and
   * address. One per workspace rather than one per quote — a shop has one letterhead, and typing it
   * again on every quote was the only thing keeping it on the quote ever bought.
   */
  @Column({ type: 'varchar', nullable: true })
  fromName!: string | null

  @Column({ type: 'text', nullable: true })
  fromAddress!: string | null

  /** The business's own email — where Stripe reaches them, and their contact on the quote. */
  @Column({ type: 'varchar', nullable: true })
  businessEmail!: string | null

  /**
   * ISO 4217, the one currency every price the workspace quotes is in — its rates, its materials,
   * its charges. One setting for the account, so no two figures on a quote can be in different
   * money.
   */
  @Column({ type: 'varchar', length: 3, default: 'USD' })
  currency!: string

  /**
   * The lead time and faster options every new quote starts with, read with `toLeadTime`. A quote
   * may change its own; this is only where it begins. Null when the shop quotes none.
   */
  @Column({ type: 'jsonb', nullable: true })
  leadTime!: object | null

  /** ISO 3166-1 alpha-2, which a Stripe account is opened in and cannot be moved from. */
  @Column({ type: 'varchar', length: 2, nullable: true })
  country!: string | null

  /** Contact address displayed in customer-facing exports. */
  @Column({ type: 'varchar', nullable: true })
  senderEmail!: string | null

  /** Organization branding, intentionally limited to one small raster logo. */
  @Column({ type: 'varchar', nullable: true })
  logoMime!: string | null

  @Column({ type: 'bytea', nullable: true, select: false })
  logoBytes!: Buffer | null

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date

  /** Bumped on every successful sign-in, including the silent ones a stored key performs. */
  @Column({ type: 'timestamptz' })
  lastSeenAt!: Date
}
