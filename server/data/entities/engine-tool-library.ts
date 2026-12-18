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
import { ExplicitToolLibraryVersion } from './explicit-tool-library-version'

/**
 * A copy of an explicit tool library's version at Toolpath (`POST /v1/tool-libraries`): what a
 * plan's crib names it by there. One live copy per version, which every plan of it is sent with;
 * a copy Toolpath refused — expired, say — is superseded (`supersededAt`), and the next send makes
 * another. Superseded copies stay, so a plan made with one still reads which version it was.
 */
@Entity('engine_tool_libraries')
@Index('UQ_engine_tool_libraries_live_version', ['versionId'], {
  unique: true,
  where: '"supersededAt" IS NULL',
})
export class EngineToolLibrary extends BaseEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string

  @Column({ type: 'uuid' })
  workspaceId!: string

  @Column({ type: 'uuid' })
  versionId!: string

  @ManyToOne(() => ExplicitToolLibraryVersion, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'versionId',
    foreignKeyConstraintName: 'FK_engine_tool_libraries_version',
  })
  version!: ExplicitToolLibraryVersion

  /** Toolpath's id for the copy. */
  @Index('UQ_engine_tool_libraries_engine_id', { unique: true })
  @Column({ type: 'uuid' })
  engineToolLibraryId!: string

  /** When Toolpath refused this copy, and another was to be made; null while it is the live one. */
  @Column({ type: 'timestamptz', nullable: true })
  supersededAt!: Date | null

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date
}
