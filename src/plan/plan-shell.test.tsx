import { act, render, screen, waitFor } from '@testing-library/react'
import { useEffect, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PartSummary } from '../api'
import { UnitsProvider } from '../common/units-context'
import { ViewerPrefsProvider } from '../common/viewer-prefs-context'
import { forgetPartReports, readPartReport } from '../estimate/part-reports'
import { PartViewer } from '../estimate/part-viewer'
import type { AssemblyRound, AssemblyToolState } from '../estimate/viewer-toolbar-controls'
import type { AssemblyExplodeButton } from '../viewer/assembly-tools'
import type { PlanCanvasProps } from '../viewer/plan-canvas'
import { PlanShell } from './plan-shell'
import { Dialog } from '@toolpath/ui'
import '../../test/helpers/ui-matchers'
import type * as ApiModule from '../api'
import type * as ToolpathViewerModule from '@toolpath/viewer'

/*
  The Plan page's shell: one viewer for the assembly, and the part planned published into it by its
  own page (`PartViewer`) as props and data. A stand-in canvas whose props and mounts say what is
  drawn; the real part viewer around it, its toolbar a stand-in; reports as the server serves them.
*/

const stub = vi.hoisted(() => ({
  /** What the canvas was handed, each time it was drawn. */
  drawn: [] as Array<PlanCanvasProps>,
  /** How many times the canvas was mounted. */
  mounts: 0,
  reads: [] as Array<string>,
  /** The Assembly toggle the active part's toolbar was handed last. */
  assembly: undefined as AssemblyRound | undefined,
  /** Whether the package's `assemblyControl` offered the Assembly button, last. */
  offered: false,
  /** The assembly's Explode, as assembly mode's bar was handed it last. */
  explode: undefined as AssemblyExplodeButton | undefined,
  /** Assembly mode's bar's grid and axes, and how it turns them, last. */
  tools: undefined as AssemblyToolState | undefined,
  onTools: undefined as ((next: AssemblyToolState) => void) | undefined,
}))

vi.mock('../viewer/plan-canvas', () => ({
  PlanCanvas: (props: PlanCanvasProps) => {
    stub.drawn.push(props)
    useEffect(() => {
      stub.mounts += 1
    }, [])
    return <div data-testid="canvas" />
  },
}))
vi.mock('../api', async (original) => ({
  ...(await original<typeof ApiModule>()),
  fetchPartMesh: async () => new Promise(() => undefined),
  // The parts' plan drafts, which this is not about: never read.
  fetchPlanDraft: async () => new Promise(() => undefined),
  fetchPartReport: async (partId: string) => {
    stub.reads.push(partId)
    return { partId, regions: [{ triangleEnd: 4 }], meshTriangleCount: 4 }
  },
}))
vi.mock('../estimate/viewer-tools', async () => {
  const { assemblyControl } = await vi.importActual<typeof ToolpathViewerModule>('@toolpath/viewer')
  return {
    ViewerTools: ({ assembly }: { assembly?: AssemblyRound }) => {
      stub.assembly = assembly
      stub.offered =
        assembly !== undefined &&
        assemblyControl(
          assembly.round.map((id) => ({ id })),
          assembly.subject,
          assembly,
        ) !== undefined
      return <div data-testid="toolbar" />
    },
  }
})
vi.mock('../viewer/assembly-tools', () => ({
  AssemblyTools: ({
    explode,
    state,
    onChange,
  }: {
    explode: AssemblyExplodeButton
    state: AssemblyToolState
    onChange: (next: AssemblyToolState) => void
  }) => {
    stub.explode = explode
    stub.tools = state
    stub.onTools = onChange
    return <div data-testid="assembly-toolbar" />
  },
}))
vi.mock('../viewer/part-hover-card', () => ({ PartHoverCard: () => null }))
vi.mock('../viewer/playback-bar', () => ({ PlaybackBar: () => null }))

const member = (id: string, count = 1) =>
  ({
    id,
    name: id,
    assemblyId: 'a1',
    count,
    directionsVersion: 0,
    state: { kind: 'priced', review: 'new', edited: false },
  }) as unknown as PartSummary
