import { act, render, screen, waitFor } from '@testing-library/react'
import { createRef, useEffect, type ComponentProps, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  ExplodeMotion,
  PartCollectionAssembly,
  PartCollectionExplode,
  PartCollectionItem,
  PartPick,
  ViewerHandle,
} from '@toolpath/viewer'
import type { AssemblyBody, PartSummary } from '../api'
import { readPartReport } from '../estimate/part-reports'
import {
  createDraftStore,
  DraftStoreProvider,
  type DraftStore,
  type PartEntry,
} from '../plan/part-drafts'
import { forgetAssemblyBodies, noteMeshes } from '../plan/use-assembly-bodies'
import { forgetAssemblyModels } from '../plan/use-assembly-models'
import { BODY_THEME, IDENTITY, STOCK_APPEARANCE } from './assembly-items'
import { createDrawnIds } from './drawn-round'
import { PlanCanvas } from './plan-canvas'
import type { PartSceneProps } from './viewer-canvas'
import type { PublishedPart } from './viewer-slot'
import '../../test/helpers/ui-matchers'
import type * as ApiModule from '../api'

/*
  The Plan page's one viewer: the canvas host, the part planned and the assembly's other parts,
  across part switches and mode switches. A stand-in host, fixture and part content whose props and
  mounts say what is drawn; the real collection of the assembly's parts over a stand-in package;
  each part's report as the server serves it, and its mesh already loaded.
*/

const stub = vi.hoisted(() => ({
  /** How many times the viewer (its host, the canvas) was mounted. */
  viewers: 0,
  host: null as { onMiss?: () => void; tools?: unknown; contentKey?: string | null } | null,
  fixture: null as { direction: unknown; instant?: boolean } | null,
  /** The part content drawn last, and each part's mounts. */
  content: null as PartSceneProps | null,
  contents: new Map<string, number>(),
  items: null as ReadonlyArray<PartCollectionItem> | null,
  onPick: undefined as ((id: string, pick: PartPick) => void) | undefined,
  assembly: undefined as PartCollectionAssembly | undefined,
  subject: undefined as string | null | undefined,
  explode: undefined as PartCollectionExplode | undefined,
  collections: 0,
  controls: { reset: vi.fn(), frameBox: vi.fn() },
  /** The part ids whose reports were read. */
  reads: [] as Array<string>,
  meshes: new Map<unknown, object>(),
  /** The assembly's bodies as the server answers them, and the assemblies whose were read. */
  bodies: Promise.resolve([]) as Promise<Array<AssemblyBody>>,
  bodyReads: [] as Array<string>,
  /** The shapes' display meshes read, by path, and what refuses them, if anything. */
  shapeReads: [] as Array<string>,
  meshRefusal: null as Error | null,
}))

