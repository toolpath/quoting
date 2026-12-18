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
import { ExplicitToolLibrary } from './explicit-tool-library'

/**
 * One file uploaded for an explicit tool library: numbered from 1 within its library, kept in this
 * app's object store minified, with its SHA-256 beside it. Never updated or deleted on its own: a
 * crib entry names it by id, so what a part is planned with never changes under it.
 */
@Entity('explicit_tool_library_versions')
@Index('UQ_explicit_tool_library_versions_library_number', ['libraryId', 'number'], {
  unique: true,
})
export class ExplicitToolLibraryVersion extends BaseEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string

  @Column({ type: 'uuid' })
  libraryId!: string

  @ManyToOne(() => ExplicitToolLibrary, (library) => library.versions, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'libraryId',
    foreignKeyConstraintName: 'FK_explicit_tool_library_versions_library',
  })
  library!: ExplicitToolLibrary

  /** 1, 2, 3…: which upload of its library it is. */
  @Column({ type: 'integer' })
  number!: number

  /** The name of the file it was uploaded from: its basename, safe characters only. */
  @Column({ type: 'varchar' })
  filename!: string

  /** `orgs/{workspaceId}/tool-libraries/{libraryId}/{id}.json`, never rewritten. */
  @Column({ type: 'varchar' })
  s3Key!: string

  /** Hex SHA-256 of the stored (minified) bytes. */
  @Column({ type: 'varchar', length: 64 })
  sha256!: string

  /** Bytes stored, minified. */
  @Column({ type: 'integer' })
  sizeBytes!: number

  /** Entries in its `data`: what Fusion calls its tools, presets aside. */
  @Column({ type: 'integer' })
  toolCount!: number

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date
}
