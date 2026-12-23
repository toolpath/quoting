// @vitest-environment jsdom
import { StrictMode, act, useState, type ReactNode, type Ref } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { UnitsProvider } from '../common/units-context'
import { ViewerPrefsProvider, type ViewerPrefs } from '../common/viewer-prefs-context'
import { PartViewer } from './part-viewer'
import { usePlayback, type Playback } from '../viewer/use-playback'
import { useRemovalPreview } from '../viewer/use-removal-preview'
import type { ViewerCanvasProps } from '../viewer/viewer-canvas'
import type { AssemblyRound, ViewerToolGates, ViewerToolState } from './viewer-toolbar-controls'
import { createAssemblyShownStore } from '../viewer/assembly-shown'
import { createDrawnIds } from '../viewer/drawn-round'
import { ViewerSlotContext, createPartStore, type ViewerSlot } from '../viewer/viewer-slot'
import type { HoverStore } from '../viewer/hover-store'
import type { HoverNote } from '../viewer/part-hover-card'
import type { FeatureSheets } from '@toolpath/dfm/model'
import { catalogThread, statedThreadOf } from '@toolpath/plan'
import type { StatedThreads } from '../viewer/thread-marks'
import type { Loadable } from '@toolpath/ui'
import type {
  ExplodeMotion,
  MeasureGroup,
  PartPick,
  ViewerHandle,
  ViewerTheme,
} from '@toolpath/viewer'
import type { ExplodeControls } from './explode-controls'
import type { RegionFrameRequest } from './part-viewer'
import { REMOVAL_BUSY, REMOVAL_FAILED, type RemovalStatus } from '../viewer/removal/types'
import type * as ApiModule from '../api'

const canvas = vi.hoisted(() => ({ props: null as ViewerCanvasProps | null, renders: 0 }))
vi.mock('../viewer/viewer-canvas', () => ({
  ViewerCanvas: (props: ViewerCanvasProps) => {
    canvas.props = props
    canvas.renders += 1
    return <div>Canvas</div>
  },
}))
/*
  The package's motion as the app reads it: a move waits while pieces hold it, `active` while
  apart or moving. The real one comes with three.js and its camera, which jsdom cannot install;
  `use-explode.ts` loads it as the canvas does, and its easing and timing are the package's.
*/
const motions = vi.hoisted(() => {
  type Snapshot = ReturnType<ExplodeMotion['getSnapshot']>
  const create = (initial = 0) => {
    let snapshot: Snapshot = {
      amount: initial,
      mode: 'idle',
      active: initial > 0,
      preparing: false,
    }
    let target = initial
    const listeners = new Set<() => void>()
    const publish = (next: Partial<Snapshot>) => {
      const merged = { ...snapshot, ...next }
      snapshot = { ...merged, active: merged.amount > 0 || merged.mode === 'moving' }
      for (const listener of Array.from(listeners)) {
        listener()
      }
    }
    return {
      get value() {
        return snapshot.amount
      },
      subscribe: (listener: () => void) => {
        listeners.add(listener)
        return () => {
          listeners.delete(listener)
        }
      },
      getSnapshot: () => snapshot,
      set: (amount: number) => publish({ amount, mode: 'idle' }),
      moveTo: vi.fn((to: number) => {
        if (to === snapshot.amount && snapshot.mode === 'idle') {
          return
        }
        target = to
        publish({ mode: 'waiting' })
      }),
      hold: () => () => {},
      /** The move lands where it was going. */
      land: () => publish({ amount: target, mode: 'idle' }),
    }
  }
  return { create }
})
type FakeMotion = ReturnType<typeof motions.create>
vi.mock('@toolpath/viewer', () => ({ createExplodeMotion: motions.create }))
/** The move under way lands. */
const land = (motion: ExplodeMotion) => act(async () => (motion as unknown as FakeMotion).land())
const datasheets = vi.hoisted(() => ({
  reads: 0,
  /** Whether the part's model reads fail, as a network that drops them does. */
  failing: false,
}))
vi.mock('../api', async (original) => ({
  ...(await original<typeof ApiModule>()),
  fetchPartMesh: async () => {
    datasheets.reads += 1
    if (datasheets.failing) {
      throw new Error('offline')
    }
    return { meshGlbUrl: '/mesh.glb' }
  },
  fetchPartReport: async () => {
    datasheets.reads += 1
    if (datasheets.failing) {
      throw new Error('offline')
    }
    return { meshTriangleCount: 1, regions: [{ triangleEnd: 1 }] }
  },
}))
// Fake only the rendering/control boundaries; PartViewer and the playback/session hooks use
// real React effects, refs, focus and state, including their lazy imports.
interface ToolbarProps {
  explode?: ExplodeControls
  state: ViewerToolState
  gates: ViewerToolGates
  onChange: (next: ViewerToolState) => void
  onPlay?: () => void
  playRef: Ref<HTMLButtonElement>
  assembly?: AssemblyRound
  viewerPrefs: ViewerPrefs
  vise?: boolean
  arrows?: boolean
  arrowsOff?: string | null
  onViewerPrefs: (change: Partial<ViewerPrefs>) => void
}
const toolbar = vi.hoisted(() => ({ props: null as ToolbarProps | null }))
const EXPLOSION = {
  explodePlan: {
    key: 'plan/run',
    orientations: [{ id: 'setup', direction: { x: 0, y: 0, z: 1 }, featureTags: ['a'], color: 1 }],
  },
  explodeRuleTags: [],
  explodeRuleHighlights: [],
}
interface CardProps {
  store: HoverStore
  noteOf?: (tag: string) => HoverNote | null
}
// The card as it reads the store: the tag of the pick under the pointer, and the page's note on it.
vi.mock('../viewer/part-hover-card', async () => {
  const { useHoverPick } = await import('../viewer/hover-store')
  return {
    PartHoverCard: ({ store, noteOf }: CardProps) => {
      const pick = useHoverPick(store)
      const note = pick?.best ? noteOf?.(pick.best) : null
      return pick ? (
        <p data-hover-card>
          {pick.best} {note ? `${note.title}: ${note.lines.join(', ')}` : ''}
        </p>
      ) : null
    },
  }
})
vi.mock('./viewer-tools', () => ({
  ViewerTools: (props: ToolbarProps) => {
    toolbar.props = props
    return (
      <button ref={props.playRef} onClick={props.onPlay}>
        Open playback
      </button>
    )
  },
}))
interface BarProps {
  onClose: () => void
  playRef: Ref<HTMLButtonElement>
  onRemovalPreview: (enabled: boolean) => void
  removalPreview: boolean
  removalStatus?: RemovalStatus | null
  stockMissing?: boolean
  playback: Playback
}
const bar = vi.hoisted(() => ({ props: null as BarProps | null }))
vi.mock('../viewer/playback-bar', () => ({
  PlaybackBar: (props: BarProps) => {
    bar.props = props
    const { onClose, playRef, onRemovalPreview, removalPreview, playback } = props
    return (
      <>
        <button ref={playRef} onClick={playback.onPlayPause}>
          Play playback
        </button>
        <button onClick={() => onRemovalPreview(!removalPreview)}>Toggle removal</button>
        <button onClick={onClose}>Close playback</button>
      </>
    )
  },
}))

