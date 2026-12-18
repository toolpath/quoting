import {
  BaseEntity,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm'
import type {
  ImplicitToolLibrarySettings,
  MaterialToolSettings,
} from '../../../src/common/implicit-tool-libraries'

/**
 * An implicit tool library: tools synthesized from settings — which tool families, sized in which
 * systems, within which bounds. Owned by a workspace and placed in parts' tool cribs, so a shop
 * describes "inch endmills, drills and taps in both systems" once and every part quoted with that
 * tooling follows it. Explicit tool libraries, of the tools a shop owns, will sit beside these later.
 *
 * The settings are the Engine's implicit-tool-library shape verbatim (lengths in mm), so a part's
 * libraries are forwarded as they are stored.
 */
@Entity('implicit_tool_libraries')
@Index('IX_implicit_tool_libraries_workspace_name', ['workspaceId', 'name'])
export class ImplicitToolLibrary extends BaseEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string

  @Column({ type: 'uuid' })
  workspaceId!: string

  @Column({ type: 'varchar' })
  name!: string

  @Column({ type: 'jsonb' })
  settings!: ImplicitToolLibrarySettings

  /**
   * The workspace's fallback library: planned last behind a crib's uploaded libraries, for what
   * their tools cannot do, and what a crib starts on where no library is meant for the material.
   * One per workspace, enforced by a partial unique index; it can be edited but not deleted.
   */
  @Column({ type: 'boolean', default: false })
  isFallback!: boolean

  /**
   * The ISO 513 material families it is meant for. A guide, not a limit: a part is offered only the
   * libraries that suit its material. Empty is every material.
   */
  @Column({ type: 'varchar', length: 1, array: true, default: '{}' })
  materialFamilies!: Array<string>

  /**
   * Its own tool list per material family, for a shop that runs different tools in each. A family
   * with none — every family, for most libraries — uses `settings`.
   */
  @Column({ type: 'jsonb', default: {} })
  materialSettings!: MaterialToolSettings

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date
}
