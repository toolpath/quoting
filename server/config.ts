/**
 * The app's configuration, read from the environment once and typed.
 *
 * Every setting the server needs is resolved here, at import, into one frozen object. Before this
 * existed each module reached into `process.env` on its own — the database in `data/data-source.ts`,
 * the Toolpath endpoint in `lib/verify-key.ts`, the single-tenant key in `routes/session.ts`, the
 * port in `prod.ts` — so the full set of knobs a deployment has was spread across the codebase and
 * nothing checked a value until the line that used it ran. Collecting them makes the surface one
 * file, gives each a parsed type instead of a raw string, and turns a bad value into a startup
 * error rather than a surprise later.
 *
 * Like the other config-reading modules, this trusts that `./env` has already run: it reads
 * `process.env` at import, so an entry point must `import './env'` before anything that reaches
 * this. A real environment variable always beats the `.env` file, so a container or deploy overrides
 * any of these without editing one.
 *
 * Kept deliberately thin — parsed values, not behaviour. Future driver settings land in their
 * own sections, each validating what it requires.
 */

import { oidcSignIn, type SignIn } from './auth/setup'
import { parseAppUrl } from './lib/app-url'

const env = process.env

/** A trimmed value, or null when unset or blank. A `FOO=` line means "unset", not `""`. */
export const optional = (value: string | undefined): string | null => {
  const trimmed = value?.trim()
  return trimmed === undefined || trimmed === '' ? null : trimmed
}

/** A trimmed value, or the fallback when unset or blank. */
const withDefault = (value: string | undefined, fallback: string): string =>
  optional(value) ?? fallback

/** `true` only for the literal string `true`, matching the existing `=== 'true'` checks. */
export const flag = (value: string | undefined): boolean => value === 'true'

/** A finite integer, or the fallback when unset, blank, or not a number. */
const integer = (value: string | undefined, fallback: number): number => {
  // optional() maps unset/blank to null, and Number(null) is 0 (not NaN), so parse only a real
  // value — otherwise an unset PORT would resolve to 0, which serve() treats as "any free port".
  const trimmed = optional(value)
  if (trimmed === null) {
    return fallback
  }
  const parsed = Number(trimmed)
  return Number.isFinite(parsed) ? parsed : fallback
}

/** A whole number above 0, or the fallback when unset, blank, or anything else. */
const positive = (value: string | undefined, fallback: number): number => {
  const parsed = integer(value, fallback)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback
}

export interface DatabaseConfig {
  /** A full connection string. When set it wins over the discrete fields below. */
  url: string | null
  host: string
  port: number
  username: string
  password: string
  name: string
  /** TLS for managed Postgres (RDS 15+ resets connections without it). */
  ssl: boolean
  /** CA bundle to verify the server certificate; without it TLS is encrypted but unauthenticated. */
  sslCaFile: string | null
  /** Log every SQL statement TypeORM runs. */
  logging: boolean
}

export interface ToolpathConfig {
  /** Where the Toolpath API lives. */
  apiUrl: string
  /**
   * The key from `TOOLPATH_API_KEY`, or null when none is set: the one organization the app serves,
   * signed in to through OIDC, or open on purpose. The public entry needs it.
   */
  configuredApiKey: string | null
  /**
   * How many requests a minute Toolpath lets one key make, from `TOOLPATH_API_RATE_LIMIT`: 100, the
   * Engine API's limit, unless set. Each key's requests are paced under it (`lib/engine-budget.ts`).
   */
  rateLimit: number
}

