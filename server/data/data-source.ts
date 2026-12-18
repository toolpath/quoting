import 'reflect-metadata'
import { readFileSync } from 'node:fs'
import { DataSource, type DataSourceOptions, type MigrationInterface } from 'typeorm'
import { config } from '../config'
import { Baseline1793921127000 } from './migrations/1793921127000-Baseline'
import { PlanHierarchy1795500000000 } from './migrations/1795500000000-PlanHierarchy'
import { PartRowColors1797270471000 } from './migrations/1797270471000-PartRowColors'
import { PlanHierarchyRollout1797436000000 } from './migrations/1797436000000-PlanHierarchyRollout'
import { FeedOverride1797500000000 } from './migrations/1797500000000-FeedOverride'
import { Customer } from './entities/customer'
import { Workspace } from './entities/workspace'
import { Assembly } from './entities/assembly'
import { AssemblyShape } from './entities/assembly-shape'
import { Part } from './entities/part'
import { StockProfile } from './entities/stock-profile'
import { PartArtifact } from './entities/part-artifact'
import { EstimateProfile } from './entities/estimate-profile'
import { MachineProfile } from './entities/machine-profile'
import { Material } from './entities/material'
import { ImplicitToolLibrary } from './entities/implicit-tool-library'
import { ExplicitToolLibrary } from './entities/explicit-tool-library'
import { ExplicitToolLibraryVersion } from './entities/explicit-tool-library-version'
import { EngineToolLibrary } from './entities/engine-tool-library'
import { PartEstimate } from './entities/part-estimate'
import { PartFlag } from './entities/part-flag'
import { DfmRuleSet } from './entities/dfm-rule-set'
import { PartPlanDraft } from './entities/part-plan-draft'
import { Quote } from './entities/quote'
import { QuotePayment } from './entities/quote-payment'
import { QuotePurchaseOrder } from './entities/quote-purchase-order'
import { QuoteRevision } from './entities/quote-revision'
import { QuoteTemplate } from './entities/quote-template'
import { Tag } from './entities/tag'
import { QuoteTag } from './entities/quote-tag'
import { QuoteFile } from './entities/quote-file'
import { QuoteFilePart } from './entities/quote-file-part'
import { PendingImport } from './entities/pending-import'
import { Process } from './entities/process'
import { AuthSession } from './entities/auth-session'
import { AuthLoginAttempt } from './entities/auth-login-attempt'

/**
 * TypeORM DataSource for this app's Postgres database.
 *
 * Configured from the `DATABASE_*` settings. Defaults point at a local Postgres on 5434, clear of
 * one already on this machine's 5432.
 *
 * Entities and migrations are listed rather than globbed, which is where this departs from the
 * services repo: those packages are compiled CommonJS and resolve `${__dirname}/entities/*.js`
 * at runtime. This app is ESM and its server is bundled by Vite in development, so a runtime
 * glob would find nothing. Listing them costs one import per file and fails at type-check
 * rather than at connect time.
 */
const db = config.database

export type MigrationClass = new () => MigrationInterface

/** The app's own migrations. TypeORM runs them in the order of the timestamps in their names. */
export const APP_MIGRATIONS: Array<MigrationClass> = [
  Baseline1793921127000,
  PlanHierarchy1795500000000,
  PartRowColors1797270471000,
  PlanHierarchyRollout1797436000000,
  FeedOverride1797500000000,
]

const baseOptions: DataSourceOptions = {
  type: 'postgres',
  entities: [
    Workspace,
    Customer,
    MachineProfile,
    Material,
    StockProfile,
    ImplicitToolLibrary,
    ExplicitToolLibrary,
    ExplicitToolLibraryVersion,
    EngineToolLibrary,
    EstimateProfile,
    Quote,
    QuoteRevision,
    QuotePayment,
    QuotePurchaseOrder,
    Assembly,
    AssemblyShape,
    Part,
    PartEstimate,
    PartFlag,
    DfmRuleSet,
    PartPlanDraft,
    PartArtifact,
    QuoteTemplate,
    Tag,
    QuoteTag,
    QuoteFile,
    QuoteFilePart,
    PendingImport,
    Process,
    AuthSession,
    AuthLoginAttempt,
  ],
  // Schema is owned by migrations, never auto-sync.
  synchronize: false,
  logging: db.logging,
}

// Managed Postgres (RDS 15+ default parameter groups set rds.force_ssl=1) resets connections
// that arrive without TLS. Enable via DATABASE_SSL; local Postgres has none so it stays off.
// With DATABASE_SSL_CA_FILE pointing at the provider's CA bundle the server certificate is
// verified; without it the connection is encrypted but unauthenticated, because the RDS CA is
// not in the default trust store.
const resolveSsl = () => {
  if (!db.ssl) {
    return undefined
  }
  if (db.sslCaFile) {
    return { ca: readFileSync(db.sslCaFile, 'utf8'), rejectUnauthorized: true }
  }
  return { rejectUnauthorized: false }
}

const ssl = resolveSsl()
const sslOption = ssl === undefined ? {} : { ssl }

const dataSourceOf = (migrations: Array<MigrationClass>): DataSource =>
  new DataSource(
    db.url
      ? { ...baseOptions, migrations, url: db.url, ...sslOption }
      : {
          ...baseOptions,
          migrations,
          host: db.host,
          port: db.port,
          username: db.username,
          password: db.password,
          database: db.name,
          ...sslOption,
        },
  )

export const AppDataSource = dataSourceOf(APP_MIGRATIONS)

/**
 * A connection of its own to the app's database, to migrate it with the app's migrations and
 * `extraMigrations`: for an app built on this one that keeps tables of its own in the same
 * database. Only to run migrations with: the app serves its requests on `AppDataSource`.
 */
export const migrationSourceWith = (extraMigrations: Array<MigrationClass>): DataSource =>
  dataSourceOf([...APP_MIGRATIONS, ...extraMigrations])