const path = { points: [0, 0, 0, 1, 0, 0], sections: [{ start: 0, end: 2, kind: 'Cutting' }] }
const order = [{ actionId: 'a', sourceKey: 'a', total: 1 }]
const Session = ({
  scope,
  stockStatus = null,
}: {
  scope: string
  stockStatus?: 'loading' | 'unavailable' | null
}) => {
  const [actionId, select] = useState<string | null>('a')
  const playback = usePlayback({
    scope,
    actionId,
    selection: actionId ? [actionId] : [],
    order,
    toolpathOf: () => path,
    failedOf: () => false,
    select,
    prefetch: () => {},
  })
  const removal = useRemovalPreview(playback.open, scope)
  return (
    <>
      <button onClick={() => select(null)}>Select setup</button>
      <PartViewer
        partId="part"
        analysis="ready"
        playback={playback}
        removalPreview={removal.enabled}
        onRemovalPreview={removal.change}
        stockStatus={stockStatus}
        removalCheckpoints={{
          scope,
          actionId: 'a',
          status: 'ready',
          before: new ArrayBuffer(16),
          after: new ArrayBuffer(16),
          message: null,
        }}
      />
    </>
  )
}
/** A page around the viewer that renders again without changing what it hands down. */
const Page = () => {
  const [, renderAgain] = useState(0)
  const [selection, setSelection] = useState<Array<string>>(['a'])
  return (
    <>
      <button onClick={() => renderAgain((count) => count + 1)}>Render page again</button>
      <button onClick={() => setSelection(['b'])}>Change selection</button>
      <PartViewer partId="part" analysis="ready" selection={selection} />
    </>
  )
}
const PLAN_PAINT = [{ tag: 'Pocket1', color: 1 }]
const note = (tag: string): HoverNote => ({ title: 'Operations', lines: [`Finish ${tag}`] })
/** A plan-like page: flagged sharp corners and its paint in fresh lists each render. */
const CornerPage = ({
  onHover,
  selection,
  directions,
  theme,
  featureHover,
}: {
  onHover?: (pick: PartPick | null) => void
  selection?: Array<string>
  directions?: boolean
  theme?: Partial<ViewerTheme>
  featureHover?: boolean
}) => {
  const [, renderAgain] = useState(0)
  return (
    <>
      <button onClick={() => renderAgain((count) => count + 1)}>Render page again</button>
      <PartViewer
        partId="part"
        analysis="ready"
        sharpCorners={['Pocket1']}
        highlights={PLAN_PAINT}
        directions={directions}
        featureHover={featureHover}
        hoverNote={note}
        selection={selection}
        onHoverFeature={onHover}
        theme={theme}
      />
    </>
  )
}
/** A page with the part's sheets as it reads them, as the plan and estimate pages do. */
const ThreadPage = ({
  sheets,
  statedThreads,
}: {
  sheets?: Loadable<FeatureSheets> | undefined
  statedThreads?: StatedThreads
}) => {
  const [, renderAgain] = useState(0)
  return (
    <>
      <button onClick={() => renderAgain((count) => count + 1)}>Render page again</button>
      <PartViewer partId="part" analysis="ready" sheets={sheets} statedThreads={statedThreads} />
    </>
  )
}
/** An M8 stated on a hole of a part that models no thread, under its current analysis. */
const STATED: StatedThreads = {
  threads: [
    {
      regions: [3, 4],
      preparationId: 'prep-1',
      threading: statedThreadOf(catalogThread('ISO M8x1.25 6H Coarse')!),
    },
  ],
  preparationId: 'prep-1',
}
const THREADED: FeatureSheets = {
  hole1: { kind: 'Hole', threading: { basicDiameter: 8, threadPitch: 1.25 } },
  stud1: {
    kind: 'CircularWall',
    threading: { basicDiameter: 10, threadPitch: 1.5, external: true },
  },
  pocket1: { kind: 'Pocket' },
}
const pickOf = (best: string) => ({ best, region: 3 }) as unknown as PartPick
let root: Root
let container: HTMLDivElement
const render = async (scope = 'accepted', page: ReactNode = <Session scope={scope} />) =>
  act(async () =>
    root.render(
      <StrictMode>
        <UnitsProvider>
          <ViewerPrefsProvider>{page}</ViewerPrefsProvider>
        </UnitsProvider>
      </StrictMode>,
    ),
  )