vi.mock('./viewer-canvas', () => ({
  ViewerHost: ({
    children,
    ...props
  }: {
    children: ReactNode
    onMiss?: () => void
    tools?: unknown
    contentKey?: string | null
  }) => {
    stub.host = props
    useEffect(() => {
      stub.viewers += 1
    }, [])
    return <>{children}</>
  },
  FixturedPart: ({
    children,
    ...props
  }: {
    children: ReactNode
    direction: unknown
    instant?: boolean
  }) => {
    stub.fixture = props
    return <>{children}</>
  },
  PartContent: (props: PartSceneProps & { partId: string }) => {
    stub.content = props
    const { report } = props as { report: { partId: string } }
    useEffect(() => {
      stub.contents.set(report.partId, (stub.contents.get(report.partId) ?? 0) + 1)
    }, [report.partId])
    return null
  },
}))
vi.mock('@toolpath/viewer', () => ({
  // Each item's children drawn in its place, as the collection draws them.
  PartCollection: ({
    items,
    onPick,
    assembly,
    subject,
    explode,
    children,
  }: {
    items: ReadonlyArray<PartCollectionItem>
    onPick?: (id: string, pick: PartPick) => void
    assembly?: PartCollectionAssembly
    subject?: string | null
    explode?: PartCollectionExplode
    children?: ReactNode
  }) => {
    stub.items = items
    stub.onPick = onPick
    stub.assembly = assembly
    stub.subject = subject
    stub.explode = explode
    useEffect(() => {
      stub.collections += 1
    }, [])
    return (
      <>
        {items.map(({ id, children }) => (
          <span key={id} data-item={id}>
            {children}
          </span>
        ))}
        {children}
      </>
    )
  },
  SceneLabel: ({ text }: { text: string }) => <span data-testid="label">{text}</span>,
  bodyColors: (ids: ReadonlyArray<string>) => new Map(ids.map((id, index) => [id, index + 1])),
  collectionBounds: (items: ReadonlyArray<{ id: string }>) => items.map(({ id }) => id),
  collectionItemAnchor: () => ({ x: 0, y: 0, z: 1 }),
  useViewerControls: () => stub.controls,
}))
vi.mock('./part-furniture', () => ({
  PartGrid: () => <span data-testid="grid" />,
  PartAxes: () => <span data-testid="axes" />,
}))
// Every part's mesh already in the shared cache.
vi.mock('@toolpath/viewer/engine', () => ({
  normalizePartReport: (report: unknown) => report,
  displayMeshModel: (mesh: object) => ({ ...mesh, from: 'display mesh' }),
  engineGeometryCache: {
    get: (model: unknown) => {
      const held = stub.meshes.get(model) ?? {
        status: 'fulfilled',
        promise: Promise.resolve(),
        geometry: { boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 1, z: 1 } } },
      }
      stub.meshes.set(model, held)
      return held
    },
    retain: () => undefined,
    release: () => undefined,
  },
}))
vi.mock('../api', async (original) => ({
  ...(await original<typeof ApiModule>()),
  fetchPartReport: async (partId: string) => {
    stub.reads.push(partId)
    return { partId, regions: [{ triangleEnd: 4 }], meshTriangleCount: 4 }
  },
  fetchAssemblyBodies: (assemblyId: string) => {
    stub.bodyReads.push(assemblyId)
    return stub.bodies
  },
  fetchShapeMesh: async (path: string) => {
    stub.shapeReads.push(path)
    if (stub.meshRefusal) {
      throw stub.meshRefusal
    }
    return {
      meshGlbUrl: `https://storage.example${path}.glb`,
      meshPointCount: 8,
      meshTriangleCount: 12,
      faceTriangleCounts: [12],
    }
  },
}))

const READY = { kind: 'priced', review: 'new', edited: false }
const member = (id: string, count: number, state: object = READY) =>
  ({
    id,
    name: id,
    assemblyId: 'a1',
    assemblyName: 'Frame',
    count,
    shapeCount: count,
    countOverride: null,
    stockBodiesTaken: 0,
    directionsVersion: 0,
    stage: 'setup',
    state,
  }) as unknown as PartSummary
const BRACKET = member('p1', 4)
const BOLT = member('bolt', 2)
const SPACER = member('spacer', 0)
const NUT = member('nut', 1, { kind: 'analyzing' })

/** What a part's page publishes: its part, and the overlays and handlers it draws on it. */
const published = (
  partId: string,
  scene: Partial<Record<keyof PartSceneProps, unknown>> = {},
  stockPartId: string | null = null,
): PublishedPart => ({
  partId,
  stockPartId,
  scene: {
    report: { partId, regions: [{ triangleEnd: 4 }], meshTriangleCount: 4 },
    tools: { sectioning: false },
    ...scene,
  } as unknown as PartSceneProps,
})

const viewerRef = createRef<ViewerHandle>()
const canvas = (props: Partial<ComponentProps<typeof PlanCanvas>> = {}) => (
  <PlanCanvas
    viewerRef={viewerRef}
    assembly
    parts={[BRACKET, BOLT, SPACER]}
    activeId={null}
    part={null}
    onPickPart={() => undefined}
    assemblyShown
    {...props}
  />
)

