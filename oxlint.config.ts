import { createOxlintConfig } from '@toolpath/dev-config/oxlint'
import { defineConfig } from 'oxlint'

/*
  The shared rules of Toolpath's public packages (`@toolpath/dev-config`), with React, plus one
  boundary: the app never imports from a hosted layer. Code that exists because a deployment serves
  many organizations lives in that deployment's own `hosted/` folders (Toolpath's are a package of
  its own), which start this app and pass their parts in as createQuotingServer's options and
  startQuotingApp's slots, never the other way round.

  The shared rule `toolpath/no-relative-packages` covers every import that leaves the app by a
  relative path: it resolves the import and refuses it when the file's nearest `package.json` is
  not the app's own. That takes in another app or package of a repository the app sits in, and
  any folder of that repository outside the app, at any depth. A fork has none of the repository
  around it, so the app takes the packages beside it by name (`@toolpath/ui`), as a fork installs
  them.
*/

const HOSTED_IMPORT = {
  group: ['**/hosted', '**/hosted/**'],
  message:
    'The app never imports from a hosted/ folder. A hosted layer passes its parts in as ' +
    'createQuotingServer options and startQuotingApp slots.',
}

const shared = createOxlintConfig({ react: true })

export default defineConfig({
  ...shared,
  rules: {
    ...shared.rules,
    'no-restricted-imports': ['error', { patterns: [HOSTED_IMPORT] }],
  },
  overrides: [
    ...(shared.overrides ?? []),
    // An applied migration is never edited, so its `down` that refuses stays `async`.
    { files: ['server/data/migrations/**'], rules: { 'typescript/require-await': 'off' } },
    // The documentation site is built, never run with the app, so it uses development packages.
    {
      files: ['docs/.vitepress/**'],
      rules: { 'import-x-js/no-extraneous-dependencies': ['error', { devDependencies: true }] },
    },
  ],
})
