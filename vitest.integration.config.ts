import { defineConfig } from 'vitest/config'
import { TEST_ENV } from './test/env'

/*
  Integration tests only: they need a real Postgres, reached with the `DATABASE_*` settings (by
  default `localhost:5434`, `postgres` / `postgres`), and `vitest.config.ts` leaves them out, so
  `pnpm test` needs none. Each makes and drops a scratch database of its own on that server. Run
  with `pnpm test:integration`.

  `passWithNoTests` is off: this config exists to run these files, so finding none is a mistake.
*/
export default defineConfig({
  test: {
    name: 'integration',
    environment: 'node',
    env: TEST_ENV,
    include: ['server/**/*.integration.test.ts'],
    passWithNoTests: false,
    // A scratch database made and migrated for each file: slower than a unit test.
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
})