const click = async (label: string) => {
  const button = [...container.querySelectorAll('button')].find(
    (button) => button.textContent === label,
  )
  expect(button).toBeDefined()
  await act(async () => button!.click())
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  canvas.props = null
  toolbar.props = null
  bar.props = null
  datasheets.failing = false
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

describe('mounted viewer/playback integration', () => {
  it('offers Explode only with calculated assignments and evaluated rules, including zero violations', async () => {
    for (const missing of [
      {},
      { explodePlan: EXPLOSION.explodePlan },
      { ...EXPLOSION, explodeRuleTags: undefined },
      { ...EXPLOSION, explodeRuleHighlights: undefined },
      { ...EXPLOSION, explodePlan: { ...EXPLOSION.explodePlan, orientations: [] } },
    ]) {
      await render('accepted', <PartViewer partId="part" analysis="ready" {...missing} />)
      expect(toolbar.props!.explode).toBeUndefined()
      expect(canvas.props!.explodePreview).toBeUndefined()
    }
    await render('accepted', <PartViewer partId="part" analysis="ready" {...EXPLOSION} />)
    expect(toolbar.props!.explode).toBeDefined()
    expect(toolbar.props!.explode!.rules).toBe(false)
  })

  it('closes the explosion when Review Plan data is withdrawn', async () => {
    await render('accepted', <PartViewer partId="part" analysis="ready" {...EXPLOSION} />)
    await act(async () => toolbar.props!.explode!.onToggle())
    const preview = canvas.props!.explodePreview!
    await act(async () => preview.motion.set(0.5))
    await render('accepted', <PartViewer partId="part" analysis="ready" />)
    expect(toolbar.props!.explode).toBeUndefined()
    expect(canvas.props!.explodePreview).toBeUndefined()
    expect(preview.motion.getSnapshot()).toMatchObject({ amount: 0, mode: 'idle' })
    await render('accepted', <PartViewer partId="part" analysis="ready" {...EXPLOSION} />)
    expect(toolbar.props!.explode!.active).toBe(false)
    expect(toolbar.props!.explode!.enabled).toBe(false)
  })
  it('gives Rules the evaluated violations and their paint, not the selection or highlights, and keeps the amount across modes', async () => {
    const plan = {
      key: 'plan/run',
      orientations: [
        {
          id: 'setup',
          direction: { x: 0, y: 0, z: 1 },
          featureTags: ['violated', 'unflagged'],
          color: 1,
        },
      ],
    }
    const tags = ['violated']
    const ruleHighlights = [{ tag: 'violated', color: 0xff0000, weight: 0.85 }]
    const page = (rules: boolean) => (
      <PartViewer
        partId="part"
        analysis="ready"
        explodePlan={plan}
        explodeRuleTags={tags}
        explodeRuleHighlights={ruleHighlights}
        explodeByRules={{ on: rules, onToggle: () => {} }}
        selection={['unflagged']}
        highlights={[{ tag: 'unflagged', color: 1 }]}
      />
    )
    await render('accepted', page(true))
    await act(async () => toolbar.props!.explode!.onToggle())
    expect(canvas.props!.explodePreview!.plan).toBe(plan)
    expect(canvas.props!.explodePreview!.ruleFeatureTags).toBe(tags)
    expect(canvas.props!.explodePreview!.ruleHighlights).toBe(ruleHighlights)
    await act(async () => canvas.props!.explodePreview!.motion.set(0.5))
    await render('accepted', page(false))
    expect(canvas.props!.explodePreview!.plan).toBe(plan)
    expect(canvas.props!.explodePreview!.ruleFeatureTags).toBeUndefined()
    expect(canvas.props!.explodePreview!.motion.value).toBe(0.5)
  })

  it('moves out once pressed, inspects exploded picks, and disposes the scene once collapsed', async () => {
    const edit = vi.fn()
    const inspect = vi.fn()
    await render(
      'accepted',
      <PartViewer
        partId="part"
        analysis="ready"
        {...EXPLOSION}
        onPickFeature={edit}
        onInspectFeature={inspect}
      />,
    )
    expect(toolbar.props?.explode).toBeDefined()
    await act(async () => toolbar.props!.explode!.onToggle())
    const preview = canvas.props!.explodePreview!
    // Mounted to warm; the move waits for its pieces, and the part stays until they move.
    expect(preview.motion.moveTo).toHaveBeenLastCalledWith(1)
    expect(preview.active).toBe(false)
    expect(preview.motion.value).toBe(0)
    // An exploded piece clicked is inspected, and never reaches the page's editing pick.
    await act(async () => preview.onInspect!(pickOf('a')))
    expect(inspect).toHaveBeenCalledWith(pickOf('a'))
    expect(edit).not.toHaveBeenCalled()
    await land(preview.motion)
    expect(canvas.props!.explodePreview!.active).toBe(true)
    expect(preview.motion.value).toBe(1)
    await act(async () => toolbar.props!.explode!.onToggle())
    expect(preview.motion.moveTo).toHaveBeenLastCalledWith(0)
    // Still mounted while it collapses; gone once it has.
    expect(canvas.props!.explodePreview).toBeDefined()
    await land(preview.motion)
    expect(preview.motion.value).toBe(0)
    expect(canvas.props!.explodePreview).toBeUndefined()
    // Exploding again mounts a fresh scene, which warms before it moves.
    await act(async () => toolbar.props!.explode!.onToggle())
    expect(canvas.props!.explodePreview!.active).toBe(false)
    await land(preview.motion)
    expect(canvas.props!.explodePreview!.active).toBe(true)
    await act(async () => toolbar.props!.onChange({ ...toolbar.props!.state, measuring: true }))
    expect(preview.motion.value).toBe(0)
    expect(canvas.props!.explodePreview).toBeUndefined()
  })

  it('disposes a scene that reports a problem, and clears the problem when what it checked changes', async () => {
    const page = (rules: boolean) => (
      <PartViewer
        partId="part"
        analysis="ready"
        {...EXPLOSION}
        explodeByRules={{ on: rules, onToggle: () => {} }}
      />
    )
    await render('accepted', page(true))
    await act(async () => toolbar.props!.explode!.onToggle())
    const problem = 'No rule violations to explode'
    await act(async () => canvas.props!.explodePreview!.onProblem(problem))
    expect(canvas.props!.explodePreview).toBeUndefined()
    expect(toolbar.props!.explode!.enabled).toBe(false)
    expect(toolbar.props!.explode!.problem).toBe(problem)
    // Plan instead of Rules: the closed scene's finding no longer applies, and nothing is rebuilt.
    await render('accepted', page(false))
    expect(toolbar.props!.explode!.problem).toBeNull()
    expect(canvas.props!.explodePreview).toBeUndefined()
  })

  it('cancels a pending explosion before its pieces move', async () => {
    await render('accepted', <PartViewer partId="part" analysis="ready" {...EXPLOSION} />)
    await act(async () => toolbar.props!.explode!.onToggle())
    const preview = canvas.props!.explodePreview!
    await act(async () => toolbar.props!.explode!.onToggle())
    // Stopped where it was, rather than run a move to where it already is.
    expect(preview.motion.getSnapshot()).toMatchObject({ amount: 0, mode: 'idle', active: false })
    expect(canvas.props!.explodePreview).toBeUndefined()
  })
  it('leaves Play off the toolbar of a page with no playback', async () => {
    await render('accepted', <PartViewer partId="part" analysis="ready" />)
    expect(toolbar.props!.onPlay).toBeUndefined()
  })
  it('hands focus across toolbar/bar swaps and clears removal inputs when playback closes', async () => {
    await render()
    expect(container.textContent).toContain('Canvas')
    expect(canvas.props?.playback).toBeNull()
    await click('Open playback')
    expect(document.activeElement?.textContent).toBe('Play playback')
    expect(canvas.props?.playback?.actionId).toBe('a')
    await click('Toggle removal')
    const bridge = canvas.props!.removalBridge!
    expect(bridge.enabled).toBe(true)
    expect(canvas.props?.removalInput?.clock).toBe(canvas.props?.playback?.clock)
    await click('Close playback')
    expect(document.activeElement?.textContent).toBe('Open playback')
    expect(bridge.enabled).toBe(false)
    expect(canvas.props?.removalInput).toBeUndefined()
    expect(canvas.props?.removalCheckpoints).toBeUndefined()
    await click('Open playback')
    expect(canvas.props?.removalBridge).toBeUndefined()
  })
  it('hands the bar what Material Removal is doing only while it is on, and stock’s missing model', async () => {
    await render('accepted', <Session scope="accepted" stockStatus="unavailable" />)
    await click('Open playback')
    // Stock on and no removal: the bar says the stock shows its planned size.
    expect(bar.props?.stockMissing).toBe(true)
    expect(bar.props?.removalStatus).toBeNull()
    await click('Toggle removal')
    await act(async () => canvas.props!.onRemovalStatus(REMOVAL_BUSY))
    expect(bar.props?.removalStatus).toBe(REMOVAL_BUSY)
    // Removal draws its own stock: the line about the planned size goes.
    expect(bar.props?.stockMissing).toBe(false)
    await act(async () => canvas.props!.onRemovalStatus(REMOVAL_FAILED))
    expect(bar.props?.removalStatus).toBe(REMOVAL_FAILED)
    await click('Toggle removal')
    expect(bar.props?.removalStatus).toBeNull()
  })
  it('disables the shared bridge on non-action selection and calculation changes', async () => {
    await render()
    await click('Open playback')
    await click('Toggle removal')
    const bridge = canvas.props!.removalBridge!
    await render('new-calculation')
    expect(bridge.enabled).toBe(false)
    expect(canvas.props?.removalCheckpoints).toBeUndefined()
    await click('Open playback')
    await click('Toggle removal')
    expect(bridge.enabled).toBe(true)
    await click('Select setup')
    expect(bridge.enabled).toBe(false)
    expect(canvas.props?.playback).toBeNull()
  })
  it('leaves the canvas alone when the page renders again with the same props', async () => {
    await render('accepted', <Page />)
    expect(container.textContent).toContain('Canvas')
    const drawn = canvas.renders
    await click('Render page again')
    expect(canvas.renders).toBe(drawn)
    await click('Change selection')
    expect(canvas.renders).toBeGreaterThan(drawn)
    expect(canvas.props?.selection).toEqual(['b'])
  })
})

/** Explode pressed and its pieces out. */
const exploded = async () => {
  await act(async () => toolbar.props!.explode!.onToggle())
  await land(canvas.props!.explodePreview!.motion)
  expect(canvas.props!.explodePreview!.active).toBe(true)
}
/** The viewer's handle, as the canvas would fill it in once mounted. */
const attachViewer = () => {
  const viewer = { fit: vi.fn(), reset: vi.fn(), setView: vi.fn(), setSection: vi.fn() }
  canvas.props!.viewerRef.current = viewer as unknown as ViewerHandle
  return viewer
}
/** A closed or open playback bar, with nothing to play. */
const playbackOf = (open: boolean) =>
  ({
    open,
    playable: true,
    actionId: null,
    total: 0,
    onOpen: vi.fn(),
    onClose: vi.fn(),
    onPlayPause: vi.fn(),
    onSeek: vi.fn(),
  }) as unknown as Playback
/** Review Plan's DFM view, switched by the tray's Plan/Rules toggle. */
const RulesPage = ({ inspect }: { inspect: (pick: PartPick) => void }) => {
  const [rules, setRules] = useState(false)
  return (
    <PartViewer
      partId="part"
      analysis="ready"
      {...EXPLOSION}
      explodeByRules={{ on: rules, onToggle: () => setRules((was) => !was) }}
      onInspectFeature={inspect}
    />
  )
}

describe('the exploded view beside the other tools', () => {
  it.each(['measuring', 'sectioning', 'focus', 'wireframe'] as const)(
    'collapses when %s is turned on',
    async (key) => {
      await render('accepted', <PartViewer partId="part" analysis="ready" {...EXPLOSION} />)
      await exploded()
      const { motion } = canvas.props!.explodePreview!
      await act(async () => toolbar.props!.onChange({ ...toolbar.props!.state, [key]: true }))
      expect(motion.value).toBe(0)
      expect(canvas.props!.explodePreview).toBeUndefined()
    },
  )

  it('holds the measurements and the cut while exploded, and gives them back as they were', async () => {
    await render('accepted', <PartViewer partId="part" analysis="ready" {...EXPLOSION} />)
    const viewer = attachViewer()
    await act(async () =>
      toolbar.props!.onChange({ ...toolbar.props!.state, measuring: true, sectioning: true }),
    )
    const measured = [{ id: 1 }] as unknown as Array<MeasureGroup>
    await act(async () => canvas.props!.onMeasurements(measured))
    await exploded()
    // The canvas draws neither tool over the pieces; the bar keeps them pressed.
    expect(canvas.props!.tools).toMatchObject({ measuring: false, sectioning: false })
    expect(toolbar.props!.state).toMatchObject({ measuring: true, sectioning: true })
    expect(canvas.props!.measurements).toBe(measured)
    // Another control changed meanwhile does not take the part back.
    await act(async () => toolbar.props!.onChange({ ...toolbar.props!.state, grid: true }))
    const preview = canvas.props!.explodePreview!
    expect(preview.active).toBe(true)
    await act(async () => toolbar.props!.explode!.onToggle())
    await land(preview.motion)
    expect(canvas.props!.explodePreview).toBeUndefined()
    expect(canvas.props!.tools).toMatchObject({ measuring: true, sectioning: true })
    expect(canvas.props!.measurements).toBe(measured)
    expect(viewer.setSection).not.toHaveBeenCalled()
  })

  it('leaves the camera where it is as the part comes apart and back together', async () => {
    await render('accepted', <PartViewer partId="part" analysis="ready" {...EXPLOSION} />)
    const viewer = attachViewer()
    await exploded()
    const preview = canvas.props!.explodePreview!
    await act(async () => toolbar.props!.explode!.onToggle())
    await land(preview.motion)
    expect(canvas.props!.explodePreview).toBeUndefined()
    expect(viewer.reset).not.toHaveBeenCalled()
    expect(viewer.fit).not.toHaveBeenCalled()
    expect(viewer.setView).not.toHaveBeenCalled()
  })

  it.each([
    { takeover: 'playback opening', props: { playback: playbackOf(true) }, resets: false },
    { takeover: 'a list selection', props: { refocus: 1 }, resets: true },
    {
      takeover: 'a feature zoomed to',
      props: { frameRegions: { regions: [1] } as RegionFrameRequest },
      resets: false,
    },
  ])('collapses for $takeover', async ({ props, resets }) => {
    const page = (more = {}) => (
      <PartViewer
        partId="part"
        analysis="ready"
        {...EXPLOSION}
        playback={playbackOf(false)}
        {...more}
      />
    )
    await render('accepted', page())
    const viewer = attachViewer()
    await exploded()
    const { motion } = canvas.props!.explodePreview!
    await render('accepted', page(props))
    expect(motion.value).toBe(0)
    expect(canvas.props!.explodePreview).toBeUndefined()
    expect(viewer.reset).toHaveBeenCalledTimes(resets ? 1 : 0)
  })

  it('starts no request as it explodes, switches Plan and Rules, inspects and collapses', async () => {
    const request = vi.fn(() => Promise.reject(new Error('No request was expected')))
    vi.stubGlobal('fetch', request)
    const inspect = vi.fn()
    await render('accepted', <RulesPage inspect={inspect} />)
    const reads = datasheets.reads
    await exploded()
    const preview = canvas.props!.explodePreview!
    await act(async () => toolbar.props!.explode!.onModeToggle!())
    expect(canvas.props!.explodePreview!.ruleFeatureTags).toEqual([])
    await act(async () => toolbar.props!.explode!.onModeToggle!())
    expect(canvas.props!.explodePreview!.ruleFeatureTags).toBeUndefined()
    await act(async () => canvas.props!.explodePreview!.onInspect!(pickOf('a')))
    expect(inspect).toHaveBeenCalledTimes(1)
    await act(async () => toolbar.props!.explode!.onToggle())
    await land(preview.motion)
    expect(canvas.props!.explodePreview).toBeUndefined()
    expect(request).not.toHaveBeenCalled()
    expect(datasheets.reads).toBe(reads)
  })
})

describe('the toolbar’s controls past the display mesh', () => {
  it('offers Vise where the page hands one, greyed with none, and draws it while it is on', async () => {
    await render('accepted', <PartViewer partId="part" analysis="ready" />)
    expect(toolbar.props?.vise).toBeUndefined()
    await render('accepted', <PartViewer partId="part" analysis="ready" fixtureGlb={null} />)
    expect(toolbar.props?.vise).toBe(false)
    const glb = new ArrayBuffer(8)
    await render('accepted', <PartViewer partId="part" analysis="ready" fixtureGlb={glb} />)
    expect(toolbar.props?.vise).toBe(true)
    expect(canvas.props?.fixtureGlb).toBe(glb)
    expect(canvas.props?.tools.vise).toBe(true)
    const { state, onChange } = toolbar.props!
    await act(async () => onChange({ ...state, vise: false }))
    expect(canvas.props?.tools.vise).toBe(false)
    await act(async () => onChange({ ...state, vise: true }))
    expect(canvas.props?.tools.vise).toBe(true)
  })

  it('offers Arrows where the page draws arrows or a reach, handing the canvas whether they show', async () => {
    await render('accepted', <PartViewer partId="part" analysis="ready" />)
    expect(toolbar.props?.arrows).toBe(false)
    await render('accepted', <PartViewer partId="part" analysis="ready" arrows={[0]} />)
    expect(toolbar.props?.arrows).toBe(true)
    const reach = {
      direction: { x: 0, y: 0, z: 1 },
      maxTiltDeg: 45,
      color: 0x123456,
      frames: [{ direction: { x: 0, y: 0, z: 1 }, label: '1', color: 0x123456 }],
      open: null,
      alone: false,
      picking: false,
    }
    await render('accepted', <PartViewer partId="part" analysis="ready" tiltReach={reach} />)
    expect(toolbar.props?.arrows).toBe(true)
    expect(canvas.props?.tools.arrows).toBe(true)
    const { state, onChange } = toolbar.props!
    await act(async () => onChange({ ...state, arrows: false }))
    expect(canvas.props?.tools.arrows).toBe(false)
    // What it hides is still handed over: the canvas leaves it undrawn.
    expect(canvas.props?.tiltReach).toEqual(reach)
  })

  it('hands the toolbar why Arrows has nothing to draw, as the page says it', async () => {
    await render('accepted', <PartViewer partId="part" analysis="ready" arrows={[]} />)
    expect(toolbar.props?.arrowsOff).toBeUndefined()
    await render(
      'accepted',
      <PartViewer partId="part" analysis="ready" arrows={[]} arrowsOff="No setup open" />,
    )
    expect(toolbar.props?.arrows).toBe(true)
    expect(toolbar.props?.arrowsOff).toBe('No setup open')
  })

  it('draws the flagged sharp corners, leaving the page’s paint as it is', async () => {
    await render('accepted', <CornerPage />)
    expect(canvas.props?.sharpCorners).toEqual({ features: ['Pocket1'] })
    expect(canvas.props?.highlights).toBe(PLAN_PAINT)
    expect(toolbar.props?.gates.sharpCorners).toBeNull()
    // The memoized canvas is handed the same objects, so it would not draw again.
    const { sharpCorners, tools } = canvas.props!
    await click('Render page again')
    expect(canvas.props?.sharpCorners).toBe(sharpCorners)
    expect(canvas.props?.tools).toBe(tools)
    const { state, onChange } = toolbar.props!
    await act(async () => onChange({ ...state, sharpCorners: false }))
    expect(canvas.props?.sharpCorners).toBeNull()
    expect(canvas.props?.highlights).toBe(PLAN_PAINT)
  })

  it('hands the canvas the page’s selection colours: blue under the Plan page’s DFM (D-78)', async () => {
    const theme = { picked: 0x2563eb, highlight: 0x2563eb, hover: 0x93c5fd }
    await render('accepted', <CornerPage theme={theme} />)
    expect(canvas.props?.theme).toBe(theme)
  })

  it('draws the threads the sheets carry, holes’ and studs’, until Threads is turned off', async () => {
    await render('accepted', <ThreadPage sheets={{ status: 'ready', value: THREADED }} />)
    expect(toolbar.props?.gates.threads).toBeNull()
    // The sheets as read: the same object, so the memoized canvas would not draw again.
    expect(canvas.props?.threadSheets).toBe(THREADED)
    await click('Render page again')
    expect(canvas.props?.threadSheets).toBe(THREADED)
    const { state, onChange } = toolbar.props!
    await act(async () => onChange({ ...state, threads: false }))
    expect(canvas.props?.threadSheets).toBeNull()
  })

  it('draws the threads stated in Plan Part on a part that models none, until Threads is turned off', async () => {
    const pocketOnly: FeatureSheets = { pocket1: { kind: 'Pocket' } }
    await render(
      'accepted',
      <ThreadPage sheets={{ status: 'ready', value: pocketOnly }} statedThreads={STATED} />,
    )
    expect(toolbar.props?.gates.threads).toBeNull()
    expect(canvas.props?.statedThreads).toBe(STATED)
    const { state, onChange } = toolbar.props!
    await act(async () => onChange({ ...state, threads: false }))
    expect(canvas.props?.statedThreads).toBeNull()
  })

  it('keeps Threads closed where only stale threads are stated', async () => {
    const pocketOnly: FeatureSheets = { pocket1: { kind: 'Pocket' } }
    const stale: StatedThreads = { ...STATED, preparationId: 'prep-2' }
    await render(
      'accepted',
      <ThreadPage sheets={{ status: 'ready', value: pocketOnly }} statedThreads={stale} />,
    )
    expect(toolbar.props?.gates.threads).toMatch(/No hole or stud/)
  })

  it('says why Threads cannot work, and leaves it off the bar where the page reads no sheets', async () => {
    const gateFor = async (sheets?: Loadable<FeatureSheets>) => {
      await render('accepted', <ThreadPage sheets={sheets} />)
      expect(canvas.props?.threadSheets ?? null).toBeNull()
      return toolbar.props?.gates.threads
    }
    expect(await gateFor({ status: 'loading' })).toBe('Needs the feature datasheets first')
    expect(await gateFor({ status: 'error', message: 'No', retry: () => {} })).toBe(
      'Feature datasheets did not load',
    )
    const pocketOnly: FeatureSheets = { pocket1: { kind: 'Pocket' } }
    expect(await gateFor({ status: 'ready', value: pocketOnly })).toMatch(/No hole or stud/)
    expect(await gateFor()).toBeUndefined()
  })

  it('offers Hover on a page that picks nothing, as the estimate page, with its card and note', async () => {
    await render('accepted', <CornerPage />)
    expect(toolbar.props?.gates.hover).toBeNull()
    expect(canvas.props?.tools.hover).toBe(true)
    await act(async () => canvas.props?.onHoverFeature?.(pickOf('Pocket1')))
    expect(container.querySelector('[data-hover-card]')?.textContent).toBe(
      'Pocket1 Operations: Finish Pocket1',
    )
    // The pointer crossing the part draws the card again, and not the canvas.
    const drawn = canvas.renders
    await act(async () => canvas.props?.onHoverFeature?.(pickOf('Hole1')))
    expect(canvas.renders).toBe(drawn)
    await act(async () => canvas.props?.onHoverFeature?.(null))
    expect(container.querySelector('[data-hover-card]')).toBeNull()
  })

  it('hands the page each hover, and puts the card down when Hover goes off', async () => {
    const onHover = vi.fn()
    await render('accepted', <CornerPage onHover={onHover} />)
    const handler = canvas.props!.onHoverFeature
    await act(async () => handler?.(pickOf('Pocket1')))
    expect(onHover).toHaveBeenLastCalledWith(pickOf('Pocket1'))
    const { state, onChange } = toolbar.props!
    await act(async () => onChange({ ...state, hover: false }))
    expect(canvas.props?.tools.hover).toBe(false)
    expect(container.querySelector('[data-hover-card]')).toBeNull()
    // The same forwarder throughout, for the memoized canvas.
    expect(canvas.props?.onHoverFeature).toBe(handler)
  })

  it('takes no hover on a face the page isolates away: no card, and none handed the page', async () => {
    const onHover = vi.fn()
    await render(
      'accepted',
      <PartViewer
        partId="part"
        analysis="ready"
        hoverNote={note}
        onHoverFeature={onHover}
        isolateRegions={[1, 2]}
      />,
    )
    const at = (region: number) => ({ best: 'Pocket1', region }) as unknown as PartPick
    await act(async () => canvas.props?.onHoverFeature?.(at(3)))
    expect(container.querySelector('[data-hover-card]')).toBeNull()
    expect(onHover).toHaveBeenLastCalledWith(null)
    await act(async () => canvas.props?.onHoverFeature?.(at(2)))
    expect(container.querySelector('[data-hover-card]')?.textContent).toMatch(/^Pocket1/)
    expect(onHover).toHaveBeenLastCalledWith(at(2))
  })

  it('greys Feature hover where the page says so, still lighting and reporting the face', async () => {
    const onHover = vi.fn()
    await render('accepted', <CornerPage onHover={onHover} featureHover={false} />)
    expect(toolbar.props?.gates.hover).toBe('Needs Toolpath’s plan first')
    // Only the card waits: the part still lights the face under the pointer, and the page hears it.
    expect(canvas.props?.tools.hover).toBe(true)
    await act(async () => canvas.props?.onHoverFeature?.(pickOf('Pocket1')))
    expect(onHover).toHaveBeenLastCalledWith(pickOf('Pocket1'))
    expect(container.querySelector('[data-hover-card]')).toBeNull()
  })

  it('leaves Directions off the bar, and the wash off the part, where the page says so', async () => {
    await render('accepted', <CornerPage />)
    expect(toolbar.props?.gates.directions).toBeNull()
    await render('accepted', <CornerPage directions={false} />)
    expect(toolbar.props?.gates.directions).toBeUndefined()
    const { state, onChange } = toolbar.props!
    await act(async () => onChange({ ...state, directions: true }))
    expect(canvas.props?.tools.directions).toBe(false)
  })

  it('gates Focus until something is selected', async () => {
    await render('accepted', <CornerPage />)
    expect(toolbar.props?.gates.focus).toBe('Select a feature first')
    await render('accepted', <CornerPage selection={['Pocket1']} />)
    expect(toolbar.props?.gates.focus).toBeNull()
  })
})

describe('paint controls', () => {
  it('offers the toolbar no paint buttons of the page’s: the Plan page paints by its own toggle', async () => {
    await act(async () =>
      root.render(
        <UnitsProvider>
          <ViewerPrefsProvider>
            <PartViewer
              partId="part"
              analysis="ready"
              explodeByRules={{ on: true, onToggle: () => {} }}
            />
          </ViewerPrefsProvider>
        </UnitsProvider>,
      ),
    )
    expect(toolbar.props).not.toHaveProperty('paintControls')
  })
})

describe('the Assembly toggle', () => {
  it('is not offered on a viewer of its own, as the Estimate page’s', async () => {
    await act(async () =>
      root.render(
        <UnitsProvider>
          <ViewerPrefsProvider>
            <PartViewer partId="part" analysis="ready" />
          </ViewerPrefsProvider>
        </UnitsProvider>,
      ),
    )
    expect(toolbar.props).not.toBeNull()
    expect(toolbar.props!.assembly).toBeUndefined()
  })

  it('hands the shell’s toggle to the toolbar, following it as it turns', async () => {
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined })
    const assemblyShown = createAssemblyShownStore()
    const overlay = document.createElement('div')
    document.body.append(overlay)
    const slot: ViewerSlot = {
      parts: createPartStore(),
      viewerRef: { current: null },
      overlay,
      assemblyShown,
      drawnRound: createDrawnIds(),
    }
    await act(async () =>
      root.render(
        <ViewerSlotContext value={slot}>
          <UnitsProvider>
            <ViewerPrefsProvider>
              <PartViewer partId="part" analysis="ready" />
            </ViewerPrefsProvider>
          </UnitsProvider>
        </ViewerSlotContext>,
      ),
    )
    // What the viewer draws round the part, with the part as subject: the toolbar decides on the
    // button. Nothing yet, then what the canvas hands over, followed as it changes.
    expect(toolbar.props!.assembly).toMatchObject({ round: [], subject: 'part', shown: true })
    await act(async () => slot.drawnRound.set(['bolt', 'bolt:1:1']))
    expect(toolbar.props!.assembly!.round).toEqual(['bolt', 'bolt:1:1'])
    await act(async () => toolbar.props!.assembly!.onToggle())
    expect(assemblyShown.get()).toBe(false)
    expect(toolbar.props!.assembly).toMatchObject({ shown: false })
    overlay.remove()
  })
})

