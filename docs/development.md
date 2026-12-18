# Development

React, Vite and React Router run the browser app; Hono serves its API, with TypeORM and Postgres
for app-owned data. The UI uses `@toolpath/ui`, `@toolpath/viewer` and Tailwind. Development serves
the browser and `/api/*` on one origin; production serves the built browser app from the Hono
server.

## Development commands {#commands}

Run in this folder:

| Command                                | Purpose                                                     |
| -------------------------------------- | ----------------------------------------------------------- |
| `pnpm dev:host`                        | Vite and Hono on the host                                   |
| `pnpm build` / `pnpm start`            | Build browser assets / run the production server            |
| `pnpm check-types`                     | TypeScript without emitting files                           |
| `pnpm lint`                            | oxlint: the shared rules; nothing from a hosted layer       |
| `pnpm test` / `pnpm test:ci`           | All Vitest tests once (Node and jsdom) / the same, coverage |
| `pnpm test:integration`                | The tests on a real Postgres                                |
| `pnpm exec vitest run <path>`          | Focused tests                                               |
| `pnpm migrate` / `pnpm migrate:revert` | Apply pending migrations / revert the last one              |

Tests do not provide live Engine or WebGL verification. There is no end-to-end test command.

## Source map {#source-map}

| Area                                 | Starting points                                                                                               |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| Browser / session / app API          | `src/app.tsx`, `src/session.ts`, `src/api.ts`                                                                 |
| Quotes, stages and revisions         | `src/quotes/`, `@toolpath/quoting`, `server/lib/quotes.ts`, `server/lib/quote-writes.ts`                      |
| Planning / background processing     | `src/plan/`, `@toolpath/plan`, `server/lib/part-plan-drafts.ts`, `server/lib/part-pipeline.ts`                |
| Estimates / viewer                   | `src/estimate/domain.ts`, `src/estimate/part-viewer.tsx`, `src/viewer/`                                       |
| Template system / editor             | `src/quote-templates/`, `src/templates/`, `server/lib/quote-presentation.ts`                                  |
| Customer orders / pricing            | `src/pay/`, `src/quotes/quote-lines.ts`, `server/lib/payments.ts`, `server/lib/purchase-orders.ts`            |
| Workspace scoping / upstream API     | `server/lib/authorize.ts`, `server/lib/workspaces.ts`, `server/lib/only-workspace.ts`, `server/lib/engine.ts` |
| Configuration / routes / persistence | `server/config.ts`, `server/app.ts`, `server/routes/`, `server/data/`                                         |
| Help and documentation               | `src/docs/` (the places in these docs the app links to, and its Learn more links), `docs/`                    |

New entities and migrations must be registered explicitly in `server/data/data-source.ts`; schema
changes use migrations, not TypeORM auto-sync. The first migration is the baseline, which makes
the whole schema; a migration that has shipped is never edited. Agent guidance is in
[AGENTS.md](../AGENTS.md).
