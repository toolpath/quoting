import {
  BaseEntity,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm'
import type { DfmRule } from '../../../src/common/dfm-rule-sets'

/**
 * A named set of DFM flag rules — "Deep work", "Fine features" — owned by a workspace. Each rule
 * carries the materials it is for; a part is checked against every enabled rule that suits its
 * material, in the sets it chose that still exist, else every set (`partRules`), and a rule tagged
 * with none suits them all. See `src/common/dfm-rule-sets.ts`.
 *
 * The rules are one JSON list, as the form edits them: a set is read and saved whole, and a rule
 * means nothing apart from its set.
 */
@Entity('dfm_rule_sets')
@Index('IX_dfm_rule_sets_workspace_name', ['workspaceId', 'name'])
export class DfmRuleSet extends BaseEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string

  @Column({ type: 'uuid' })
  workspaceId!: string

  @Column({ type: 'varchar' })
  name!: string

  @Column({ type: 'jsonb', default: [] })
  rules!: Array<DfmRule>

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date
}
