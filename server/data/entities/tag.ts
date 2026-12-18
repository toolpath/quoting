import {
  BaseEntity,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm'
import type { TagColor } from '../../../src/common/tags'

/**
 * The name is unique within the workspace, ignoring case (`UQ_tags_workspace_name`, in the
 * migration).
 */
@Entity({ name: 'tags' })
export class Tag extends BaseEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string

  @Index()
  @Column({ type: 'uuid' })
  workspaceId!: string

  @Column({ type: 'varchar' })
  name!: string

  @Column({ type: 'varchar', default: 'default' })
  color!: TagColor

  /** Lowest first: every list of tags is in this order. */
  @Column({ type: 'integer', default: 0 })
  position!: number

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date
}
