import { BaseEntity, Column, CreateDateColumn, Entity, PrimaryColumn } from 'typeorm'

/** One file of a pending import, as it was sent. Its bytes are at `imports/<id>/<index>`. */
export interface PendingImportFile {
  name: string
  size: number
  contentType: string
}

/**
 * Files sent to `POST /api/imports` without a key, held for a day until a signed-in browser claims
 * them (`server/lib/pending-imports.ts`). Claimed, it names the workspace and the quote they went
 * into.
 */
@Entity({ name: 'pending_imports' })
export class PendingImport extends BaseEntity {
  /** 32 random bytes, base64url: the only thing that reaches the import. */
  @PrimaryColumn({ type: 'varchar' })
  id!: string

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date

  /** Bytes reserved until pending source cleanup succeeds; zero on a cleaned claim. */
  @Column({ type: 'integer' })
  totalBytes!: number

  /** The raw From header. */
  @Column({ type: 'varchar', nullable: true })
  from!: string | null

  /** The sha256 of the sender's address, for its rate; null once claimed. */
  @Column({ type: 'varchar', nullable: true })
  clientHash!: string | null

  @Column({ type: 'jsonb' })
  files!: Array<PendingImportFile>

  @Column({ type: 'uuid', nullable: true })
  claimedWorkspaceId!: string | null

  @Column({ type: 'uuid', nullable: true })
  claimedQuoteId!: string | null

  @Column({ type: 'timestamptz', nullable: true })
  claimedAt!: Date | null

  /** Pending bytes were deleted; separate from their count because files may be empty. */
  @Column({ type: 'timestamptz', nullable: true })
  cleanedAt!: Date | null
}