const BRACKET = member('p1', 4)
const BOLT = member('bolt', 2)
const PARTS = [BRACKET, BOLT]

const SELECTION = ['pocket']

/** The shell with the part `activeId` planned, its page publishing it; null, assembly mode. */
const shell = (
  activeId: string | null,
  {
    assembly = true,
    parts = PARTS,
    onPickPart = () => undefined,
    stockPartId = null,
  }: {
    assembly?: boolean
    parts?: ReadonlyArray<PartSummary>
    onPickPart?: (part: PartSummary) => void
    stockPartId?: string | null
  } = {},
): ReactNode => (
  <Dialog.Provider>
    <UnitsProvider>
      <ViewerPrefsProvider>
        <PlanShell
          parts={parts}
          assembly={assembly}
          activeId={activeId}
          onPickPart={onPickPart}
          locked={false}
        >
          {activeId ? (
            <PartViewer
              key={activeId}
              partId={activeId}
              analysis="ready"
              reportKey=":0"
              selection={SELECTION}
              stockPartId={stockPartId}
            />
          ) : null}
        </PlanShell>
      </ViewerPrefsProvider>
    </UnitsProvider>
  </Dialog.Provider>
)

const last = () => stub.drawn.at(-1)!
const reportOf = (props: PlanCanvasProps) =>
  (props.part?.scene?.report as { partId: string } | undefined)?.partId

beforeEach(() => {
  stub.drawn = []
  stub.mounts = 0
  stub.reads = []
  stub.assembly = undefined
  stub.offered = false
  stub.explode = undefined
  stub.tools = undefined
  stub.onTools = undefined
  localStorage.clear()
  forgetPartReports()
})

describe('the part planned, published by its page', () => {
  it('is drawn from what its page hands over: its part, overlays and handlers', async () => {
    const shown = render(shell('p1', { stockPartId: 'bolt' }))
    await waitFor(() => expect(reportOf(last())).toBe('p1'))
    expect(last().activeId).toBe('p1')
    expect(last().part).toMatchObject({ partId: 'p1', stockPartId: 'bolt' })
    expect(last().part!.scene!.selection).toBe(SELECTION)
    expect(last().assembly).toBe(true)
    expect(last().parts).toBe(PARTS)
    // Its toolbar over the shell's canvas, not in the page's own place.
    const toolbar = await screen.findByTestId('toolbar')
    expect(shown.container.firstElementChild!.contains(toolbar)).toBe(true)
  })

  it('is drawn at once from a report already read, with no wait and no read', async () => {
    await readPartReport('p1', ':0')
    stub.reads = []
    render(shell('p1'))
    await screen.findByTestId('canvas')
    expect(
      stub.drawn.filter((props) => props.part).every((props) => reportOf(props) === 'p1'),
    ).toBe(true)
    expect(reportOf(stub.drawn.find((props) => props.part)!)).toBe('p1')
    // Read again by neither its page nor its host; the other part's host reads its own, ahead.
    expect(stub.reads).not.toContain('p1')
  })

  it('is taken back as its page goes', async () => {
    const shown = render(shell('p1'))
    await waitFor(() => expect(reportOf(last())).toBe('p1'))
    shown.rerender(shell(null))
    expect(last().part).toBeNull()
    expect(last().activeId).toBeNull()
  })
})

describe('one viewer across the assembly’s parts and modes', () => {
  it('is mounted once, and never handed one part’s id with the other’s report', async () => {
    await Promise.all([readPartReport('p1', ':0'), readPartReport('bolt', ':0')])
    const shown = render(shell(null))
    await screen.findByTestId('canvas')
    // Assembly mode to a part, to another, and back.
    shown.rerender(shell('p1'))
    await waitFor(() => expect(reportOf(last())).toBe('p1'))
    const switched = stub.drawn.length
    shown.rerender(shell('bolt'))
    await waitFor(() => expect(reportOf(last())).toBe('bolt'))
    const across = stub.drawn.slice(switched)
    shown.rerender(shell(null))
    await act(async () => undefined)
    expect(stub.mounts).toBe(1)
    for (const props of stub.drawn) {
      if (props.part?.scene) {
        expect(reportOf(props)).toBe(props.part.partId)
      }
    }
    // The switch drew the part going until the part coming published: never neither.
    expect(across.map((props) => props.part?.partId)).not.toContain(undefined)
    expect(last()).toMatchObject({ activeId: null, part: null })
  })

  it('opens a part picked on the model in assembly mode', async () => {
    const onPickPart = vi.fn()
    render(shell(null, { onPickPart }))
    await screen.findByTestId('canvas')
    act(() => last().onPickPart('bolt'))
    expect(onPickPart).toHaveBeenCalledWith(BOLT)
  })
})