beforeEach(() => {
  stub.viewers = 0
  stub.host = null
  stub.fixture = null
  stub.content = null
  stub.contents = new Map()
  stub.items = null
  stub.onPick = undefined
  stub.assembly = undefined
  stub.subject = undefined
  stub.explode = undefined
  stub.collections = 0
  stub.controls.reset.mockClear()
  stub.controls.frameBox.mockClear()
  stub.reads = []
  stub.meshes = new Map()
  stub.bodies = Promise.resolve([])
  stub.bodyReads = []
  stub.shapeReads = []
  stub.meshRefusal = null
  forgetAssemblyModels()
  forgetAssemblyBodies()
})

describe('one viewer for the assembly’s Plan page', () => {
  it('is mounted once across a part switch and a mode switch, its parts handed new props', async () => {
    const shown = render(canvas())
    await waitFor(() => expect(stub.items).toHaveLength(3))
    expect(stub.subject).toBeNull()
    shown.rerender(canvas({ activeId: 'p1', part: published('p1') }))
    expect(stub.subject).toBe('p1')
    shown.rerender(canvas({ activeId: 'bolt', part: published('bolt') }))
    shown.rerender(canvas())
    shown.rerender(canvas({ activeId: 'spacer', part: published('spacer') }))
    expect(stub.viewers).toBe(1)
    expect(stub.collections).toBe(1)
    // The part planned is drawn afresh for each part: what measures it measures the one it is on.
    expect(Object.fromEntries(stub.contents)).toEqual({ p1: 1, bolt: 1, spacer: 1 })
  })

  it('draws the part planned from what its page published: its overlays and handlers', async () => {
    const onMiss = () => undefined
    const direction = { x: 0, y: 0, z: 1 }
    const tools = { sectioning: true, grid: true }
    const selection = ['pocket']
    render(
      canvas({
        activeId: 'p1',
        part: published('p1', {
          selection,
          isolate: false,
          onMiss,
          viewDirection: direction,
          tools,
        }),
      }),
    )
    await waitFor(() => expect(stub.items).toHaveLength(2))
    expect(stub.content!.selection).toBe(selection)
    expect(stub.host).toMatchObject({ onMiss, tools, contentKey: 'p1' })
    expect(stub.fixture).toMatchObject({ direction, instant: false })
  })

  it('draws nothing for a part planned until its own page has published it', () => {
    render(canvas({ activeId: 'bolt', part: published('p1') }))
    expect(stub.content).toBeNull()
    expect(stub.host!.onMiss).toBeUndefined()
  })
})

