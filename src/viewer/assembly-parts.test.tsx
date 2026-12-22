import { act, render, screen } from '@testing-library/react'
import { useEffect, type ComponentProps, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  ExplodeMotion,
  PartCollectionAssembly,
  PartCollectionItem,
  PartModel,
  PartPick,
} from '@toolpath/viewer'
import {
  BODY_OPACITY,
  BODY_THEME,
  IDENTITY,
  NOT_MADE_OPACITY,
  STOCK_APPEARANCE,
  type AssemblyCopy,
  type AssemblyModel,
} from './assembly-items'
import { AssemblyParts, type FramedModes } from './assembly-parts'
import { createDrawnIds } from './drawn-round'
import '../../test/helpers/ui-matchers'
import type * as ViewerEngineModule from '@toolpath/viewer/engine'

/*
  The assembly's parts as they are handed to the viewer's collection, in both modes: a stand-in
  collection whose props say what is drawn, and a stand-in mesh cache whose meshes load when a test
  says.
*/

interface Resource {
  status: 'pending' | 'fulfilled' | 'rejected'
  promise: Promise<void>
  geometry?: unknown
  references: number
}

const stub = vi.hoisted(() => ({
  items: null as ReadonlyArray<PartCollectionItem> | null,
  onPick: undefined as ((id: string, pick: PartPick) => void) | undefined,
  assembly: undefined as PartCollectionAssembly | undefined,
  subject: undefined as string | null | undefined,
  /** How many times the collection was mounted. */
  collections: 0,
  resources: new Map<unknown, Resource>(),
  controls: { reset: vi.fn(), frameBox: vi.fn() },
  framed: new Set() satisfies FramedModes,
}))

vi.mock('@toolpath/viewer', () => ({
  // Each item's children drawn in its place, as the collection draws them.
  PartCollection: ({
    items,
    onPick,
    assembly,
    subject,
    children,
  }: {
    items: ReadonlyArray<PartCollectionItem>
    onPick?: (id: string, pick: PartPick) => void
    assembly?: PartCollectionAssembly
    subject?: string | null
    children?: ReactNode
  }) => {
    stub.items = items
    stub.onPick = onPick
    stub.assembly = assembly
    stub.subject = subject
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
        <span data-testid="collection-children">{children}</span>
      </>
    )
  },
  SceneLabel: ({ text, position }: { text: string; position: [number, number, number] }) => (
    <span data-testid="label" data-position={position.join(',')}>
      {text}
    </span>
  ),
  collectionItemAnchor: ({ geometry }: { geometry: { boundingBox: typeof BOX } }) => ({
    x: (geometry.boundingBox.min.x + geometry.boundingBox.max.x) / 2,
    y: (geometry.boundingBox.min.y + geometry.boundingBox.max.y) / 2,
    z: geometry.boundingBox.max.z,
  }),
  bodyColors: (ids: ReadonlyArray<string>) => new Map(ids.map((id, index) => [id, index + 1])),
  collectionBounds: (items: ReadonlyArray<{ id: string }>) => items.map(({ id }) => id),
  useViewerControls: () => stub.controls,
}))
vi.mock('@toolpath/viewer/engine', async (original) => ({
  // The real model of a display mesh, which the collection is handed for a shape's mesh.
  displayMeshModel: (await original<typeof ViewerEngineModule>()).displayMeshModel,
  engineGeometryCache: {
    get: (model: unknown) => stub.resources.get(model),
    retain: (resource: Resource) => {
      resource.references++
    },
    release: (resource: Resource) => {
      resource.references--
    },
  },
}))
// The grid and axes, as the collection's children: sized by its bounds, which the package tests.
vi.mock('./part-furniture', () => ({
  PartGrid: () => <span data-testid="grid" />,
  PartAxes: () => <span data-testid="axes" />,
}))
const BOX = { min: { x: 0, y: 0, z: 0 }, max: { x: 2, y: 4, z: 6 } }