export interface ServerConfig {
  /** The port `prod.ts` listens on. */
  port: number
  /**
   * Where customers reach this app, from `APP_URL` — `https://quotes.example.com`, no trailing
   * slash — or null when unset. Links that leave the app in an email are built on it, because a
   * request's own headers name whoever sent the request and must never end up in a customer's inbox.
   */
  appUrl: string | null
  /**
   * The most bytes keyless imports may reserve until source cleanup succeeds, from `PENDING_IMPORT_MAX_BYTES`:
   * 2 GiB unless set. Past it a keyless import is refused until some are claimed or expire.
   */
  pendingImportMaxBytes: number
  /**
   * The most of those bytes one sender may hold (an IPv6 sender by its /64), from
   * `PENDING_IMPORT_CLIENT_MAX_BYTES`: 128 MiB unless set. Past it that sender's keyless imports are
   * refused until some are claimed or expire; others still get in.
   */
  pendingImportClientMaxBytes: number
}

/** Which provider outbound email is sent through. */
export type EmailDriver = 'postmark' | 'console'

export interface EmailConfig {
  driver: EmailDriver
  /** Postmark server token; present, and validated, only when `driver === 'postmark'`. */
  postmarkToken: string | null
  /** The `From` address every message is sent as — a Postmark-verified sender in production. */
  from: string
}

/** Which object store durable copies of engine artifacts are written to. */
export type StorageDriver = 's3' | 'fs'

/** The S3 store's settings — the shape of `config.storage` when `driver` is `s3`. */
export interface S3StorageConfig {
  driver: 's3'
  bucket: string
  region: string
  /** A non-AWS endpoint — LocalStack (`http://localhost.localstack.cloud:4566`) in dev, or MinIO. Null for real S3. */
  endpoint: string | null
  /** Address buckets as `endpoint/bucket` rather than `bucket.endpoint`; needed for LocalStack/MinIO. */
  forcePathStyle: boolean
  /** Explicit credentials, or null to let the AWS SDK's default provider chain resolve them. */
  accessKeyId: string | null
  secretAccessKey: string | null
}

/** The filesystem store's settings — the shape of `config.storage` when `driver` is `fs`. */
export interface FsStorageConfig {
  driver: 'fs'
  /** Root directory artifacts are written under. */
  localDir: string
  /**
   * Secret this store signs its artifact URLs with, since it has no presigning of its own. Only the
   * filesystem store needs it — S3 mints real presigned URLs — so it lives here, on the `fs` shape,
   * and an S3 deployment has no such field to set. Null when `ARTIFACT_URL_SECRET` is unset: there
   * is no default, and the server refuses to start a filesystem store that cannot sign
   * (`checkArtifactSecret`).
   */
  signingSecret: string | null
}

/**
 * How durable artifacts are stored, discriminated on `driver`.
 *
 * Each driver carries only its own settings — the `s3` shape the bucket and endpoint, the `fs`
 * shape the local directory and signing secret — so a field cannot be set for the wrong driver, and
 * {@link getObjectStore} narrows on `driver` to hand each store exactly what it needs.
 */
export type StorageConfig = S3StorageConfig | FsStorageConfig

/**
 * The Stripe account payments are taken into, or null when the deployment takes none.
 *
 * Self-hosted payments: whoever runs the app sets their own Stripe keys and quotes are paid into
 * their own account. Both keys are needed for a payment to happen — the secret key opens the
 * Checkout Session on the server and the publishable key mounts the form in the browser — so one
 * without the other is a misconfiguration named at startup rather than a checkout that fails
 * halfway through in front of a customer.
 */
export interface StripeConfig {
  /** `sk_…`, used only on the server. Never sent to the browser. */
  secretKey: string
  /** `pk_…`, handed to the browser to load Stripe.js on the payment page. */
  publishableKey: string
  /**
   * `whsec_…`, when a webhook endpoint is registered. Optional: the browser reports a completed
   * checkout and the server confirms it with Stripe, so a deployment without a webhook still
   * records every payment somebody stayed on the page for. The webhook is what records the ones
   * where they did not.
   */
  webhookSecret: string | null
}

export interface Config {
  database: DatabaseConfig
  toolpath: ToolpathConfig
  server: ServerConfig
  email: EmailConfig
  storage: StorageConfig
  stripe: StripeConfig | null
}

