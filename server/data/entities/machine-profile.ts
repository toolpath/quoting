import type { MachineProcess } from '@toolpath/plan'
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
 * A machine a shop runs parts on — "Haas VF-2", "Brother S700" — owned by a workspace and picked by
 * its parts: how fast its spindle turns, and how long it takes to change tools.
 */
@Entity('machine_profiles')
@Index('IX_machine_profiles_workspace_name', ['workspaceId', 'name'])
export class MachineProfile extends BaseEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string

  @Column({ type: 'uuid' })
  workspaceId!: string

  @Column({ type: 'varchar' })
  name!: string

  /** The spindle's top speed, in revolutions per minute. */
  @Column({ type: 'integer' })
  maxRpm!: number

  /**
   * Added to each action that reaches for a different tool than the one before it — how long the
   * machine's carousel takes. The Engine's machining times exclude tool changes, so without this the
   * estimate is short every time.
   */
  @Column({ type: 'numeric', precision: 10, scale: 2, default: 0 })
  toolChangeSeconds!: string

  /** The processes it runs, each once, at least one: a setup runs on it only in one of them. */
  @Column({ type: 'jsonb', default: () => `'["3axis","3+2"]'` })
  processes!: Array<MachineProcess>

  /**
   * How far it tilts its tool for 3+2, degrees, above 0 and at most 180: sent with each 3+2 setup
   * on it. Null where it does not run 3+2; one that runs 3+2 with none — inserted by a release from
   * before this column, or with the column's default — tilts 90° (`machineTilt`).
   */
  @Column({ type: 'double precision', nullable: true })
  maxTiltDeg!: number | null

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date
}