/** A part's one copy, at the identity, while the file's bodies are read. */
const ALONE: ReadonlyArray<AssemblyCopy> = [
  { body: null, n: 0, placement: IDENTITY, own: true, stockFor: [] },
]

/**
 * A part whose mesh is loading until `load` is called: drawn once at the identity, or at each of
 * its `copies`; a body not quoted where `body` gives its shape, else of shape `shapeIndex`.
 */
const part = (
  id: string,
  count: number,
  copies: ReadonlyArray<AssemblyCopy> = ALONE,
  body: { shapeIndex: number } | null = null,
  shapeIndex: number | null = body?.shapeIndex ?? null,
) => {
  const model = { partId: id } as unknown as PartModel
  let resolve = () => {}
  const resource: Resource = {
    status: 'pending',
    promise: new Promise<void>((done) => (resolve = done)),
    references: 0,
  }
  stub.resources.set(model, resource)
  const load = async () => {
    resource.status = 'fulfilled'
    resource.geometry = { boundingBox: BOX, id }
    resolve()
    await act(() => resource.promise)
  }
  return {
    model: { id, model, count, copies, shapeIndex, body: body !== null } satisfies AssemblyModel,
    resource,
    load,
  }
}

beforeEach(() => {
  stub.items = null
  stub.onPick = undefined
  stub.assembly = undefined
  stub.subject = undefined
  stub.collections = 0
  stub.resources.clear()
  stub.controls.reset.mockClear()
  stub.controls.frameBox.mockClear()
  stub.framed = new Set()
})

/** The assembly's parts in one mode or the other: assembly mode with `activeId` null. */
const scene = (
  models: ReadonlyArray<AssemblyModel>,
  props: Partial<ComponentProps<typeof AssemblyParts>> = {},
) => (
  <AssemblyParts
    models={models}
    activeId={null}
    onPickPart={() => undefined}
    framed={stub.framed}
    bodiesSettled
    {...props}
  />
)

/**
 * Of the assembly round the part planned, in its part's colour (the mock's `bodyColors` numbers
 * the parts from 1, in order).
 */
const around = (color: number) => ({ theme: { part: color } })