/**
 * Resolve the email settings, failing fast on a misconfigured Postmark driver.
 *
 * `console` is the default so an empty `.env` "sends" by logging, and nothing outbound leaves a
 * developer's machine unless they ask for it. `postmark` needs both a server token and a verified
 * `From` address — Postmark refuses an unverified sender — so a missing one is named at startup
 * rather than swallowed at the first send.
 */
const resolveEmail = (): EmailConfig => {
  const driver: EmailDriver = env.EMAIL_DRIVER === 'postmark' ? 'postmark' : 'console'
  if (driver === 'postmark') {
    const postmarkToken = optional(env.POSTMARK_SERVER_TOKEN)
    const from = optional(env.EMAIL_FROM)
    if (!postmarkToken) {
      throw new Error('EMAIL_DRIVER=postmark requires POSTMARK_SERVER_TOKEN to be set.')
    }
    if (!from) {
      throw new Error('EMAIL_DRIVER=postmark requires EMAIL_FROM (a Postmark-verified sender).')
    }
    return { driver, postmarkToken, from }
  }
  return { driver, postmarkToken: null, from: withDefault(env.EMAIL_FROM, 'quotes@localhost') }
}

/**
 * Resolve the storage settings, failing fast on a misconfigured S3 driver.
 *
 * `fs` is the default and writes artifacts to a local directory; it needs only the secret it signs
 * their links with. `s3` (which LocalStack and MinIO also speak) needs a bucket, and a missing one
 * is an operator's mistake worth naming at startup rather than at the first upload.
 */
const resolveStorage = (): StorageConfig => {
  if (env.STORAGE_DRIVER === 's3') {
    const bucket = optional(env.S3_BUCKET)
    if (!bucket) {
      throw new Error('STORAGE_DRIVER=s3 requires S3_BUCKET to be set.')
    }
    return {
      driver: 's3',
      bucket,
      region: withDefault(env.S3_REGION, 'us-east-1'),
      endpoint: optional(env.S3_ENDPOINT),
      forcePathStyle: flag(env.S3_FORCE_PATH_STYLE),
      accessKeyId: optional(env.S3_ACCESS_KEY_ID),
      secretAccessKey: optional(env.S3_SECRET_ACCESS_KEY),
    }
  }
  return {
    driver: 'fs',
    localDir: withDefault(env.STORAGE_LOCAL_DIR, './.storage'),
    signingSecret: optional(env.ARTIFACT_URL_SECRET),
  }
}

/** The public address (`APP_URL`), or null when unset; a value that is not one fails at startup. */
const resolveAppUrl = (): string | null => {
  const value = optional(env.APP_URL)
  return value === null ? null : parseAppUrl(value, 'APP_URL')
}

/**
 * Resolve the Stripe settings, or null when neither key is set.
 *
 * Half a configuration is refused at startup. A secret key alone would let the server open a
 * Checkout Session the browser could not mount; a publishable key alone would mount a form nothing
 * can open a session for. Either way the failure would land on a customer's payment page, which is
 * the worst place in the app to find out.
 */
const resolveStripe = (): StripeConfig | null => {
  const secretKey = optional(env.STRIPE_SECRET_KEY)
  const publishableKey = optional(env.STRIPE_PUBLISHABLE_KEY)
  if (!secretKey && !publishableKey) {
    return null
  }
  if (!secretKey || !publishableKey) {
    throw new Error(
      'Payments need both STRIPE_SECRET_KEY and STRIPE_PUBLISHABLE_KEY. Set both, or neither.',
    )
  }
  return { secretKey, publishableKey, webhookSecret: optional(env.STRIPE_WEBHOOK_SECRET) }
}

