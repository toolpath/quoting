import {
  BaseEntity,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm'
import { Part } from './part'

/**
 * What each artifact is: the source CAD, the analysis report, the machining-time result, the
 * rendered thumbnail, and the display/measurement meshes. The value is the filename fragment its
 * key ends in, so the set is closed and self-describing.
 */
export type ArtifactKind =
  | 'source'
  | 'report'
  | 'machining-time'
  | 'plan'
  | 'features'
  | 'thumbnail'
  | 'glb'
  | 'stl'

/**
 * A durable copy of one Engine artifact this app has stored for a part.
 *
 * Engine deletes a part's report, meshes, and CAD fifteen days after upload, so a quote read a
 * month later would otherwise have lost its picture, its 3D model, and the analysis behind its
 * price. Each row records that this app holds its own copy in the object store, where, and what to
 * serve it as — the store itself keeps only opaque bytes, so this table is what makes them an
 * artifact again.
 *
 * One row per `(part, kind)`: a part has exactly one thumbnail, one report, one of each mesh. A
 * re-fetch overwrites the object at the same key and updates the row rather than adding a second.
 * The row is the manifest, not the data — deleting it, or the part it hangs off (which cascades),
 * is not enough to reclaim the bytes; the object store is wiped alongside it.
 */
@Entity({ name: 'part_artifacts' })
@Unique('UQ_part_artifacts_part_kind', ['partId', 'kind'])
export class PartArtifact extends BaseEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string

  @Index()
  @Column({ type: 'uuid' })
  partId!: string

  @ManyToOne(() => Part, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'partId' })
  part!: Part

  @Column({ type: 'varchar' })
  kind!: ArtifactKind

  /** The object store key; a pending import uses its held source until cleanup relocates it. */
  @Column({ type: 'varchar' })
  storageKey!: string

  /** What to hand the bytes back as; the store does not keep this. */
  @Column({ type: 'varchar' })
  contentType!: string

  /** Size of the stored object. `bigint` is read back as a string by the driver. */
  @Column({ type: 'bigint' })
  sizeBytes!: string

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date
}