describe('the assembly’s other parts round the part planned (part mode)', () => {
  it('ghosts them, a part not made among them, but not the part itself or one with no model yet', async () => {
    render(canvas({ parts: [BRACKET, BOLT, SPACER, NUT], activeId: 'p1', part: published('p1') }))
    await waitFor(() => expect(stub.items).toHaveLength(2))
    // The assembly round the part planned, which its page draws outside the collection.
    expect(stub.items!.map(({ id }) => id)).toEqual(['bolt', 'spacer'])
    expect(stub.subject).toBe('p1')
    expect(stub.assembly).toEqual({ visible: true })
    // The ×N label is its part's own, drawn and hidden with it.
    const label = screen.getByTestId('label')
    expect(label).toHaveTextContent('×2')
    expect(label.closest('[data-item]')).toHaveAttribute('data-item', 'bolt')
    // The part's own report is the one its page reads (shared); nothing for one not analysed.
    expect(stub.reads).toEqual(['p1', 'bolt', 'spacer'])
  })

  it('draws those already read as the page opens, with no wait and no read', async () => {
    await Promise.all([readPartReport('p1', ':0'), readPartReport('bolt', ':0')])
    stub.reads = []
    render(canvas({ parts: [BRACKET, BOLT], activeId: 'p1', part: published('p1') }))
    expect(stub.items!.map(({ id }) => id)).toEqual(['bolt'])
    expect(stub.reads).toEqual([])
  })

  it('hides them while the Assembly toggle is off, still handed over, and shows them again', async () => {
    const shown = render(
      canvas({
        parts: [BRACKET, BOLT],
        activeId: 'p1',
        part: published('p1'),
        assemblyShown: false,
      }),
    )
    await waitFor(() => expect(stub.items).toHaveLength(1))
    expect(stub.assembly).toEqual({ visible: false })
    shown.rerender(canvas({ parts: [BRACKET, BOLT], activeId: 'p1', part: published('p1') }))
    expect(stub.assembly).toEqual({ visible: true })
    expect(stub.collections).toBe(1)
  })

  it('hides them while the part isolates its selection, whatever the toggle says', async () => {
    render(
      canvas({ parts: [BRACKET, BOLT], activeId: 'p1', part: published('p1', { isolate: true }) }),
    )
    await waitFor(() => expect(stub.items).toHaveLength(1))
    expect(stub.assembly).toEqual({ visible: false })
  })

  it('hides them while the part is exploded, and shows them again once it is back together', async () => {
    const shown = render(
      canvas({
        parts: [BRACKET, BOLT],
        activeId: 'p1',
        part: published('p1', { explodePreview: { active: true } }),
      }),
    )
    await waitFor(() => expect(stub.items).toHaveLength(1))
    expect(stub.assembly).toEqual({ visible: false })
    shown.rerender(
      canvas({
        parts: [BRACKET, BOLT],
        activeId: 'p1',
        part: published('p1', { explodePreview: { active: false } }),
      }),
    )
    expect(stub.assembly).toEqual({ visible: true })
    expect(stub.collections).toBe(1)
  })

  it('marks the part it is cut from as the stock', async () => {
    render(canvas({ parts: [BRACKET, BOLT], activeId: 'p1', part: published('p1', {}, 'bolt') }))
    await waitFor(() => expect(stub.items).toHaveLength(1))
    expect(stub.items).toEqual([expect.objectContaining({ id: 'bolt', ...STOCK_APPEARANCE })])
  })
})

describe('the camera', () => {
  it('frames each mode the first time it is shown, and never on a part switch', async () => {
    const shown = render(canvas())
    await waitFor(() => expect(stub.controls.frameBox).toHaveBeenCalledTimes(1))
    expect(stub.controls.reset).toHaveBeenCalledTimes(1)
    // Part mode, first time: the part framed, as a viewer of its own frames it.
    shown.rerender(canvas({ activeId: 'p1', part: published('p1') }))
    await act(async () => undefined)
    expect(stub.controls.reset).toHaveBeenCalledTimes(2)
    // Another part, and back to the assembly and to a part: the camera left where it was.
    shown.rerender(canvas({ activeId: 'bolt', part: published('bolt') }))
    shown.rerender(canvas())
    shown.rerender(canvas({ activeId: 'p1', part: published('p1') }))
    await act(async () => undefined)
    expect(stub.controls.reset).toHaveBeenCalledTimes(2)
    expect(stub.controls.frameBox).toHaveBeenCalledTimes(1)
  })

  it('turns the assembly at once to the file’s own orientation, and the part as it is held', async () => {
    const shown = render(canvas())
    expect(stub.fixture).toMatchObject({ direction: null, instant: true })
    shown.rerender(canvas({ activeId: 'p1', part: published('p1') }))
    expect(stub.fixture).toMatchObject({ direction: null, instant: false })
  })
})

