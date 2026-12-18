import { BaseEntity, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm'
import { Tag } from './tag'

/** The quote's, not a revision's: a tag files the job, so a new revision carries it without a copy. */
@Entity({ name: 'quote_tags' })
export class QuoteTag extends BaseEntity {
  @PrimaryColumn({ type: 'uuid' })
  quoteId!: string

  /** Indexed on its own for the list's tag filter and for counting a tag's quotes. */
  @Index('IX_quote_tags_tag')
  @PrimaryColumn({ type: 'uuid' })
  tagId!: string

  @ManyToOne(() => Tag, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'tagId' })
  tag!: Tag
}