describe('a part with no model to draw', () => {
  it('says its model did not load, with Retry, which reads it again', async () => {
    datasheets.failing = true
    await render('accepted', <PartViewer partId="part" analysis="ready" />)
    const alert = container.querySelector('[role="alert"]')!
    expect(alert.textContent).toContain('Model did not load.')
    expect(container.textContent).not.toMatch(/Refresh/)
    datasheets.failing = false
    await click('Retry')
    expect(container.querySelector('[role="alert"]')).toBeNull()
    expect(container.textContent).toContain('Canvas')
  })

  it('says why Toolpath has no model of a part that failed analysis, with nothing to retry', async () => {
    datasheets.failing = true
    await render('accepted', <PartViewer partId="part" analysis="failed" />)
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      'Model unavailable: Toolpath could not analyze this part.',
    )
    expect([...container.querySelectorAll('button')].map((b) => b.textContent)).not.toContain(
      'Retry',
    )
  })

  it('leaves the failure to the page where the page says it, as the Plan page does', async () => {
    datasheets.failing = true
    await render('accepted', <PartViewer partId="part" analysis="ready" quietFailures />)
    expect(container.querySelector('[role="alert"]')).toBeNull()
    expect(container.textContent).not.toContain('Model did not load.')
    // Not a wait that never ends, either.
    expect(container.querySelector('[role="status"]')).toBeNull()
  })

  it('reads the model again as the page retries its own read, where the page says the failure', async () => {
    datasheets.failing = true
    const page = (retryKey: number) => (
      <PartViewer partId="part" analysis="ready" quietFailures retryKey={retryKey} />
    )
    await render('accepted', page(0))
    expect(container.textContent).not.toContain('Canvas')
    datasheets.failing = false
    await render('accepted', page(1))
    expect(container.textContent).toContain('Canvas')
  })
})

