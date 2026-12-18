import {
  BaseEntity,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm'
import type { ToolCrib } from '@toolpath/quoting/inputs'

/**
 * A process: the material, machine, tool crib, stock profile and DFM rule sets a part starts with,
 * under a name, owned by a workspace. A part picked with one takes a copy of its settings
 * (`applyProcess`); a setting it leaves unset (a null id, an empty crib) leaves the part's own.
 *
 * The three ids are keys `ON DELETE RESTRICT`: a profile a process names is not deleted from under
 * it. The crib and the DFM rule sets are not keys, as a part's are not. At most one per workspace
 * is the default, what new uploads start with (a partial unique index); a workspace may have none.
 */
@Entity('processes')
@Index('UQ_processes_workspace_name', ['workspaceId', 'name'], { unique: true })
@Index('UQ_processes_workspace_default', ['workspaceId'], { unique: true, where: '"isDefault"' })
export class Process extends BaseEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string

  @Column({ type: 'uuid' })
  workspaceId!: string

  @Column({ type: 'varchar' })
  name!: string

  @Column({ type: 'boolean', default: false })
  isDefault!: boolean

  @Column({ type: 'uuid', nullable: true })
  materialId!: string | null

  @Column({ type: 'uuid', nullable: true })
  machineProfileId!: string | null

  @Column({ type: 'uuid', nullable: true })
  stockProfileId!: string | null

  @Column({ type: 'jsonb', default: () => "'[]'" })
  toolCrib!: ToolCrib

  /** Sorted; none leaves a part's rules to follow the workspace's. */
  @Column({ type: 'uuid', array: true, default: () => "'{}'" })
  dfmRuleSetIds!: Array<string>

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date
}
