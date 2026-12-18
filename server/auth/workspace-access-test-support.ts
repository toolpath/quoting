import { vi } from 'vitest'
import type { SessionRoutes, WorkspaceAccess } from './workspace-access'

const NO_SESSION = { error: 'not_found', message: 'No session here.' }

/**
 * A workspace access that serves many organizations and opens none of them, unless `overrides` says
 * otherwise: what payments and routes ask of a hosted workspace access, with none of its sign-in.
 * Each member is a `vi.fn`, so a test can read its calls.
 */
export const manyWorkspacesAccess = (
  overrides: Partial<WorkspaceAccess> = {},
): WorkspaceAccess => ({
  servesOne: false,
  keyWorkspace: vi.fn(() => Promise.resolve({ outcome: 'unavailable' as const })),
  checkSignIn: vi.fn(),
  resolver: vi.fn(() => ({ resolve: () => Promise.resolve({ kind: 'signed-out' as const }) })),
  admission: vi.fn(() => null),
  session: vi.fn((): SessionRoutes => ({
    current: (c) => Promise.resolve(c.json(NO_SESSION, 404)),
    paste: (c) => Promise.resolve(c.json(NO_SESSION, 404)),
  })),
  ...overrides,
})
