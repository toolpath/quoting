import {
  BaseEntity,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm'

/**
 * One browser sign-in (`server/auth/session-store.ts`). The cookie holds a random token and this
 * row holds only its hash. It ends at `expiresAt`, or at `idleExpiresAt` when unused for a while,
 * whichever comes first; signing out deletes it. Deleted with its workspace
 * (`FK_auth_sessions_workspace`).
 */
@Entity({ name: 'auth_sessions' })
export class AuthSession extends BaseEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string

  /** SHA-256 of the cookie's token, base64url. */
  @Index('UQ_auth_sessions_tokenHash', { unique: true })
  @Column({ type: 'varchar' })
  tokenHash!: string

  @Index('IX_auth_sessions_workspace')
  @Column({ type: 'uuid' })
  workspaceId!: string

  /** The identity provider that signed the person in, and its id for them. */
  @Column({ type: 'varchar' })
  issuer!: string

  @Column({ type: 'varchar' })
  subject!: string

  @Column({ type: 'varchar', nullable: true })
  email!: string | null

  @Column({ type: 'varchar', nullable: true })
  name!: string | null

  /** `admin` or `member`, where the sign-in said; null where it did not. */
  @Column({ type: 'varchar', nullable: true })
  role!: string | null

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date

  /** Stamped at most every few minutes (`SESSION_TOUCH_INTERVAL`). */
  @Column({ type: 'timestamptz', default: () => 'now()' })
  lastSeenAt!: Date

  /** Never later than `expiresAt`, so it alone says whether the session has ended. */
  @Index('IX_auth_sessions_idleExpiresAt')
  @Column({ type: 'timestamptz' })
  idleExpiresAt!: Date

  @Column({ type: 'timestamptz' })
  expiresAt!: Date
}
