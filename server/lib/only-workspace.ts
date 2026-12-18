import type { DataSource } from 'typeorm'
import { getDb } from '../data/db'
import { Workspace } from '../data/entities/workspace'
import {
  addWorkspace,
  resolveKeyWorkspaceBy,
  seedNewWorkspace,
  type WorkspaceOfKey,
} from './workspaces'

/**
 * The database holds more than one workspace, and this app serves one: it cannot say which is its
 * own. A database from before an app had exactly one workspace, or one that an app serving many has
 * used.
 */
export class SeveralWorkspaces extends Error {
  constructor() {
    super(
      'This database holds more than one workspace, and this app serves one. Point DATABASE_NAME (or DATABASE_URL) at a database of its own, or keep the workspace that holds your quotes and customers and delete the other rows of "workspaces": deleting a workspace deletes every quote, customer and profile in it.',
    )
    this.name = 'SeveralWorkspaces'
  }
}

/** Serializes making the one workspace across every replica: two first requests make one. */
const ONLY_WORKSPACE_LOCK = [5525577, 2] as const

/** The workspaces there are, up to two: enough to tell none, one and several apart. */
const firstTwoWorkspaces = (): Promise<Array<Workspace>> =>
  Workspace.find({ order: { createdAt: 'ASC' }, take: 2 })

/**
 * Make and seed the one workspace, in one transaction, unless a request that got there first has.
 */
const makeOnlyWorkspace = (db: DataSource): Promise<Workspace> =>
  db.transaction(async (manager) => {
    await manager.query('SELECT pg_advisory_xact_lock($1, $2)', [...ONLY_WORKSPACE_LOCK])
    const [made] = await manager.find(Workspace, { take: 1 })
    if (made) {
      return made
    }
    const workspaceId = await addWorkspace(manager)
    await seedNewWorkspace(workspaceId, manager)
    return manager.findOneByOrFail(Workspace, { id: workspaceId })
  })

/**
 * The workspace of an app that serves one organization: the only one its database holds, made and
 * seeded the first time anything asks. Whichever working key the app is configured with opens it,
 * so moving the app to another key keeps its quotes.
 *
 * Throws {@link SeveralWorkspaces} where the database holds more than one.
 */
export const onlyWorkspace: WorkspaceOfKey = async (key) => {
  const db = await getDb()
  const workspaces = await firstTwoWorkspaces()
  if (workspaces.length > 1) {
    throw new SeveralWorkspaces()
  }
  return {
    workspace: workspaces[0] ?? (await makeOnlyWorkspace(db)),
    toolpathOrgId: key.identity?.toolpathOrgId ?? null,
  }
}

/**
 * Verifies a key with Toolpath and, where it works, opens the app's one workspace
 * (`onlyWorkspace`).
 */
export const resolveOnlyWorkspaceKey = resolveKeyWorkspaceBy(onlyWorkspace)

/**
 * Throws {@link SeveralWorkspaces} where the database holds more than one workspace: asked before
 * the app serves anything (`server/prod.ts`), so it refuses to start on a database it cannot serve.
 */
export const refuseSeveralWorkspaces = async (): Promise<void> => {
  await getDb()
  if ((await firstTwoWorkspaces()).length > 1) {
    throw new SeveralWorkspaces()
  }
}
