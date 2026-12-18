import {
  BaseEntity,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm'
import type { AutomaticStock } from '@toolpath/quoting/inputs'
import type { Units } from '@toolpath/quoting/units'

/** Named automatic-stock sizing settings. Parts take snapshots, so later edits do not reprice them. */
@Entity('stock_profiles')
@Index('IX_stock_profiles_workspace_name', ['workspaceId', 'name'], { unique: true })
export class StockProfile extends BaseEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string

  @Column({ type: 'uuid' })
  workspaceId!: string

  @Column({ type: 'varchar' })
  name!: string

  @Column({ type: 'varchar', default: 'in' })
  units!: Units

  @Column({ type: 'jsonb' })
  settings!: AutomaticStock

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date
}