describe('assembly mode', () => {
  it('opens the part picked', async () => {
    const onPickPart = vi.fn()
    render(canvas({ onPickPart }))
    await waitFor(() => expect(stub.items).toHaveLength(3))
    stub.onPick!('bolt', { doubled: false } as PartPick)
    expect(onPickPart).toHaveBeenCalledWith('bolt')
  })

  it('reads each part’s report once, however often it is shown again', async () => {
    const first = render(canvas({ parts: [BRACKET, BOLT] }))
    await waitFor(() => expect(stub.items).toHaveLength(2))
    first.unmount()
    stub.items = null
    render(canvas({ parts: [BRACKET, BOLT] }))
    expect(stub.items).toHaveLength(2)
    expect(stub.reads).toEqual(['p1', 'bolt'])
  })

  it('pulls every copy apart along the viewer’s own offsets while Explode is shown', async () => {
    const motion = {} as ExplodeMotion
    const close = () => undefined
    const shown = render(canvas({ explode: { shown: false, motion, close } }))
    await waitFor(() => expect(stub.items).toHaveLength(3))
    expect(stub.explode).toBeUndefined()
    shown.rerender(canvas({ explode: { shown: true, motion, close } }))
    expect(stub.explode).toEqual({ amount: motion })
    // Never round a part planned, whatever the assembly's Explode was left at.
    shown.rerender(
      canvas({ activeId: 'p1', part: published('p1'), explode: { shown: true, motion, close } }),
    )
    expect(stub.subject).toBe('p1')
    expect(stub.explode).toBeUndefined()
    expect(stub.collections).toBe(1)
  })

  it('hands over the ids it draws, for Explode, and none once a part is planned', async () => {
    const drawnWhole = createDrawnIds()
    const shown = render(canvas({ drawnWhole }))
    await waitFor(() => expect(drawnWhole.get()).toEqual(['p1', 'bolt', 'spacer']))
    shown.rerender(canvas({ drawnWhole, activeId: 'p1', part: published('p1') }))
    expect(drawnWhole.get()).toEqual([])
    shown.rerender(canvas({ drawnWhole }))
    expect(drawnWhole.get()).toEqual(['p1', 'bolt', 'spacer'])
    shown.unmount()
    expect(drawnWhole.get()).toEqual([])
  })

  it('draws its bar’s grid and axes round the collection, not the host’s, and the part’s own once one is planned', async () => {
    const tools = { sectioning: true, grid: false, axes: true, banana: true }
    const shown = render(canvas({ assemblyTools: { grid: true, axes: false } }))
    await waitFor(() => expect(stub.items).toHaveLength(3))
    expect(stub.host!.tools).toBeUndefined()
    expect(screen.getByTestId('grid')).toBeInTheDocument()
    expect(screen.queryByTestId('axes')).toBeNull()
    shown.rerender(
      canvas({
        assemblyTools: { grid: true, axes: false },
        activeId: 'p1',
        part: published('p1', { tools }),
      }),
    )
    expect(stub.host!.tools).toBe(tools)
    expect(screen.queryByTestId('grid')).toBeNull()
  })

  it('says so while no part has a model to draw, over the canvas kept for them', () => {
    render(canvas({ parts: [NUT] }))
    expect(screen.getByText('Models are not ready yet.')).toBeInTheDocument()
    expect(stub.viewers).toBe(1)
  })
})

describe('a part alone ×1', () => {
  it('is drawn as a viewer of its own draws it: the part, no collection, nothing more read', () => {
    const alone = member('p1', 1)
    render(canvas({ assembly: false, parts: [alone], activeId: 'p1', part: published('p1') }))
    expect(stub.content).not.toBeNull()
    expect(stub.collections).toBe(0)
    expect(stub.reads).toEqual([])
    expect(stub.bodyReads).toEqual([])
    expect(stub.controls.reset).not.toHaveBeenCalled()
  })
})