describe('a canvas whose chunk did not load', () => {
  it('fetches it again on each Retry, once, rather than failing it for good', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    // A fresh viewer module, so its canvas chunk is fetched here, and fails the first two times.
    vi.resetModules()
    let fetches = 0
    vi.doMock('../viewer/viewer-canvas', () => {
      fetches += 1
      if (fetches <= 2) {
        throw new Error('chunk failed')
      }
      return { ViewerCanvas: () => <div>Canvas</div> }
    })
    const { PartViewer: FreshViewer } = await import('./part-viewer')
    const { UnitsProvider: FreshUnits } = await import('../common/units-context')
    const { ViewerPrefsProvider: FreshPrefs } = await import('../common/viewer-prefs-context')
    await act(async () =>
      root.render(
        <FreshUnits>
          <FreshPrefs>
            <FreshViewer partId="part" analysis="ready" />
          </FreshPrefs>
        </FreshUnits>,
      ),
    )
    await act(async () => undefined)
    // Said once it fails, not fetched over and over while it does.
    expect(container.textContent).toContain('Model could not be displayed.')
    expect(fetches).toBe(1)
    await click('Retry')
    await act(async () => undefined)
    expect(container.textContent).toContain('Model could not be displayed.')
    expect(fetches).toBe(2)
    await click('Retry')
    await act(async () => undefined)
    expect(container.textContent).not.toContain('Model could not be displayed.')
    expect(container.textContent).toContain('Canvas')
    expect(fetches).toBe(3)
    vi.restoreAllMocks()
  })
})

describe('the mouse controls', () => {
  beforeEach(() => localStorage.clear())

  it('drives the part with this browser’s saved scheme and orbit, Toolpath and free before any', async () => {
    await render('accepted', <Page />)
    expect(toolbar.props?.viewerPrefs).toEqual({ controls: 'toolpath', freeOrbit: true })

    await act(async () => root.unmount())
    root = createRoot(container)
    localStorage.setItem(
      'viewerPrefs',
      JSON.stringify({ controls: 'solidworks', freeOrbit: false }),
    )
    await render('accepted', <Page />)
  })

  it('turns the part over to a scheme as soon as the gear picks it, and keeps it', async () => {
    await render('accepted', <Page />)
    await act(async () => toolbar.props!.onViewerPrefs({ controls: 'fusion' }))
    expect(toolbar.props?.viewerPrefs.controls).toBe('fusion')
    await act(async () => toolbar.props!.onViewerPrefs({ freeOrbit: false }))
    expect(JSON.parse(localStorage.getItem('viewerPrefs')!)).toEqual({
      controls: 'fusion',
      freeOrbit: false,
    })
  })
})