/** Parse the current environment into a startup configuration snapshot. */
export const readConfig = (): Config => ({
  database: {
    url: optional(env.DATABASE_URL),
    host: withDefault(env.DATABASE_HOST, 'localhost'),
    // 5434 keeps clear of a Postgres already on this machine's 5432.
    port: integer(env.DATABASE_PORT, 5434),
    username: withDefault(env.DATABASE_USERNAME, 'postgres'),
    password: withDefault(env.DATABASE_PASSWORD, 'postgres'),
    name: withDefault(env.DATABASE_NAME, 'quoting'),
    ssl: flag(env.DATABASE_SSL),
    sslCaFile: optional(env.DATABASE_SSL_CA_FILE),
    logging: flag(env.DATABASE_LOGGING),
  },
  toolpath: {
    apiUrl: withDefault(env.TOOLPATH_API_URL, 'https://api.toolpath.com'),
    configuredApiKey: optional(env.TOOLPATH_API_KEY),
    rateLimit: positive(env.TOOLPATH_API_RATE_LIMIT, 100),
  },
  server: {
    port: integer(env.PORT, 3000),
    appUrl: resolveAppUrl(),
    pendingImportMaxBytes: positive(env.PENDING_IMPORT_MAX_BYTES, 2 * 1024 ** 3),
    pendingImportClientMaxBytes: positive(env.PENDING_IMPORT_CLIENT_MAX_BYTES, 128 * 1024 ** 2),
  },
  email: resolveEmail(),
  storage: resolveStorage(),
  stripe: resolveStripe(),
})

export const config: Config = readConfig()

/** A comma-separated list, blanks dropped. */
const list = (value: string | undefined): Array<string> =>
  (value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0)

const required = (name: string, value: string | undefined): string => {
  const present = optional(value)
  if (!present) {
    throw new Error(`OIDC sign-in needs ${name}.`)
  }
  return present
}

/** OIDC sign-in from the `OIDC_*` settings and `APP_URL`, each missing one named. */
export const oidcFromEnv = (): SignIn => {
  const { appUrl } = config.server
  if (!appUrl) {
    throw new Error('OIDC sign-in needs APP_URL: the sign-in callback is built on it.')
  }
  return oidcSignIn({
    appUrl,
    issuer: required('OIDC_ISSUER', env.OIDC_ISSUER),
    clientId: required('OIDC_CLIENT_ID', env.OIDC_CLIENT_ID),
    clientSecret: required('OIDC_CLIENT_SECRET', env.OIDC_CLIENT_SECRET),
    scopes: optional(env.OIDC_SCOPES) ?? undefined,
    allowedEmails: list(env.OIDC_ALLOWED_EMAILS),
    allowedDomains: list(env.OIDC_ALLOWED_DOMAINS),
    allowAnyUser: flag(env.OIDC_ALLOW_ANY_USER),
    providerName: optional(env.OIDC_PROVIDER_NAME) ?? undefined,
  })
}

/** The sign-in the environment asks for: OIDC, open access, or none named. */
export type SignInRequest = 'oidc' | 'open' | null

/** The setting that asks for each sign-in, for error messages. */
export const REQUEST_SETTING = { oidc: 'OIDC sign-in', open: 'QUOTING_OPEN_ACCESS' } as const

/** Whether any OIDC setting is there: the operator means OIDC, so a missing one is named. */
const wantsOidc = (): boolean =>
  [env.OIDC_ISSUER, env.OIDC_CLIENT_ID, env.OIDC_CLIENT_SECRET].some(
    (value) => optional(value) !== null,
  )

/**
 * Which sign-in the environment asks for: the `OIDC_*` settings, or `QUOTING_OPEN_ACCESS=true`
 * (exactly "true", so a mistyped value fails closed). Asking for both is refused.
 */
export const signInRequested = (): SignInRequest => {
  const oidc = wantsOidc()
  const open = flag(env.QUOTING_OPEN_ACCESS)
  if (oidc && open) {
    throw new Error('Choose one: the OIDC_* settings, or QUOTING_OPEN_ACCESS=true, not both.')
  }
  if (oidc) {
    return 'oidc'
  }
  return open ? 'open' : null
}
