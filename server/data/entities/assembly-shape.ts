import {
  BaseEntity,
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm'
import type { StoredFileBody } from '../../lib/engine'
import { Assembly } from './assembly'
import type { Part } from './part'

/** Where a shape's display mesh stands ({@link AssemblyShape.meshStatus}). */
export type MeshStatus = 'pending' | 'ready' | 'failed' | 'none'

/** A display mesh's box, in millimetres along the file's x, y and z. */
export interface MeshBounds {
  length: number
  width: number
  height: number
}

/**
 * One distinct shape of an assembly's file, as Toolpath read it (`docs/specs/assemblies.md`,
 * Shapes): stored when the file's parts are made, so its bodies are served without reading the
 * file again. A shape is a body of the file until the shop marks it a part
 * ({@link AssemblyShape.partId}; shape 0's part, the upload's row, kept flagged `unmarked` where it
 * is not), and a part deleted leaves its shape behind.
 */
@Entity({ name: 'assembly_shapes' })
@Index('IDX_assembly_shapes_assembly_shape', ['assemblyId', 'shapeIndex'], { unique: true })
@Check('CHK_assembly_shapes_shape_index', '"shapeIndex" >= 0')
@Check('CHK_assembly_shapes_body_index', '"bodyIndex" >= 0')
@Check('CHK_assembly_shapes_count', '"count" >= 0')
@Check('CHK_assembly_shapes_mesh_status', `"meshStatus" IN ('pending', 'ready', 'failed', 'none')`)
export class AssemblyShape extends BaseEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string

  @Column({ type: 'uuid' })
  assemblyId!: string

  @ManyToOne(() => Assembly, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'assemblyId', foreignKeyConstraintName: 'FK_assembly_shapes_assembly' })
  assembly!: Assembly

  /** Which of the file's shapes it is, from 0, in the order of their first bodies (`shapesOf`). */
  @Column({ type: 'integer' })
  shapeIndex!: number

  /** Its first body: the one its part is made from. */
  @Column({ type: 'integer' })
  bodyIndex!: number

  /**
   * Its first body's name as the file gives it, if any: what its body and part are named from
   * (`shapeNameOf`, over the assembly's shapes). A shape backfilled from its part has that part's.
   */
  @Column({ type: 'text', nullable: true })
  name!: string | null

  /**
   * The file's bodies that are this shape, as `getFileBodies` read them: each with its face count,
   * bounding box and copies' placements. Null where they were never stored — a shape backfilled
   * from a part whose file was not read again — when its bodies are read from Toolpath instead.
   */
  @Column({ type: 'jsonb', nullable: true })
  bodies!: Array<StoredFileBody> | null

  /** How many of it the file needs: Toolpath's `shape.count`, the sum of its placements. */
  @Column({ type: 'integer' })
  count!: number

  /** The Toolpath part made of it (`POST /v1/files/{id}/parts`), or null before one is. */
  @Column({ type: 'text', nullable: true })
  enginePartId!: string | null

  /**
   * The assembly's part of this shape, or null for none: a shape never marked, or whose part was
   * deleted.
   */
  @Index('IDX_assembly_shapes_part')
  @Column({ type: 'uuid', nullable: true })
  partId!: string | null

  @ManyToOne('Part', { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'partId', foreignKeyConstraintName: 'FK_assembly_shapes_part' })
  part!: Part | null

  /**
   * The tessellation asked of its Toolpath part for its display mesh (`POST /v1/parts/{id}/mesh`,
   * unmetered), followed while its revision is watched; null where none was asked.
   */
  @Column({ type: 'text', nullable: true })
  meshJobId!: string | null

  /**
   * Where its display mesh stands: asked and not landed (`pending`), landed and measured (`ready`),
   * refused or failed (`failed`, why in {@link AssemblyShape.meshFailure}), or not to be had: the
   * file's inspection made no mesh (`none`). Null for a shape never asked: one backfilled.
   */
  @Column({ type: 'varchar', nullable: true })
  meshStatus!: MeshStatus | null

  /** Its display mesh's box (mm, along the file's axes), once `ready`. */
  @Column({ type: 'jsonb', nullable: true })
  meshBounds!: MeshBounds | null

  /** Toolpath's words for a `failed` mesh. */
  @Column({ type: 'text', nullable: true })
  meshFailure!: string | null

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date
}
