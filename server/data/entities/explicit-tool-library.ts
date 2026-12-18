import {
  BaseEntity,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm'
import type { ExplicitToolLibraryVersion } from './explicit-tool-library-version'

/**
 * An explicit tool library: the tools a shop owns, as an uploaded Fusion tool library. Owned by an
 * workspace and listed beside its implicit libraries, named apart from them.
 *
 * Each file uploaded for it is a version of its own (`ExplicitToolLibraryVersion`), never changed;
 * a part's crib names a version, so a new one changes no part until its crib is changed. Deleting
 * it is a soft delete (`deletedAt`): its versions and files stay for the parts still naming them,
 * and its name is free for another library.
 */
@Entity('explicit_tool_libraries')
@Index('UQ_explicit_tool_libraries_workspace_name', ['workspaceId', 'name'], {
  unique: true,
  where: '"deletedAt" IS NULL',
})
export class ExplicitToolLibrary extends BaseEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string

  @Column({ type: 'uuid' })
  workspaceId!: string

  @Column({ type: 'varchar' })
  name!: string

  /** When the shop deleted it; null while it is offered. */
  @Column({ type: 'timestamptz', nullable: true })
  deletedAt!: Date | null

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date

  @OneToMany('ExplicitToolLibraryVersion', (version: ExplicitToolLibraryVersion) => version.library)
  versions!: Array<ExplicitToolLibraryVersion>
}
