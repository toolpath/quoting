import { DataSource } from 'typeorm'
import { config } from '../config'

/*
  What the integration tests share: a connection to the Postgres the app's configuration points
  at, on which each test makes and drops a scratch database of its own. Tests only.
*/

/** Where the app's own configuration points: `DATABASE_*`, as CI sets them, or `DATABASE_URL`. */
const connectionOf = ({ url, host, port, username, password } = config.database) => {
  if (!url) {
    return { host, port, username, password }
  }
  const parsed = new URL(url)
  return {
    host: parsed.hostname,
    port: Number(parsed.port || 5432),
    username: decodeURIComponent(parsed.username),
    password: decodeURIComponent(parsed.password),
  }
}
export const connection = connectionOf()

/** Runs `work` against the `postgres` maintenance database on the same server. */
export const withAdmin = async (work: (admin: DataSource) => Promise<unknown>): Promise<void> => {
  const admin = await new DataSource({
    type: 'postgres',
    ...connection,
    database: 'postgres',
  }).initialize()
  try {
    await work(admin)
  } finally {
    await admin.destroy()
  }
}
