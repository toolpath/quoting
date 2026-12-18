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
import { Quote } from './quote'

/** The types a file is previewed as, read from its own first bytes (`previewTypeOf`). */
export type PreviewType = 'application/pdf' | 'image/png' | 'image/jpeg'

/**
 * A file the shop keeps on a quote: a drawing, an image, anything. The quote's, not a revision's,
 * so a new revision neither copies it nor locks it. Its bytes are in the object store at
 * {@link storageKey}.
 */
@Entity({ name: 'quote_files' })
export class QuoteFile extends BaseEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string

  @Index('IX_quote_files_quoteId')
  @Column({ type: 'uuid' })
  quoteId!: string

  @ManyToOne(() => Quote, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'quoteId' })
  quote!: Quote

  /** Named by this row's id, never by the filename. */
  @Column({ type: 'varchar' })
  storageKey!: string

  /** The uploaded name, sanitized, to show. Never a path or a header. */
  @Column({ type: 'varchar' })
  filename!: string

  @Column({ type: 'integer' })
  sizeBytes!: number

  /** Null for a file served only as a download. */
  @Column({ type: 'varchar', nullable: true })
  previewType!: PreviewType | null

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date
}