describe('the other parts while one is planned (part mode)', () => {
  it('hands each one but the part planned to the viewer as the assembly round it', async () => {
    const bracket = part('bracket', 1)
    const bolt = part('bolt', 2)
    const spacer = part('spacer', 0)
    render(scene([bracket.model, bolt.model, spacer.model], { activeId: 'bracket' }))
    await bracket.load()
    await bolt.load()
    await spacer.load()
    // The part planned is the subject, drawn by its page outside the collection: the rest is the
    // assembly round it.
    expect(stub.subject).toBe('bracket')
    expect(stub.items!.map(({ id }) => id)).toEqual(['bolt', 'spacer'])
    expect(stub.items).toEqual([
      expect.objectContaining({ id: 'bolt', ...around(2) }),
      expect.objectContaining({ id: 'spacer', ...around(3) }),
    ])
    // Shown, and nothing on them picked: the collection is handed no pick.
    expect(stub.assembly).toEqual({ visible: true })
    expect(stub.onPick).toBeUndefined()
    // Copies labelled, as the part's own child over the top of its box; a part of none is not.
    const label = screen.getByTestId('label')
    expect(label).toHaveTextContent('×2')
    expect(label.closest('[data-item]')).toHaveAttribute('data-item', 'bolt')
    expect(label).toHaveAttribute('data-position', '1,2,6')
    expect(screen.getAllByTestId('label')).toHaveLength(1)
    // Never framed on: the part planned is what part mode frames.
    expect(stub.controls.frameBox).not.toHaveBeenCalled()
  })

  it('draws the part it is cut from as the stock', async () => {
    const bolt = part('bolt', 1)
    const spacer = part('spacer', 0)
    render(scene([bolt.model, spacer.model], { activeId: 'bracket', stockId: 'spacer' }))
    await bolt.load()
    await spacer.load()
    expect(stub.items).toEqual([
      expect.objectContaining({ id: 'bolt', ...around(1) }),
      expect.objectContaining({ id: 'spacer', ...STOCK_APPEARANCE }),
    ])
    expect(stub.items![1]).toMatchObject({
      opacity: 0.6,
      theme: { part: 0xf59e0b, edgeOpacity: 0.5 },
    })
  })

  it('hides them, labels and all, while hidden: the viewer keeps them, out of sight', async () => {
    const bolt = part('bolt', 2)
    const shown = render(scene([bolt.model], { activeId: 'bracket', hidden: true }))
    await bolt.load()
    expect(stub.assembly).toEqual({ visible: false })
    // Still handed over, with their labels: the collection hides each item with its children.
    expect(stub.items!.map(({ id }) => id)).toEqual(['bolt'])
    expect(screen.getByTestId('label')).toHaveTextContent('×2')
    shown.rerender(scene([bolt.model], { activeId: 'bracket' }))
    expect(stub.assembly).toEqual({ visible: true })
    expect(stub.collections).toBe(1)
  })

  it('holds each mesh from the shared cache while it is shown, and a while after', async () => {
    vi.useFakeTimers()
    try {
      const bolt = part('bolt', 1)
      const shown = render(scene([bolt.model], { activeId: 'bracket' }))
      expect(bolt.resource.references).toBe(1)
      shown.unmount()
      // Still held, for the Plan page opened again to take up without reading it again.
      expect(bolt.resource.references).toBe(1)
      vi.runAllTimers()
      expect(bolt.resource.references).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('assembly mode', () => {
  it('shows every part in its own colour once all have loaded, a part not made faded', async () => {
    const frame = part('frame', 1)
    const bolt = part('bolt', 4)
    const spacer = part('spacer', 0)
    render(scene([frame.model, bolt.model, spacer.model]))
    await frame.load()
    await bolt.load()
    // Not drawn, nor framed, until the assembly is whole.
    expect(stub.items).toEqual([])
    expect(stub.controls.frameBox).not.toHaveBeenCalled()
    await spacer.load()
    expect(
      stub.items!.map(({ id, opacity, theme, depthLayer }) => ({ id, opacity, theme, depthLayer })),
    ).toEqual([
      { id: 'frame', opacity: 1, theme: { part: 1 }, depthLayer: 0 },
      { id: 'bolt', opacity: 1, theme: { part: 2 }, depthLayer: 1 },
      { id: 'spacer', opacity: NOT_MADE_OPACITY, theme: { part: 3 }, depthLayer: 2 },
    ])
    // The whole assembly is the subject: each a part of its own, not of the assembly round one.
    expect(stub.subject).toBeNull()
    const label = screen.getByTestId('label')
    expect(label).toHaveTextContent('×4')
    expect(label.closest('[data-item]')).toHaveAttribute('data-item', 'bolt')
    // Framed on the whole assembly, once, from the viewer's start.
    expect(stub.controls.reset).toHaveBeenCalledTimes(1)
    expect(stub.controls.frameBox).toHaveBeenCalledTimes(1)
    expect(stub.controls.frameBox).toHaveBeenCalledWith(['frame', 'bolt', 'spacer'])
  })

  it('opens the part picked, but not on the second click of a double click', async () => {
    const frame = part('frame', 1)
    const bolt = part('bolt', 4)
    const onPickPart = vi.fn()
    render(scene([frame.model, bolt.model], { onPickPart }))
    await frame.load()
    await bolt.load()
    stub.onPick!('bolt', { doubled: false } as PartPick)
    expect(onPickPart).toHaveBeenCalledWith('bolt')
    stub.onPick!('bolt', { doubled: true } as PartPick)
    expect(onPickPart).toHaveBeenCalledTimes(1)
  })

  it('collapses an exploded assembly before it opens the part picked', async () => {
    const frame = part('frame', 1)
    const bolt = part('bolt', 4)
    const order: Array<string> = []
    const close = vi.fn(() => void order.push('close'))
    const onPickPart = vi.fn((id: string) => void order.push(`open ${id}`))
    const motion = {} as ExplodeMotion
    render(
      scene([frame.model, bolt.model], { onPickPart, explode: { shown: true, motion, close } }),
    )
    await frame.load()
    await bolt.load()
    stub.onPick!('bolt', { doubled: false } as PartPick)
    expect(order).toEqual(['close', 'open bolt'])
  })

  it('draws its grid and axes as the collection’s own, as they are turned, and none in part mode', async () => {
    const frame = part('frame', 1)
    const bolt = part('bolt', 4)
    const models = [frame.model, bolt.model]
    const shown = render(scene(models, { furniture: { grid: true, axes: false } }))
    await frame.load()
    await bolt.load()
    const children = screen.getByTestId('collection-children')
    expect(children.contains(screen.getByTestId('grid'))).toBe(true)
    expect(screen.queryByTestId('axes')).toBeNull()
    shown.rerender(scene(models, { furniture: { grid: false, axes: true } }))
    expect(screen.queryByTestId('grid')).toBeNull()
    expect(children.contains(screen.getByTestId('axes'))).toBe(true)
    // Part mode's are its part's, drawn by the host.
    shown.rerender(scene(models, { activeId: 'frame', furniture: { grid: true, axes: true } }))
    expect(screen.queryByTestId('grid')).toBeNull()
    expect(screen.queryByTestId('axes')).toBeNull()
  })
})

describe('bodies not quoted', () => {
  /** Two copies of a shape with no part, each at its own placement. */
  const COPIES: ReadonlyArray<AssemblyCopy> = [0, 1].map((n) => ({
    body: 2,
    n,
    placement: { ...IDENTITY, location: { x: 10 * (n + 1), y: 0, z: 0 } },
    own: false,
    stockFor: [],
  }))

  it('draws them in the body’s grey and edges, unlike a part not made, picked to select them', async () => {
    const frame = part('frame', 1)
    const spacer = part('spacer', 0)
    const lid = part('shape:2', 2, COPIES, { shapeIndex: 2 })
    const upload = part('upload', 0, ALONE, { shapeIndex: 0 })
    const onPickPart = vi.fn()
    const onPickBody = vi.fn()
    const drawnWhole = createDrawnIds()
    render(
      scene([frame.model, spacer.model, lid.model, upload.model], {
        onPickPart,
        onPickBody,
        drawnWhole,
      }),
    )
    for (const each of [frame, spacer, lid, upload]) {
      await each.load()
    }
    expect(
      stub.items!.map(({ id, opacity, theme, hover }) => ({ id, opacity, theme, hover })),
    ).toEqual([
      // Its shapes 0 and 2 the bodies', the parts whose shapes are not known yet come after them.
      { id: 'frame', opacity: 1, theme: { part: 4 }, hover: true },
      { id: 'spacer', opacity: NOT_MADE_OPACITY, theme: { part: 5 }, hover: true },
      { id: 'shape:2:2:0', opacity: BODY_OPACITY, theme: BODY_THEME, hover: true },
      { id: 'shape:2:2:1', opacity: BODY_OPACITY, theme: BODY_THEME, hover: true },
      { id: 'upload', opacity: BODY_OPACITY, theme: BODY_THEME, hover: true },
    ])
    // Its copies drawn show its count: no label.
    expect(screen.queryByTestId('label')).toBeNull()
    // Among the bodies drawn, for the Explode.
    expect(drawnWhole.get()).toEqual(['frame', 'spacer', 'shape:2:2:0', 'shape:2:2:1', 'upload'])
    stub.onPick!('shape:2:2:1', { doubled: false } as PartPick)
    stub.onPick!('upload', { doubled: false } as PartPick)
    expect(onPickBody.mock.calls).toEqual([[2], [0]])
    expect(onPickPart).not.toHaveBeenCalled()
  })

  it('is of the assembly round the part planned, in the body’s grey, and inert', async () => {
    const bolt = part('bolt', 1)
    const lid = part('shape:2', 2, COPIES, { shapeIndex: 2 })
    render(scene([bolt.model, lid.model], { activeId: 'bracket' }))
    await bolt.load()
    await lid.load()
    expect(stub.items).toEqual([
      // After the lid's shape 2, and those before it: its own shape not known.
      expect.objectContaining({ id: 'bolt', ...around(4) }),
      expect.objectContaining({ id: 'shape:2:2:0', theme: BODY_THEME }),
      expect.objectContaining({ id: 'shape:2:2:1', theme: BODY_THEME }),
    ])
    expect(stub.onPick).toBeUndefined()
  })
})

describe('each part’s colour', () => {
  it('is its shape’s, a body not quoted holding its place: marking one moves no other part’s', async () => {
    const frame = part('frame', 1, ALONE, null, 3)
    const lid = part('shape:1', 1, ALONE, { shapeIndex: 1 })
    const lidMarked = part('lid', 1, ALONE, null, 1)
    const first = render(scene([frame.model, lid.model]))
    await frame.load()
    await lid.load()
    const colourOf = (id: string) => stub.items!.find((item) => item.id === id)?.theme
    // The mock's `bodyColors` numbers what it is handed from 1: shape 3 is the fourth.
    expect(colourOf('frame')).toEqual({ part: 4 })
    first.rerender(scene([lidMarked.model, frame.model]))
    await lidMarked.load()
    expect(colourOf('lid')).toEqual({ part: 2 })
    expect(colourOf('frame')).toEqual({ part: 4 })
  })
})

describe('between the modes', () => {
  it('changes each part’s look by the part planned, the one collection kept and framed once', async () => {
    const frame = part('frame', 1)
    const bolt = part('bolt', 4)
    const models = [frame.model, bolt.model]
    const shown = render(scene(models))
    await frame.load()
    await bolt.load()
    expect(stub.items!.map(({ id, theme }) => ({ id, theme }))).toEqual([
      { id: 'frame', theme: { part: 1 } },
      { id: 'bolt', theme: { part: 2 } },
    ])
    // A part opened: the rest ghosted round it, the pick gone, as props.
    shown.rerender(scene(models, { activeId: 'frame' }))
    expect(stub.items).toEqual([expect.objectContaining({ id: 'bolt', ...around(2) })])
    expect(stub.subject).toBe('frame')
    expect(stub.onPick).toBeUndefined()
    // Another part: the first ghosted in its place.
    shown.rerender(scene(models, { activeId: 'bolt' }))
    expect(stub.items).toEqual([expect.objectContaining({ id: 'frame', ...around(1) })])
    // Back to the assembly: every part in its colour again, and pickable.
    shown.rerender(scene(models))
    expect(stub.items!.map(({ id }) => id)).toEqual(['frame', 'bolt'])
    expect(stub.onPick).toBeTypeOf('function')
    expect(stub.subject).toBeNull()
    expect(stub.collections).toBe(1)
    // Framed the first time only: the camera is the person's after that.
    expect(stub.controls.frameBox).toHaveBeenCalledTimes(1)
  })
})

/*
  The l-form of the example assembly: one body the file places three times. And a pin, one copy.
*/
const TURNED = {
  location: { x: 27, y: 30, z: -3 },
  axis: { x: -1, y: 0, z: 0 },
  refDirection: { x: 0, y: -1, z: 0 },
}
const RAISED = {
  location: { x: 30, y: 3, z: 27 },
  axis: { x: 0, y: 1, z: 0 },
  refDirection: { x: 0, y: 0, z: -1 },
}
const lForm = (count = 3, stockFor: ReadonlyArray<string> = []) =>
  part('l-form', count, [
    { body: 0, n: 0, placement: IDENTITY, own: true, stockFor },
    { body: 0, n: 1, placement: TURNED, own: false, stockFor: [] },
    { body: 0, n: 2, placement: RAISED, own: false, stockFor: [] },
  ])
const pin = () => part('pin', 1, [{ body: 1, n: 0, placement: IDENTITY, own: true, stockFor: [] }])

describe('a part drawn from its shape’s display mesh', () => {
  /** The l-form as its shape's display mesh gives it: six faces of two triangles. */
  const meshed = async () => {
    const { displayMeshModel } = await import('@toolpath/viewer/engine')
    const model = displayMeshModel({
      partId: 'engine-l-form',
      meshGlbUrl: 'https://storage.example/l-form.glb',
      meshPointCount: 8,
      meshTriangleCount: 12,
      faceTriangleCounts: [2, 2, 2, 2, 2, 2],
    })
    const form = lForm()
    stub.resources.set(model, form.resource)
    stub.resources.delete(form.model.model)
    return { ...form, model: { ...form.model, model } }
  }

  it('draws every copy at its placement from the mesh’s model, each face a region, picked as the part', async () => {
    const form = await meshed()
    const onPickPart = vi.fn()
    render(scene([form.model], { onPickPart }))
    await form.load()
    expect(stub.items!.map(({ id, placement }) => ({ id, placement }))).toEqual([
      { id: 'l-form', placement: undefined },
      { id: 'l-form:0:1', placement: TURNED },
      { id: 'l-form:0:2', placement: RAISED },
    ])
    stub.items!.forEach((item) => {
      expect(item.model).toBe(form.model.model)
      expect(item.geometry).toBe(form.resource.geometry)
    })
    expect(form.model.model.regions.map(({ triangles }) => triangles)).toEqual([
      { start: 0, end: 2 },
      { start: 2, end: 4 },
      { start: 4, end: 6 },
      { start: 6, end: 8 },
      { start: 8, end: 10 },
      { start: 10, end: 12 },
    ])
    stub.onPick!('l-form:0:2', { doubled: false } as PartPick)
    expect(onPickPart).toHaveBeenCalledWith('l-form')
  })

  it('takes up the mesh’s model as it lands in place of the report’s, the collection kept', async () => {
    const report = lForm()
    const shown = render(scene([report.model]))
    await report.load()
    const form = await meshed()
    shown.rerender(scene([form.model]))
    await form.load()
    expect(stub.items!.map(({ id }) => id)).toEqual(['l-form', 'l-form:0:1', 'l-form:0:2'])
    stub.items!.forEach((item) => expect(item.model).toBe(form.model.model))
    expect(stub.collections).toBe(1)
  })
})

describe('a part’s copies', () => {
  it('draws each copy where its file places it, all sharing the part’s mesh', async () => {
    const form = lForm()
    render(scene([form.model]))
    await form.load()
    expect(stub.items!.map(({ id, placement }) => ({ id, placement }))).toEqual([
      // The identity is left to the viewer: no placement.
      { id: 'l-form', placement: undefined },
      { id: 'l-form:0:1', placement: TURNED },
      { id: 'l-form:0:2', placement: RAISED },
    ])
    const [first, ...rest] = stub.items!
    rest.forEach((item) => {
      expect(item.geometry).toBe(first!.geometry)
      expect(item.model).toBe(first!.model)
    })
    expect(new Set(stub.items!.map(({ id }) => id)).size).toBe(3)
  })

  it('draws every copy of a part in its colour in assembly mode, and picks the part', async () => {
    const form = lForm()
    const pins = pin()
    const onPickPart = vi.fn()
    render(scene([form.model, pins.model], { onPickPart }))
    await form.load()
    await pins.load()
    expect(stub.items!.map(({ id, theme, depthLayer }) => ({ id, theme, depthLayer }))).toEqual([
      { id: 'l-form', theme: { part: 1 }, depthLayer: 0 },
      { id: 'l-form:0:1', theme: { part: 1 }, depthLayer: 0 },
      { id: 'l-form:0:2', theme: { part: 1 }, depthLayer: 0 },
      { id: 'pin', theme: { part: 2 }, depthLayer: 1 },
    ])
    // Framed on every copy.
    expect(stub.controls.frameBox).toHaveBeenCalledWith([
      'l-form',
      'l-form:0:1',
      'l-form:0:2',
      'pin',
    ])
    stub.onPick!('l-form:0:2', { doubled: false } as PartPick)
    expect(onPickPart).toHaveBeenCalledWith('l-form')
  })

  it('leaves the part planned’s own copy to its page, wherever it is placed, the rest the assembly', async () => {
    // Its own body's first copy placed off the identity, and another body's at it.
    const form = part('l-form', 3, [
      { body: 0, n: 0, placement: TURNED, own: true, stockFor: [] },
      { body: 1, n: 0, placement: IDENTITY, own: false, stockFor: [] },
      { body: 1, n: 1, placement: RAISED, own: false, stockFor: [] },
    ])
    render(scene([form.model], { activeId: 'l-form' }))
    await form.load()
    expect(stub.items).toEqual([
      expect.objectContaining({ id: 'l-form:1:0', ...around(1) }),
      expect.objectContaining({ id: 'l-form:1:1', placement: RAISED, ...around(1) }),
    ])
  })

  it('leaves the part planned at the identity to its page, its other copies the assembly', async () => {
    const form = lForm()
    const pins = pin()
    render(scene([form.model, pins.model], { activeId: 'l-form' }))
    await form.load()
    await pins.load()
    expect(stub.items).toEqual([
      expect.objectContaining({ id: 'l-form:0:1', placement: TURNED, ...around(1) }),
      expect.objectContaining({ id: 'l-form:0:2', placement: RAISED, ...around(1) }),
      expect.objectContaining({ id: 'pin', ...around(2) }),
    ])
  })

  it('draws the copy the part planned is cut from as the stock, and only that copy', async () => {
    const form = lForm(2, ['pin'])
    const pins = pin()
    // `stockId` is the page's, by part: the bodies say which copy.
    render(scene([form.model, pins.model], { activeId: 'pin', stockId: 'l-form' }))
    await form.load()
    await pins.load()
    expect(stub.items).toEqual([
      expect.objectContaining({ id: 'l-form', ...STOCK_APPEARANCE }),
      expect.objectContaining({ id: 'l-form:0:1', ...around(1) }),
      expect.objectContaining({ id: 'l-form:0:2', ...around(1) }),
    ])
  })

  it('frames assembly mode once the bodies have settled, on every copy, the own copy kept', async () => {
    const alone = part('l-form', 3)
    const shown = render(scene([alone.model], { bodiesSettled: false }))
    await alone.load()
    // Drawn, one copy at the identity, but not framed while the bodies are read.
    expect(stub.items!.map(({ id }) => id)).toEqual(['l-form'])
    expect(stub.controls.frameBox).not.toHaveBeenCalled()
    // The bodies land: the copies, the own one the same item, and framed on them all.
    const placed = lForm()
    stub.resources.set(placed.model.model, alone.resource)
    shown.rerender(scene([placed.model]))
    expect(stub.items!.map(({ id }) => id)).toEqual(['l-form', 'l-form:0:1', 'l-form:0:2'])
    expect(stub.controls.frameBox).toHaveBeenCalledTimes(1)
    expect(stub.controls.frameBox).toHaveBeenCalledWith(['l-form', 'l-form:0:1', 'l-form:0:2'])
    expect(stub.collections).toBe(1)
  })

  it('labels a part only where its copies don’t show its count, on its first copy', async () => {
    const over = lForm(5)
    const shown = render(scene([over.model]))
    await over.load()
    const label = screen.getByTestId('label')
    expect(label).toHaveTextContent('×5')
    expect(label.closest('[data-item]')).toHaveAttribute('data-item', 'l-form')
    expect(screen.getAllByTestId('label')).toHaveLength(1)

    // Its count its copies: each copy is there to see.
    shown.rerender(scene([{ ...over.model, count: 3 }]))
    expect(screen.queryByTestId('label')).toBeNull()

    // Not made: no label, every copy faded.
    shown.rerender(scene([{ ...over.model, count: 0 }]))
    expect(screen.queryByTestId('label')).toBeNull()
    expect(stub.items!.map(({ opacity }) => opacity)).toEqual([
      NOT_MADE_OPACITY,
      NOT_MADE_OPACITY,
      NOT_MADE_OPACITY,
    ])
  })
})
