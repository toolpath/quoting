import './env'
import app from './index'
import { refuseSeveralWorkspaces, SeveralWorkspaces } from './lib/only-workspace'
import { failure, log } from './log'
import { serveQuoting } from './serve'

/**
 * The app serves one workspace: on a database that holds more, it says how to fix that and does not
 * start. A database it cannot ask yet does not stop it: requests answer for that, as they always
 * have, until the database is there.
 */
const refuseDatabaseOfSeveralWorkspaces = async (): Promise<void> => {
  try {
    await refuseSeveralWorkspaces()
  } catch (error) {
    if (error instanceof SeveralWorkspaces) {
      log.error(error.message)
      process.exit(1)
    }
    log.warn('The database could not be checked at startup', failure(error))
  }
}

// The app in production, serving the one organization of TOOLPATH_API_KEY (`pnpm start`).
await refuseDatabaseOfSeveralWorkspaces()
serveQuoting(app)
