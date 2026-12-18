import {
  BaseEntity,
  Column,
  CreateDateColumn,
  DeleteDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm'
import type { QuoteTemplateConfig } from '../../../src/quote-templates/model'

@Entity({ name: 'quote_templates' })
@Index('IX_quote_templates_workspace_name', ['workspaceId', 'name'], {
  unique: true,
  where: '"archivedAt" IS NULL',
})
export class QuoteTemplate extends BaseEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string

  @Index()
  @Column({ type: 'uuid' })
  workspaceId!: string

  @Column({ type: 'varchar' })
  name!: string

  @Column({ type: 'boolean', default: false })
  isDefault!: boolean

  @Column({ type: 'jsonb' })
  config!: QuoteTemplateConfig

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date

  @DeleteDateColumn({ type: 'timestamptz', nullable: true })
  archivedAt!: Date | null
}
