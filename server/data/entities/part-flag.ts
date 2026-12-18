import {
  BaseEntity,
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  OneToOne,
  PrimaryColumn,
} from 'typeorm'
import { Part } from './part'

/**
 * A part somebody has flagged: something about it to come back to before the quote goes out, and
 * a note saying what. A row exists only while the part is flagged — clearing the flag deletes it.
 *
 * Its own table rather than columns on the part, so flagging is a thing added to a part rather
 * than a change to how every part is read.
 */
@Entity({ name: 'part_flags' })
export class PartFlag extends BaseEntity {
  /** One flag per part: the part is the key. */
  @PrimaryColumn({ type: 'uuid' })
  partId!: string

  @OneToOne(() => Part, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'partId' })
  part!: Part

  /** What to come back to. Empty is allowed: a flag can be raised before the words are found. */
  @Column({ type: 'text', default: '' })
  note!: string

  @CreateDateColumn({ type: 'timestamptz' })
  flaggedAt!: Date
}
