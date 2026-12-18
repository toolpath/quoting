import { afterEach } from 'vitest'
import { engineBudget } from '../server/lib/engine-budget'

// The Engine API's per-key budget is the process's: a test's requests, or a 429 it answered, would
// otherwise hold up the next test's under the same key.
afterEach(() => {
  engineBudget.clear()
})
