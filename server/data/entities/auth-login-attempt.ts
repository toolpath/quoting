import { BaseEntity, Column, CreateDateColumn, Entity, Index, PrimaryColumn } from 'typeorm'

/**
 * A sign-in sent to the identity provider and not yet back (`server/auth/session-store.ts`). The
 * callback takes it by `state`, once, and checks the PKCE verifier and nonce it holds.
 */
@Entity({ name: 'auth_login_attempts' })
@Index('IX_auth_login_attempts_client_createdAt', ['client', 'createdAt'])
export class AuthLoginAttempt extends BaseEntity {
  /** The OIDC `state`: 32 random bytes, base64url. */
  @PrimaryColumn({ type: 'varchar' })
  state!: string

  @Column({ type: 'varchar' })
  codeVerifier!: string

  @Column({ type: 'varchar' })
  nonce!: string

  /** The app path to go back to after sign-in: relative, checked before it is stored. */
  @Column({ type: 'varchar' })
  returnTo!: string

  /** Who asked, for rate limiting: the client address, or null where unknown. */
  @Column({ type: 'varchar', nullable: true })
  client!: string | null

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date

  @Index('IX_auth_login_attempts_expiresAt')
  @Column({ type: 'timestamptz' })
  expiresAt!: Date
}
