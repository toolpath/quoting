import {
  BaseEntity,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm'

/**
 * A material a shop quotes in — "6061-T6", "304 stainless bar" — owned by a workspace and picked by
 * its parts.
 *
 * Its family is the ISO 513 class it machines as, which is all the Engine needs: the family names
 * the feeds-and-speeds chart tools are synthesized against (`lib/materials` maps it to the kernel's
 * own materials). Its price and density are what its stock costs: the price per kilogram in the
 * workspace's currency, and the density that turns a part's size into kilograms. Both stored
 * canonical ($/kg, kg/m³) at the precision they are shown at, and entered in the material's own
 * units.
 */
@Entity('materials')
@Index('IX_materials_workspace_name', ['workspaceId', 'name'])
export class Material extends BaseEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string

  @Column({ type: 'uuid' })
  workspaceId!: string

  @Column({ type: 'varchar' })
  name!: string

  /** The ISO 513 class it machines as — 'P' steel, 'M' stainless, 'N' aluminium, and so on. */
  @Column({ type: 'varchar', length: 1 })
  family!: string

  /** Price per kilogram, in the workspace's currency. Two places: cents per kilogram. */
  @Column({ type: 'numeric', precision: 12, scale: 2, default: 0 })
  pricePerKg!: string

  /** Kilograms per cubic metre. One place, the precision it is shown and typed at. */
  @Column({ type: 'numeric', precision: 12, scale: 1, default: 0 })
  density!: string

  /** The system its price and density are entered in — per lb and lb/in³, or per kg and kg/m³. */
  @Column({ type: 'varchar', length: 2, default: 'in' })
  units!: string

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date
}
