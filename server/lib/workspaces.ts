import { errorName } from '../log'
import type { EntityManager } from 'typeorm'
import { apiKeyStart } from './api-key'
import { Workspace } from '../data/entities/workspace'
import { outageLog } from './outage-log'
import { ensureDefaultProfiles, seedDfmRuleSets } from './profiles'
import { seedDefaultProcess } from './processes'
import { seedTags } from './tags'
import { UUID } from './uuid'
import { verifyApiKey, type KeyStatus, type KeyVerification } from './verify-key'

/** The workspace as the browser sees it, with the prefix of the key it is using. */
export interface WorkspaceSummary {
  id: string
  keyStart: string
  createdAt: string
}

export const toWorkspaceSummary = (
  workspace: Pick<Workspace, 'id' | 'createdAt'>,
  keyStart: string,
): WorkspaceSummary => ({
  id: workspace.id,
  keyStart,
  createdAt: workspace.createdAt.toISOString(),
})

/**
 * What a key opens: its workspace, with the key's display prefix and the Toolpath organization that
 * workspace is, where known; a rejection, with the key's status; or `unavailable` where Toolpath
 * could not say whether the key works or whose it is.
 */
export type KeyWorkspace =
  | { outcome: 'resolved'; workspace: Workspace; keyStart: string; toolpathOrgId: string | null }
  | { outcome: 'rejected'; status: KeyStatus }
  | { outcome: 'unavailable' }

/** Verifies a key with Toolpath and finds the workspace it works in. `signIn`: as a sign-in. */
export type ResolveKeyWorkspace = (apiKey: string, as: { signIn: boolean }) => Promise<KeyWorkspace>

/** A key Toolpath accepts, with what Toolpath said of it. */
export interface VerifiedKey {
  apiKey: string
  /**
   * Whose key it is: its Toolpath organization and Toolpath's id for the key. Null from an Engine
   * too old to name both.
   */
  identity: { toolpathOrgId: string; keyId: string } | null
  /** The key's display prefix. */
  keyStart: string
}

/** The workspace a key works in, and the Toolpath organization that workspace is, where known. */
export interface KeyedWorkspace {
  workspace: Workspace
  toolpathOrgId: string | null
}

/**
 * Finds the workspace a verified key works in, making it where it may. Null where the key has none
 * and none may be made for it. `signIn`: the key is signing in, not sending a data request.
 */
export type WorkspaceOfKey = (
  key: VerifiedKey,
  as: { signIn: boolean },
) => Promise<KeyedWorkspace | null>

/** Logs that Toolpath could not check a key, at most once a minute while the outage lasts. */
const logOutage = outageLog('Toolpath key verification unavailable')

/** What Toolpath said of a key it accepts. Its identity is taken only whole, and well-formed. */
const verifiedKeyOf = (apiKey: string, verification: KeyVerification): VerifiedKey => {
  const { orgId, keyId } = verification
  const named = orgId !== undefined && keyId !== undefined && UUID.test(orgId) && UUID.test(keyId)
  return {
    apiKey,
    identity: named ? { toolpathOrgId: orgId, keyId } : null,
    keyStart: verification.keyPrefix ?? apiKeyStart(apiKey),
  }
}

/**
 * Verify a key with Toolpath and resolve its workspace with `workspaceOfKey`: the one path in for a
 * sign-in and for every data request (`workspaceForRequest`), so a key revoked in the portal stops
 * working here on its next request. With Toolpath unreachable the answer is `unavailable`, never a
 * local lookup.
 *
 * Which workspace a key works in is the workspace access's to say (`WorkspaceAccess.keyWorkspace`):
 * the one workspace of an app that serves one (`onlyWorkspace`), or whatever a deployment that
 * serves many brings.
 *
 * A sign-in (`signIn`) also bumps the workspace's `lastSeenAt` and gives it any default profile it
 * lacks. A data request does neither.
 */
export const resolveKeyWorkspaceBy =
  (workspaceOfKey: WorkspaceOfKey): ResolveKeyWorkspace =>
  async (apiKey, { signIn }) => {
    let verification: KeyVerification
    try {
      verification = await verifyApiKey(apiKey)
    } catch (error) {
      // Toolpath was unreachable or answered something unexpected. Never reported as a rejection:
      // a stored key must survive an outage instead of being signed out by one, and a configured
      // key must not be called misconfigured because a network was down.
      logOutage({ errorName: errorName(error) })
      return { outcome: 'unavailable' }
    }
    if (!verification.valid) {
      return { outcome: 'rejected', status: verification.status }
    }
    const key = verifiedKeyOf(apiKey, verification)
    const keyed = await workspaceOfKey(key, { signIn })
    if (!keyed) {
      return { outcome: 'unavailable' }
    }
    if (signIn) {
      await recordSignIn(keyed.workspace.id)
    }
    return { outcome: 'resolved', keyStart: key.keyStart, ...keyed }
  }

/** A sign-in to a workspace: its last sign-in bumped and its default profiles made. */
const recordSignIn = async (workspaceId: string): Promise<void> => {
  await Workspace.update({ id: workspaceId }, { lastSeenAt: new Date() })
  // Every workspace needs something to price with. Doing it on every sign-in rather than only on
  // creation is what gives a workspace created before profiles existed its first of each.
  await ensureDefaultProfiles(workspaceId)
}

/**
 * Add a workspace, empty, in `manager`'s transaction: its id. `seedNewWorkspace` gives it what it
 * starts with, once whoever adds it knows the workspace is theirs to keep.
 */
export const addWorkspace = async (manager: EntityManager): Promise<string> => {
  const added = await manager.query<Array<{ id: string }>>(
    `INSERT INTO "workspaces" ("lastSeenAt") VALUES (now()) RETURNING "id"`,
  )
  return added[0]!.id
}

/**
 * What a new workspace starts with, in its creating transaction: default profiles, DFM rules, tags
 * and a process. Only a new workspace is given the rules, tags and process — a shop that deleted
 * them did not want them back.
 */
export const seedNewWorkspace = async (
  workspaceId: string,
  manager: EntityManager,
): Promise<void> => {
  await ensureDefaultProfiles(workspaceId, manager)
  await seedDfmRuleSets(workspaceId, manager)
  await seedTags(workspaceId, manager)
  // Last, made of the profiles seeded above.
  await seedDefaultProcess(workspaceId, manager)
}
