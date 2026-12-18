/**
 * Load `.env` into `process.env`, if there is one.
 *
 * Vite reads `.env` for the browser build, but the Hono server is Node and gets nothing from
 * that, so without this the file documented in `.env.example` would configure half the app and
 * silently not the other half.
 *
 * `process.loadEnvFile` leaves variables that are already set alone, so a real environment — a
 * container, a deploy, a `TOOLPATH_API_KEY=… pnpm start` — always wins over the file.
 *
 * Imported for its effect, first, by every entry point that then reads configuration: the server
 * entries and the migration runner. Modules read their settings at import time, so this has to
 * run before they are evaluated.
 */
try {
  process.loadEnvFile()
} catch (_error) {
  // No `.env`, which is the supported default: every setting has one.
}