describe('the Assembly toggle', () => {
  it('is the shell’s: it outlasts a part switch, in the canvas and the next part’s toolbar', async () => {
    await Promise.all([readPartReport('p1', ':0'), readPartReport('bolt', ':0')])
    const shown = render(shell('p1'))
    await screen.findByTestId('toolbar')
    expect(last().assemblyShown).toBe(true)
    expect(stub.assembly).toMatchObject({ shown: true })
    act(() => stub.assembly!.onToggle())
    expect(last().assemblyShown).toBe(false)
    expect(stub.assembly).toMatchObject({ shown: false })
    // Another part's page, with a toolbar of its own: the assembly still hidden.
    stub.assembly = undefined
    shown.rerender(shell('bolt'))
    await waitFor(() => expect(reportOf(last())).toBe('bolt'))
    await waitFor(() => expect(stub.assembly).toMatchObject({ shown: false }))
    expect(last().assemblyShown).toBe(false)
    expect(stub.mounts).toBe(1)
  })

  it('is remembered across visits', async () => {
    localStorage.setItem('toolpath.viewer.assembly', 'hidden')
    render(shell('p1'))
    await screen.findByTestId('toolbar')
    expect(last().assemblyShown).toBe(false)
    expect(stub.assembly).toMatchObject({ shown: false })
    act(() => stub.assembly!.onToggle())
    expect(localStorage.getItem('toolpath.viewer.assembly')).toBe('shown')
    expect(last().assemblyShown).toBe(true)
  })

  it('offers the button for what the canvas draws round the part planned, and only that', async () => {
    render(shell('p1'))
    await screen.findByTestId('toolbar')
    expect(stub.assembly).toMatchObject({ round: [], subject: 'p1' })
    // Nothing drawn round it yet: no button.
    expect(stub.offered).toBe(false)
    // The canvas hands over what it draws round the part: the other part, a copy of it.
    act(() => last().drawnRound!.set(['bolt', 'bolt:1:1']))
    expect(stub.assembly!.round).toEqual(['bolt', 'bolt:1:1'])
    expect(stub.offered).toBe(true)
    // And takes it back: nothing to hide, no button.
    act(() => last().drawnRound!.set([]))
    expect(stub.offered).toBe(false)
  })

  it('offers nothing for a part alone ×1, whose canvas shows the assembly whatever is stored', async () => {
    localStorage.setItem('toolpath.viewer.assembly', 'hidden')
    render(shell('p1', { assembly: false, parts: [member('p1')] }))
    await screen.findByTestId('toolbar')
    expect(stub.assembly!.round).toEqual([])
    expect(stub.offered).toBe(false)
    expect(last().assemblyShown).toBe(true)
  })
})

