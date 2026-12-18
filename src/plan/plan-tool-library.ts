import type { EnginePlan } from '@toolpath/plan'

/**
 * One uploaded (Fusion) tool library a plan was sent with, as this app knows it: Toolpath names it
 * by its own id, which the server reads back to the workspace's library and version
 * (`planToolLibraries`). App state, so it is this app's type, not `@toolpath/plan`'s.
 */
export interface PlanToolLibrary {
  name: string
  /** Which upload of the library it was, from 1; null where the app has no record of it. */
  version: number | null
  /**
   * How many of the plan's tools came from it. Absent from a copy of a plan stored before plans
   * said it.
   */
  used?: number
  /** Whether the library has been deleted since; as of when it was kept, in a stored copy. */
  deleted: boolean
  /**
   * The library's latest version, where it is later than the one planned with; else null. As of
   * when it was kept, in a stored copy.
   */
  newerVersion: number | null
}

/**
 * Toolpath's plan as the Plan page reads it (`/api/parts/:id/engine-plan`): with each uploaded tool
 * library it was sent with, in Toolpath's order. Empty, or absent from a copy kept before plans said
 * it, for a plan sent with none.
 */
export type EnginePlanWithLibraries = EnginePlan & {
  toolLibraries?: ReadonlyArray<PlanToolLibrary>
}

/** A plan's uploaded tool libraries: none with no plan, or from a copy that does not say. */
export const toolLibrariesOf = (
  plan: Pick<EnginePlanWithLibraries, 'toolLibraries'> | null,
): ReadonlyArray<PlanToolLibrary> => plan?.toolLibraries ?? []
