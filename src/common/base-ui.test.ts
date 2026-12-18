import { createRequire } from 'node:module'
import { dirname } from 'node:path'
import { describe, expect, it } from 'vitest'
import app from '../../package.json'

/*
  `Modal` and the upload table's crib cell use base-ui directly, beside the kit's dropdowns, which
  use it too. Escape closing an open dropdown before its dialog, and a press outside closing only the
  dropdown, work only while both are one copy of base-ui: two copies don't know of each other's
  popups. So the app pins the version the kit uses, and this fails when the kit moves on without it.
*/
const require = createRequire(import.meta.url)

describe('base-ui', () => {
  it('is pinned to the version the UI kit depends on', () => {
    const kit = require('@toolpath/ui/package.json') as { dependencies: Record<string, string> }
    expect(app.dependencies['@base-ui/react']).toBe(kit.dependencies['@base-ui/react'])
  })

  it('is installed once, the copy the UI kit uses being the app’s', () => {
    const kitDirectory = dirname(require.resolve('@toolpath/ui/package.json'))
    expect(require.resolve('@base-ui/react/package.json', { paths: [kitDirectory] })).toBe(
      require.resolve('@base-ui/react/package.json'),
    )
  })
})