describe('assembly mode’s bar', () => {
  it('is over the canvas in assembly mode, and a part’s own bar in its place in part mode', async () => {
    await readPartReport('p1', ':0')
    const shown = render(shell(null))
    const bar = await screen.findByTestId('assembly-toolbar')
    expect(shown.container.firstElementChild!.contains(bar)).toBe(true)
    expect(screen.queryByTestId('toolbar')).toBeNull()
    shown.rerender(shell('p1'))
    await screen.findByTestId('toolbar')
    expect(screen.queryByTestId('assembly-toolbar')).toBeNull()
    shown.rerender(shell(null))
    await screen.findByTestId('assembly-toolbar')
    expect(screen.queryByTestId('toolbar')).toBeNull()
  })

  it('offers Explode for two bodies drawn or more, and pulls them apart in the canvas', async () => {
    const shown = render(shell(null))
    await screen.findByTestId('assembly-toolbar')
    expect(stub.explode).toMatchObject({ pressed: false, disabled: true })
    // One body drawn: nothing to pull apart.
    act(() => last().drawnWhole!.set(['p1']))
    expect(stub.explode).toMatchObject({ disabled: true })
    act(() => last().drawnWhole!.set(['p1', 'bolt', 'bolt:1:1']))
    // Disabled until the viewer's motion has loaded, with the canvas's chunk.
    expect(last().explode!.motion).toBeNull()
    expect(stub.explode).toMatchObject({ disabled: true })
    await waitFor(() => expect(stub.explode).toMatchObject({ disabled: false }))
    expect(last().explode!.motion).not.toBeNull()
    act(() => stub.explode!.onToggle())
    expect(stub.explode).toMatchObject({ pressed: true })
    expect(last().explode!.shown).toBe(true)
    shown.unmount()
  })

  it('collapses as a part is opened, and opens collapsed in assembly mode again', async () => {
    await readPartReport('p1', ':0')
    const shown = render(shell(null))
    await screen.findByTestId('assembly-toolbar')
    act(() => last().drawnWhole!.set(['p1', 'bolt']))
    await waitFor(() => expect(last().explode!.motion).not.toBeNull())
    act(() => stub.explode!.onToggle())
    expect(last().explode!.shown).toBe(true)
    shown.rerender(shell('p1'))
    expect(last().explode!.shown).toBe(false)
    expect(last().explode!.motion!.getSnapshot()).toMatchObject({ amount: 0, mode: 'idle' })
    shown.rerender(shell(null))
    await screen.findByTestId('assembly-toolbar')
    expect(stub.explode).toMatchObject({ pressed: false, disabled: false })
    expect(last().explode!.shown).toBe(false)
  })

  it('draws its grid and axes in the canvas, as it turns them', async () => {
    render(shell(null))
    await screen.findByTestId('assembly-toolbar')
    expect(stub.tools).toEqual({ grid: false, axes: false })
    expect(last().assemblyTools).toEqual({ grid: false, axes: false })
    act(() => stub.onTools!({ grid: true, axes: true }))
    expect(stub.tools).toEqual({ grid: true, axes: true })
    expect(last().assemblyTools).toEqual({ grid: true, axes: true })
  })
})

describe('a part alone ×1', () => {
  it('opens its viewer once the part has something to draw, the page’s wait shown meanwhile', async () => {
    const alone = member('p1')
    render(shell('p1', { assembly: false, parts: [alone] }))
    expect(screen.queryByTestId('canvas')).toBeNull()
    await screen.findByTestId('canvas')
    expect(last()).toMatchObject({ assembly: false, activeId: 'p1' })
    expect(reportOf(last())).toBe('p1')
  })
})

describe('a canvas whose chunk did not load', () => {
  it('fetches it again on Retry, rather than failing it for good', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    // A fresh shell, so its canvas chunk is fetched here, and fails the first time.
    vi.resetModules()
    let fetches = 0
    vi.doMock('../viewer/plan-canvas', () => {
      fetches += 1
      if (fetches === 1) {
        throw new Error('chunk failed')
      }
      return { PlanCanvas: () => <div data-testid="canvas" /> }
    })
    const { PlanShell: FreshShell } = await import('./plan-shell')
    const { UnitsProvider: FreshUnits } = await import('../common/units-context')
    const { ViewerPrefsProvider: FreshPrefs } = await import('../common/viewer-prefs-context')
    const { Dialog: FreshDialog } = await import('@toolpath/ui')
    render(
      <FreshDialog.Provider>
        <FreshUnits>
          <FreshPrefs>
            <FreshShell
              parts={PARTS}
              assembly
              activeId={null}
              onPickPart={() => undefined}
              locked={false}
            />
          </FreshPrefs>
        </FreshUnits>
      </FreshDialog.Provider>,
    )
    await screen.findByText('Model could not be displayed.')
    expect(fetches).toBe(1)
    await act(async () => screen.getByRole('button', { name: 'Retry' }).click())
    await screen.findByTestId('canvas')
    expect(screen.queryByText('Model could not be displayed.')).toBeNull()
    expect(fetches).toBe(2)
    vi.restoreAllMocks()
  })
})
