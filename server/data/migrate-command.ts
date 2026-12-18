import type { DataSource } from 'typeorm'
import { failure, log } from '../log'

/**
 * Applies the migrations of `dataSource` that its database has not run, or with `revert` rolls
 * the most recent one back. Opens the connection and closes it again.
 */
export const migrate = async (dataSource: DataSource, { revert }: { revert: boolean }) => {
  await dataSource.initialize()
  try {
    if (revert) {
      await dataSource.undoLastMigration()
      log.info('Reverted the last migration')
      return
    }
    const applied = await dataSource.runMigrations()
    log.info('Migrations applied', { applied: applied.map((migration) => migration.name) })
  } finally {
    await dataSource.destroy()
  }
}

/** Whether the command line asks for the last migration to be rolled back (`migrate.ts revert`). */
export const revertAsked = (): boolean => process.argv[2] === 'revert'

/**
 * Ends a migration command: a failure is logged and exits non-zero, so a deploy step stops rather
 * than start an app against a schema that was never made.
 */
export const exitOnFailure = (command: Promise<void>): void => {
  command.catch((error: unknown) => {
    log.error('Migrations failed', failure(error))
    process.exit(1)
  })
}
