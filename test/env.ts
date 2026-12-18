/**
 * The settings every test run starts with: those the server has no default for, and those whose
 * default must not be used in a test. The Vitest configs (this app's, and those of a package that
 * runs it, by `@toolpath/quoting-app/test/env.ts`) pass it as `test.env`. Data only: a config file
 * imports it before anything is built.
 *
 * `TOOLPATH_API_URL` defaults to Toolpath's production API, so a test that reaches the Engine
 * without a mock gets a refused connection here (port 9 is discard) instead of a production call.
 */
export const TEST_ENV = {
  ARTIFACT_URL_SECRET: 'test-artifact-url-secret',
  TOOLPATH_API_URL: 'http://127.0.0.1:9',
}
