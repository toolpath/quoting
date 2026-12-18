import { BaseEntity, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm'
import { Part } from './part'
import { QuoteFile } from './quote-file'

/** A quote's file linked to one of its parts. A revision's copy of a part takes its links too. */
@Entity({ name: 'quote_file_parts' })
export class QuoteFilePart extends BaseEntity {
  @PrimaryColumn({ type: 'uuid' })
  fileId!: string

  @Index('IX_quote_file_parts_part')
  @PrimaryColumn({ type: 'uuid' })
  partId!: string

  @ManyToOne(() => QuoteFile, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'fileId' })
  file!: QuoteFile

  @ManyToOne(() => Part, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'partId' })
  part!: Part
}
