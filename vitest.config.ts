import react from '@vitejs/plugin-react'
import { configDefaults, defineConfig } from 'vitest/config'
import { TEST_ENV } from './test/env'
import { dedupe } from './vite.dedupe'

/*
  Two projects, so each kind of test gets the environment it needs and no more:

  - `unit`  pure logic and server code, in Node. Fast; no browser.
  - `dom`   React components (`.test.tsx` under `src/`), in jsdom with Testing Library.

  This config does not read `vite.config.ts`, so each project dedupes the shared libraries itself
  (`vite.dedupe.ts`).
*/
/**
 * Installed from npm, the `@toolpath` packages are built files Node's ESM loader refuses (the UI
 * kit imports a package directory; the viewer's camera-controls loses its CommonJS default). So
 * Vite transforms them, the way the app's own bundle does. Vitest matches these patterns against
 * the resolved file path (`…/node_modules/@toolpath/ui/dist/…`), not the import name, so they
 * must not start with `^`.
 */
const toolpathPackages = [/@toolpath\//, /@table-library/]

export default defineConfig({
  test: {
    reporters: process.env.CI ? ['default', 'json'] : ['default'],
    outputFile: { json: '.turbo/vitest-results.json' },
    projects: [
      {
        resolve: { dedupe },
        test: {
          name: 'unit',
          pool: 'threads',
          environment: 'node',
          env: TEST_ENV,
          // Server `.tsx` too: the email templates and quote renderers are tested in Node, where they run.
          include: [
            'src/**/*.test.ts',
            'server/**/*.test.{ts,tsx}',
            'src/quote-templates/**/*.test.tsx',
          ],
          // Those need a real Postgres (`vitest.integration.config.ts`).
          exclude: [...configDefaults.exclude, 'server/**/*.integration.test.ts'],
          setupFiles: ['test/setup-unit.ts'],
          server: { deps: { inline: toolpathPackages } },
        },
      },
      {
        plugins: [react()],
        resolve: { dedupe },
        test: {
          name: 'dom',
          pool: 'threads',
          // Bundle the large icon graph once; each test file stays isolated.
          deps: {
            optimizer: {
              client: {
                enabled: true,
                include: ['@phosphor-icons/react'],
              },
            },
          },
          environment: 'jsdom',
          // Let Vitest install jsdom's storage globals on Node versions that provide their own.
          execArgv: process.allowedNodeEnvironmentFlags.has('--no-experimental-webstorage')
            ? ['--no-experimental-webstorage']
            : [],
          // This project drives real page and popup interactions on shared CI runners.
          testTimeout: 30_000,
          include: ['src/**/*.test.tsx'],
          exclude: ['src/quote-templates/**', 'node_modules/**'],
          setupFiles: ['test/setup-dom.ts'],
          server: { deps: { inline: toolpathPackages } },
        },
      },
    ],
  },
})