describe('each part’s copies', () => {
  const MOVED = {
    location: { x: 27, y: 30, z: -3 },
    axis: { x: -1, y: 0, z: 0 },
    refDirection: { x: 0, y: -1, z: 0 },
  }
  const ORIGIN_UP = { x: 0, y: 0, z: 40 }
  const body = (
    index: number,
    partId: string | null,
    placements: AssemblyBody['placements'],
    stockFor: Array<string> = [],
  ): AssemblyBody => ({
    index,
    name: `Body ${index + 1}`,
    shapeIndex: index,
    partId,
    marked: partId !== null,
    made: true,
    ownPartId: partId,
    stockFor,
    placements,
    meshStatus: null,
    meshJobId: null,
  })

  it('draws each part once until the file’s bodies land, then each copy, and frames them then', async () => {
    let land = (_: Array<AssemblyBody>) => {}
    stub.bodies = new Promise((resolve) => (land = resolve))
    render(canvas({ parts: [BRACKET, BOLT] }))
    await waitFor(() => expect(stub.items).toHaveLength(2))
    expect(stub.items!.map(({ id, placement }) => ({ id, placement }))).toEqual([
      { id: 'p1', placement: undefined },
      { id: 'bolt', placement: undefined },
    ])
    expect(stub.bodyReads).toEqual(['a1'])
    // Not framed until the copies are in.
    expect(stub.controls.frameBox).not.toHaveBeenCalled()

    await act(async () => land([body(0, 'p1', [IDENTITY, MOVED]), body(1, 'bolt', [IDENTITY])]))
    // Each part's own copy keeps its id.
    expect(stub.items!.map(({ id, placement }) => ({ id, placement }))).toEqual([
      { id: 'p1', placement: undefined },
      { id: 'p1:0:1', placement: MOVED },
      { id: 'bolt', placement: undefined },
    ])
    expect(stub.controls.frameBox).toHaveBeenCalledTimes(1)
    expect(stub.controls.frameBox).toHaveBeenCalledWith(['p1', 'p1:0:1', 'bolt'])
    expect(stub.collections).toBe(1)
  })

  it('draws a part whose shape’s display mesh is ready from that mesh, the rest from their reports', async () => {
    stub.bodies = Promise.resolve([
      { ...body(0, 'p1', [IDENTITY, MOVED]), meshStatus: 'ready' },
      { ...body(1, 'bolt', [IDENTITY]), meshStatus: 'pending' },
    ])
    const onPickPart = vi.fn()
    render(canvas({ parts: [BRACKET, BOLT], onPickPart }))
    await waitFor(() => expect(stub.items?.[0]?.model).toMatchObject({ from: 'display mesh' }))
    const [own, moved, bolt] = stub.items!
    expect([own, moved, bolt].map((item) => item!.id)).toEqual(['p1', 'p1:0:1', 'bolt'])
    // Both copies of the meshed part share its mesh's model and geometry, read by the shape's path.
    expect(moved!.model).toBe(own!.model)
    expect(own!.geometry).toBe((stub.meshes.get(own!.model) as { geometry: unknown }).geometry)
    expect(own!.model).toMatchObject({
      meshGlbUrl: 'https://storage.example/api/assemblies/a1/shapes/0/mesh.glb',
    })
    expect(stub.shapeReads).toEqual(['/api/assemblies/a1/shapes/0/mesh'])
    expect(bolt!.model).toMatchObject({ partId: 'bolt' })
    expect(bolt!.model).not.toHaveProperty('from')
    // Picked, it opens its part.
    stub.onPick!('p1:0:1', { doubled: false } as PartPick)
    expect(onPickPart).toHaveBeenCalledWith('p1')
  })

  it('draws a shape with no part from its mesh as a body, each copy, and hands its shape on as it is picked, to select its row', async () => {
    stub.bodies = Promise.resolve([
      body(0, 'p1', [IDENTITY]),
      body(1, 'bolt', [IDENTITY]),
      { ...body(2, null, [IDENTITY, MOVED]), meshStatus: 'ready' },
    ])
    const onPickPart = vi.fn()
    const onPickBody = vi.fn()
    render(canvas({ parts: [BRACKET, BOLT], onPickPart, onPickBody }))
    await waitFor(() => expect(stub.items).toHaveLength(4))
    expect(stub.items!.map(({ id, theme }) => ({ id, theme }))).toEqual([
      { id: 'p1', theme: { part: 1 } },
      { id: 'bolt', theme: { part: 2 } },
      { id: 'shape:2:2:0', theme: BODY_THEME },
      { id: 'shape:2:2:1', theme: BODY_THEME },
    ])
    expect(stub.shapeReads).toEqual(['/api/assemblies/a1/shapes/2/mesh'])
    stub.onPick!('shape:2:2:1', { doubled: false } as PartPick)
    expect(onPickBody).toHaveBeenCalledWith(2)
    expect(onPickPart).not.toHaveBeenCalled()
  })

  it('draws a part from its report where Toolpath no longer has its shape’s mesh', async () => {
    const { ApiError } = await import('../api')
    stub.meshRefusal = new ApiError('Could not read this body’s mesh.', 410, {
      error: 'mesh_unavailable',
    })
    stub.bodies = Promise.resolve([
      { ...body(0, 'p1', [IDENTITY]), meshStatus: 'ready', meshJobId: 'mesh-1' },
      body(1, 'bolt', [IDENTITY]),
    ])
    render(canvas({ parts: [BRACKET, BOLT] }))
    await waitFor(() => expect(stub.shapeReads).toHaveLength(1))
    await waitFor(() =>
      expect(
        stub.items?.map(({ id, model }) => [id, (model as { partId: string }).partId]),
      ).toEqual([
        ['p1', 'p1'],
        ['bolt', 'bolt'],
      ]),
    )
    expect(stub.items![0]!.model).not.toHaveProperty('from')
    expect(stub.reads).toContain('p1')
    expect(stub.shapeReads).toHaveLength(1)
  })

  it('reads the bodies again as the stream says a shape’s mesh landed, and draws it from that', async () => {
    stub.bodies = Promise.resolve([
      { ...body(0, 'p1', [IDENTITY]), meshStatus: 'pending' },
      body(1, 'bolt', [IDENTITY]),
    ])
    render(canvas({ parts: [BRACKET, BOLT] }))
    await waitFor(() => expect(stub.items).toHaveLength(2))
    await act(async () => {
      await stub.bodies
    })
    // News of nothing it holds otherwise: nothing read again.
    act(() => noteMeshes({ assemblyId: 'a1', meshes: [{ shapeIndex: 0, meshStatus: 'pending' }] }))
    expect(stub.bodyReads).toEqual(['a1'])

    stub.bodies = Promise.resolve([
      { ...body(0, 'p1', [IDENTITY]), meshStatus: 'ready' },
      body(1, 'bolt', [IDENTITY]),
    ])
    act(() => noteMeshes({ assemblyId: 'a1', meshes: [{ shapeIndex: 0, meshStatus: 'ready' }] }))
    await waitFor(() => expect(stub.items?.[0]?.model).toMatchObject({ from: 'display mesh' }))
    expect(stub.bodyReads).toEqual(['a1', 'a1'])
    expect(stub.collections).toBe(1)
  })

  it('marks the copy the part planned is cut from as the stock, by the bodies', async () => {
    stub.bodies = Promise.resolve([
      body(0, 'p1', [IDENTITY]),
      body(1, 'bolt', [IDENTITY, MOVED], ['p1']),
    ])
    render(canvas({ parts: [BRACKET, BOLT], activeId: 'p1', part: published('p1', {}, 'bolt') }))
    await waitFor(() => expect(stub.items).toHaveLength(2))
    expect(stub.items).toEqual([
      expect.objectContaining({ id: 'bolt', ...STOCK_APPEARANCE }),
      expect.objectContaining({ id: 'bolt:1:1', theme: { part: 2 } }),
    ])
  })

  describe('as the part planned’s draft holds its stock, until Apply', () => {
    const WASHER = member('washer', 1)
    /** A store whose part `partId` holds `policy` as its stock, other than the one saved. */
    const holding = (partId: string, policy: object | null): DraftStore => {
      const store = createDraftStore()
      store.publish({}, partId, {
        draft: {
          stockBodyHeld: true,
          state: { state: 'ready', draft: { inputs: { stock: { policy } } } },
        },
      } as unknown as PartEntry)
      return store
    }
    const held = (store: DraftStore, saved: Array<AssemblyBody>) => {
      stub.bodies = Promise.resolve(saved)
      render(
        <DraftStoreProvider value={store}>
          {canvas({ parts: [BRACKET, BOLT, WASHER], activeId: 'p1', part: published('p1') })}
        </DraftStoreProvider>,
      )
    }
    const stockIds = () =>
      stub.items!.filter((item) => item.theme === STOCK_APPEARANCE.theme).map(({ id }) => id)

    it('moves the stock to the body held, from the one saved', async () => {
      held(holding('p1', { mode: 'body', bodyIndex: 2 }), [
        body(0, 'p1', [IDENTITY]),
        body(1, 'bolt', [IDENTITY], ['p1']),
        body(2, 'washer', [IDENTITY]),
      ])
      await waitFor(() => expect(stub.items).toHaveLength(2))
      expect(stockIds()).toEqual(['washer'])
    })

    it('marks no body as the stock where a policy is held over a body saved', async () => {
      held(holding('p1', { mode: 'automaticFlatBar' }), [
        body(0, 'p1', [IDENTITY]),
        body(1, 'bolt', [IDENTITY], ['p1']),
        body(2, 'washer', [IDENTITY]),
      ])
      await waitFor(() => expect(stub.items).toHaveLength(2))
      expect(stockIds()).toEqual([])
    })

    it('marks the body held as the stock where a policy is saved', async () => {
      held(holding('p1', { mode: 'body', bodyIndex: 1 }), [
        body(0, 'p1', [IDENTITY]),
        body(1, 'bolt', [IDENTITY]),
        body(2, 'washer', [IDENTITY]),
      ])
      await waitFor(() => expect(stub.items).toHaveLength(2))
      expect(stockIds()).toEqual(['bolt'])
    })
  })

  it('draws the blank with no part the part planned is cut from in amber round it', async () => {
    stub.bodies = Promise.resolve([
      body(0, 'p1', [IDENTITY]),
      { ...body(1, null, [IDENTITY], ['p1']), meshStatus: 'ready' },
    ])
    render(canvas({ parts: [BRACKET], activeId: 'p1', part: published('p1') }))
    await waitFor(() => expect(stub.items).toHaveLength(1))
    expect(stub.items).toEqual([
      expect.objectContaining({ id: 'shape:1:1:0', ...STOCK_APPEARANCE }),
    ])
  })

  it('hands over the ids it draws round the part planned, for the Assembly button', async () => {
    stub.bodies = Promise.resolve([body(0, 'p1', [IDENTITY]), body(1, 'bolt', [IDENTITY, MOVED])])
    const drawnRound = createDrawnIds()
    const shown = render(canvas({ parts: [BRACKET, BOLT], drawnRound }))
    await waitFor(() => expect(stub.items).toHaveLength(3))
    // Assembly mode: every part is a subject, nothing round one.
    expect(drawnRound.get()).toEqual([])
    shown.rerender(
      canvas({ parts: [BRACKET, BOLT], drawnRound, activeId: 'p1', part: published('p1') }),
    )
    await waitFor(() => expect(drawnRound.get()).toEqual(['bolt', 'bolt:1:1']))
    // Taken back with the canvas.
    shown.unmount()
    expect(drawnRound.get()).toEqual([])
  })

  it('draws nothing round a lone part of one body counted 3, so offers no button', async () => {
    stub.bodies = Promise.resolve([body(0, 'p1', [IDENTITY])])
    const drawnRound = createDrawnIds()
    render(canvas({ parts: [member('p1', 3)], drawnRound, activeId: 'p1', part: published('p1') }))
    await waitFor(() => expect(stub.bodyReads).toEqual(['a1']))
    await waitFor(() => expect(stub.items).toEqual([]))
    expect(drawnRound.get()).toEqual([])
  })

  it('draws a lone part’s other copies round it, where its file places it three times', async () => {
    stub.bodies = Promise.resolve([
      body(0, 'p1', [IDENTITY, MOVED, { ...MOVED, location: ORIGIN_UP }]),
    ])
    const drawnRound = createDrawnIds()
    render(canvas({ parts: [member('p1', 3)], drawnRound, activeId: 'p1', part: published('p1') }))
    await waitFor(() => expect(drawnRound.get()).toEqual(['p1:0:1', 'p1:0:2']))
  })
})
