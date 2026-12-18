// @vitest-environment jsdom
import { act, render } from '@testing-library/react'
import { createRef, useEffect } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ViewerPrefsProvider, useViewerPrefs } from '../common/viewer-prefs-context'
import { ViewerHost } from './viewer-canvas'
import type * as ViewerModule from '@toolpath/viewer'

/*
  The canvas host hands the viewer the person's mouse-control prefs: which scheme and whether the
  orbit goes over the top. A stand-in viewer records what it is given.
*/

const drawn = vi.hoisted(() => ({
  props: null as { controls?: string; freeOrbit?: boolean } | null,
}))

vi.mock('@toolpath/viewer', async (importOriginal) => ({
  ...(await importOriginal<typeof ViewerModule>()),
  Viewer: (props: { controls?: string; freeOrbit?: boolean }) => {
    drawn.props = props
    return null
  },
  ViewCube: () => null,
}))

let setPrefs: ReturnType<typeof useViewerPrefs>['update']
const Capture = () => {
  const { update } = useViewerPrefs()
  useEffect(() => {
    setPrefs = update
  }, [update])
  return null
}

beforeEach(() => {
  drawn.props = null
  window.localStorage.clear()
})

describe('ViewerHost', () => {
  it('draws the viewer with the saved control scheme and orbit, and follows a change to them', () => {
    window.localStorage.setItem(
      'viewerPrefs',
      JSON.stringify({ controls: 'fusion', freeOrbit: false }),
    )
    render(
      <ViewerPrefsProvider>
        <Capture />
        <ViewerHost viewerRef={createRef()}>{null}</ViewerHost>
      </ViewerPrefsProvider>,
    )
    expect(drawn.props).toMatchObject({ controls: 'fusion', freeOrbit: false })

    act(() => setPrefs({ controls: 'solidworks', freeOrbit: true }))
    expect(drawn.props).toMatchObject({ controls: 'solidworks', freeOrbit: true })
  })
})
