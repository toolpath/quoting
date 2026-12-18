import {
  Component,
  Fragment,
  Suspense,
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FC,
  type ReactNode,
  type RefObject,
} from 'react'
import { useFrame, useLoader, useThree } from '@react-three/fiber'
import {
  DirectionArrows,
  EXCLUDE_FROM_FRAME,
  MeasureTool,
  SectionTool,
  Stock,
  ViewCube,
  Viewer,
  VisibilityGroup,
  directionColor,
  directionHighlights,
  threeQuarterDirection,
  useContentBox,
  usePartContext,
  useViewerControls,
  type FeatureHighlight,
  type MeasureGroup,
  type NamedDirection,
  type PartPick,
  type RegionHighlight,
  type SectionState,
  type SharpCornerOptions,
  type ViewCubeProps,
  type ViewerHandle,
  type ViewerTheme,
} from '@toolpath/viewer'
import { EnginePart, normalizePartReport, engineGeometryCache } from '@toolpath/viewer/engine'
import {
  Box3,
  BufferGeometry,
  EdgesGeometry,
  Float32BufferAttribute,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshPhongMaterial,
  Vector3,
  type Group,
  type Object3D,
} from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import type { ActionToolpath } from '../api'
import type { FeatureSheets } from '@toolpath/dfm/model'
import { type StatedThreads, threadMarks, withStatedThreads } from './thread-marks'
import type { FaceGraph } from '../plan/face-path'
import { faceGraphOf } from './face-graph'
import { plannableDirections } from '../common/part-directions'
import { formatLength, type Units } from '@toolpath/quoting/units'
import type { SyntheticTool } from '../estimate/adapter'
import { contentCentre, fixtureRotation } from '../estimate/fixture-rotation'
import type { Direction } from '../estimate/setup-direction'
import type { StockBlock as StockBlockShape } from '../estimate/stock-block'
import {
  stockPreviewOptions,
  type StockPreview as StockPreviewInput,
} from '../estimate/stock-preview'
import { TOOLPATH_COLORS } from '../estimate/toolpath-colors'
import { toolpathLines } from '../estimate/toolpath-lines'
import { useViewerPrefs } from '../common/viewer-prefs-context'
import { useSameJson } from '../common/use-same-list'
import type { ViewerToolState } from '../estimate/viewer-toolbar-controls'
import type { PlaybackClock } from './playback'
import { planArrows } from './plan-arrows'
import type { TiltReach } from './tilt-reach'
import { TiltReachView } from './tilt-reach-view'
import { RegionHatch, type RegionHatchInput } from './region-hatch'
import type { DirectionColor } from '../common/direction-colors'
import { RemovalStock, RemovalPart, type RemovalUpcoming } from './removal/stock'
import type { RemovalBridge, RemovalStatus, StockCheckpoints } from './removal/types'
import { NO_RAYCAST, useInert } from './inert'
import { FIXTURE_APPEARANCE, STOCK_APPEARANCE } from './stock-appearance'
import { PinchTools } from './pinch-tools'
import type { ShownPinches } from '../plan/pinch-points'
import { PartAxes, PartGrid, useMeasuredBox } from './part-furniture'
import { partPaint, shownArrows, shownReach } from './part-paint'
import { ToolPlayback, type CanvasPlayback, type ViewerLook } from './tool-playback'
import type { ExplodePreview } from './explode/input'
import { ExplodeScene } from './explode/scene'

/** How briskly the part turns. Roughly a third of a second to settle, which reads as a move. */
const TURN_RATE = 9
const SETTLED_RADIANS = 0.001
const NO_ARROWS: ReadonlyArray<NamedDirection> = []
const NO_COLORS: ReadonlyArray<DirectionColor> = []
/** Where the part is held while its centre is not measured yet: as drawn. */
const ORIGIN: [number, number, number] = [0, 0, 0]
const MAX_STEP_SECONDS = 1 / 30
/** Clear the page's floating header while keeping the viewer's horizontal inset. */
const HEADER_CLEARANCE = 110
const CUBE_INSET = 80
/** Where the cube sits, which the measure tool also needs, to leave the cube's clicks alone. */
type CubeCorner = Pick<ViewCubeProps, 'alignment' | 'margin'>
const VIEW_CUBE: CubeCorner = {
  alignment: 'top-right',
  margin: [CUBE_INSET, HEADER_CLEARANCE],
}

/** A viewer this many pixels on its shorter side, or more, has the cube at full size. */
const FULL_CUBE_VIEWPORT = 700
const SMALLEST_CUBE = 0.6

/** The view cube, sized to its viewer. */
const SizedViewCube = ({ corner }: { corner: CubeCorner }) => {
  const size = useThree((state) => state.size)
  const share = Math.min(size.width, size.height) / FULL_CUBE_VIEWPORT
  return <ViewCube {...corner} scale={Math.min(1, Math.max(SMALLEST_CUBE, share))} />
}

/** How much of the part faces zoomed to are shown among, across: enough to say where they are. */
const FEATURE_CONTEXT = 0.4

/** Measuring and sectioning raycast the part; ordinary table selection does not. */
const PartBody = ({ inert, children }: { inert: boolean; children: ReactNode }) => {
  const group = useRef<Object3D>(null)
  useInert(group, inert)
  return <group ref={group}>{children}</group>
}

/* Matte yellow with its creases drawn, which is the frontend's banana. */
const SKIN = new MeshPhongMaterial({ color: 0xffd230, shininess: 0 })
const CREASE = new LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.25 })
/** Dressed once per loaded file; the loader's shared scene is left alone. */
const dressed = new WeakMap<object, Group>()
const dress = (scene: Group) => {
  const already = dressed.get(scene)
  if (already) {
    return already
  }
  const banana = scene.clone()
  banana.traverse((child) => {
    if (child instanceof Mesh) {
      child.material = SKIN
      child.add(new LineSegments(new EdgesGeometry(child.geometry, 4), CREASE))
    }
  })
  dressed.set(scene, banana)
  return banana
}

/** A banana for scale, excluded from framing and placed behind the fixtured part. */
const Banana = () => {
  const { scene } = useLoader(GLTFLoader, '/banana.glb')
  const banana = useMemo(() => dress(scene), [scene])
  const part = useMeasuredBox()
  const size = useMemo(() => new Box3().setFromObject(banana).getSize(new Vector3()), [banana])
  if (part.isEmpty()) {
    return null
  }
  const centre = part.getCenter(new Vector3())
  return (
    <primitive
      object={banana}
      position={[centre.x, part.max.y + 20 + size.y / 2, part.min.z]}
      userData={{ [EXCLUDE_FROM_FRAME]: true }}
    />
  )
}

/** A mesh with three's default geometry type, where `instanceof Mesh` alone leaves it `any`. */
const isMesh = (object: Object3D): object is Mesh => object instanceof Mesh

/** Display geometry fills the wait for analysis; useLoader owns its cached buffers. */
const MeshPreview = ({ url }: { url: string }) => {
  const scene = useLoader(GLTFLoader, url).scene
  const geometries = useMemo(() => {
    const found: Array<Mesh['geometry']> = []
    scene.traverse((object) => {
      if (isMesh(object)) {
        found.push(object.geometry)
      }
    })
    return found
  }, [scene])
  return (
    <>
      {geometries.map((geometry, index) => (
        <mesh key={index} geometry={geometry} raycast={NO_RAYCAST}>
          <meshLambertMaterial color={0xffffff} emissive={0x3c4051} />
        </mesh>
      ))}
    </>
  )
}

/** Resolved initial stock in part coordinates, turning inside the same fixtured group. */
const StockBlock = ({ block }: { block: StockBlockShape }) => {
  const vec = ([x, y, z]: readonly [number, number, number]) => ({ x, y, z })
  const [x, y, z] = block.size
  if (block.diameter !== undefined && block.diameter !== 0) {
    const [cx, cy, cz] = block.centre
    const [ax, ay, az] = block.basis.z
    return (
      <Stock
        {...STOCK_APPEARANCE}
        cylinder={{
          origin: vec([cx - (ax * z) / 2, cy - (ay * z) / 2, cz - (az * z) / 2]),
          axis: vec(block.basis.z),
          diameter: block.diameter,
          length: z,
        }}
      />
    )
  }
  return (
    <Stock
      {...STOCK_APPEARANCE}
      box={{
        lower: { x: -x / 2, y: -y / 2, z: -z / 2 },
        upper: { x: x / 2, y: y / 2, z: z / 2 },
        frame: {
          location: vec(block.centre),
          axis: vec(block.basis.z),
          refDirection: vec(block.basis.x),
        },
      }}
    />
  )
}

/**
 * Hands the page the part's face graph (`faceGraph`), from the mesh EnginePart draws. Mounted only
 * where the page edits regions; worked out once per mesh (`faceGraphOf`), since it walks every
 * triangle.
 */
const FaceGraphReport = ({ onGraph }: { onGraph: (graph: FaceGraph) => void }) => {
  const { model, geometry } = usePartContext()
  const graph = useMemo(() => {
    return geometry.hasAttribute('position')
      ? faceGraphOf(geometry, model.regions, geometry.getAttribute('position'))
      : null
  }, [model, geometry])
  useEffect(() => {
    if (graph) {
      onGraph(graph)
    }
  }, [graph, onGraph])
  return null
}

/** The geometry's bounding box, worked out the first time it is asked for. */
const boundsOf = (geometry: BufferGeometry): Box3 => {
  if (geometry.boundingBox === null) {
    geometry.computeBoundingBox()
  }
  return geometry.boundingBox ?? new Box3()
}

/** Reuse the EnginePart geometry resource; do not fetch or scan a second part mesh. */
const StockPreview = ({ report, preview }: { report: unknown; preview: StockPreviewInput }) => {
  const part = useMemo(() => normalizePartReport(report), [report])
  const resource = engineGeometryCache.get(part)
  useEffect(() => {
    engineGeometryCache.retain(resource)
    return () => engineGeometryCache.release(resource)
  }, [resource])
  if (resource.status === 'pending') {
    throw resource.promise
  }
  const geometry = resource.geometry
  if (resource.status === 'rejected' || geometry === undefined) {
    throw resource.error ?? new Error('The part geometry for the stock preview did not load')
  }
  const { min, max } = boundsOf(geometry)
  const placed = stockPreviewOptions(preview, {
    min: { x: min.x, y: min.y, z: min.z },
    max: { x: max.x, y: max.y, z: max.z },
  })
  if (!placed) {
    return null
  }
  // Placed as Toolpath will build it, in part coordinates: a box's corners, a cylinder's base and axis.
  if (placed.shape === 'placedBox') {
    return <Stock box={{ lower: placed.lower, upper: placed.upper }} />
  }
  const { shape: _shape, ...cylinder } = placed
  return <Stock cylinder={cylinder} />
}

/** Static toolpath buffers belong to this component, not Three's shared loader cache. */
const Toolpath = ({ geometry }: { geometry: ActionToolpath }) => {
  const lines = useMemo(() => toolpathLines(geometry), [geometry])
  const built = useMemo(() => {
    const make = (array: Float32Array) => {
      const buffer = new BufferGeometry()
      buffer.setAttribute('position', new Float32BufferAttribute(array, 3))
      return buffer
    }
    return { cut: make(lines.cut), lead: make(lines.lead), rapid: make(lines.rapid) }
  }, [lines])
  useEffect(
    () => () => {
      built.cut.dispose()
      built.lead.dispose()
      built.rapid.dispose()
    },
    [built],
  )
  const invalidate = useThree((state) => state.invalidate)
  useEffect(() => {
    invalidate()
    return () => invalidate()
  }, [invalidate, built])
  // Rapids first, cut last, so the material-removing path wins where the three overlap.
  return (
    <>
      {(['rapid', 'lead', 'cut'] as const).map((kind, order) => (
        <lineSegments
          key={kind}
          geometry={built[kind]}
          renderOrder={3 + order}
          raycast={NO_RAYCAST}
        >
          <lineBasicMaterial color={TOOLPATH_COLORS[kind]} transparent depthTest={false} />
        </lineSegments>
      ))}
    </>
  )
}
const Toolpaths = ({ toolpaths }: { toolpaths?: ReadonlyArray<ActionToolpath> | undefined }) =>
  toolpaths && toolpaths.length > 0 ? (
    <>
      {toolpaths.map((geometry, index) => (
        <Toolpath key={index} geometry={geometry} />
      ))}
    </>
  ) : null

/**
 * The content's bounds, measured once it has any (`useContentBox`), handed up: in `frame`'s own
 * coordinates where given, else the scene's.
 */
const MeasureContent: FC<{
  onBox: (box: Box3) => void
  frame?: RefObject<Object3D | null>
}> = ({ onBox, frame }) => {
  const box = useContentBox(frame ? { frame } : undefined)
  useEffect(() => {
    if (!box.isEmpty()) {
      onBox(box)
    }
  }, [box, onBox])
  return null
}

/**
 * Rotate around the content centre, not the CAD origin, without moving the person's camera.
 *
 * The centre is measured once, as the content first has bounds, and again when `contentKey`
 * changes — another part turned in the same viewer. It is measured in the part's own coordinates,
 * which is what the pivot turns: measured on screen while the part was held turned, the middle of
 * the box round the turned part is not the turned middle of the part's own box, and every later
 * turn swung the part about that wrong point, off the screen.
 *
 * Until its centre is in, the part is held as drawn: turned meanwhile — about the CAD origin, as no
 * centre is known yet — it is framed there, then leaps by the distance from the origin to its middle
 * as the centre lands, out of the view it was framed in. Another part forgets the last one's centre.
 */
export const FixturedPart = ({
  direction,
  instant = false,
  contentKey,
  children,
}: {
  direction: Direction | null
  /** Turned at once rather than eased: an assembly shown whole is never seen turning back. */
  instant?: boolean
  /** What is turned: changed, the centre is measured again. */
  contentKey?: string | null
  /** Where the orientation cube sits: the page viewer's top right unless said. */
  cubeCorner?: CubeCorner | undefined
  /** Frame the part again when the viewer's box changes shape: a thumbnail whose neighbours load in. */
  refitOnResize?: boolean | undefined
  children: ReactNode
}) => {
  const pivot = useRef<Object3D>(null)
  const inner = useRef<Object3D>(null)
  const invalidate = useThree((state) => state.invalidate)
  const [measured, setMeasured] = useState<{ of: string | null; centre: Vector3 } | null>(null)
  const centre = measured?.of === (contentKey ?? null) ? measured.centre : null
  const onBox = useCallback(
    (box: Box3) => setMeasured({ of: contentKey ?? null, centre: contentCentre(box) }),
    [contentKey],
  )
  const target = useMemo(() => fixtureRotation(direction), [direction])
  useEffect(() => invalidate(), [target, invalidate])
  useFrame((_, delta) => {
    const group = pivot.current
    if (group && !centre) {
      group.quaternion.identity()
      return
    }
    if (!group || instant || group.quaternion.angleTo(target) < SETTLED_RADIANS) {
      group?.quaternion.copy(target)
      return
    }
    // Demand rendering reports the whole idle period in its first delta. Clamp that step so
    // exponential easing still animates instead of snapping after a long rest.
    const step = Math.min(delta, MAX_STEP_SECONDS)
    group.quaternion.slerp(target, 1 - Math.exp(-step * TURN_RATE))
    invalidate()
  })
  return (
    <group position={centre ?? ORIGIN}>
      <group ref={pivot}>
        <group ref={inner} position={centre ? [-centre.x, -centre.y, -centre.z] : ORIGIN}>
          {children}
        </group>
      </group>
      <MeasureContent key={contentKey ?? undefined} frame={inner} onBox={onBox} />
    </group>
  )
}

/** Faces to zoom the camera to. A fresh object asks again, even for the same faces. */
export interface RegionFrameRequest {
  regions: ReadonlyArray<number>
  /** The side to look from (a unit vector from the part toward the camera), tipped a little. */
  look?: { x: number; y: number; z: number }
}

/**
 * Zooms to faces when asked: the bounds of their triangles, as the part is held now, turning to
 * the side asked for and closing in on them in one move.
 *
 * Reads the EnginePart's own geometry resource rather than a second mesh, and sits inside the
 * fixtured group so its frame is the part's — the box is carried out into the world the camera
 * looks at. A mesh not loaded yet has nothing to zoom to, and the request passes.
 */
const RegionFrame = ({ report, request }: { report: unknown; request: RegionFrameRequest }) => {
  const part = useMemo(() => normalizePartReport(report), [report])
  const controls = useViewerControls()
  const anchor = useRef<Object3D>(null)
  useEffect(() => {
    const resource = engineGeometryCache.get(part)
    const position = resource.geometry?.getAttribute('position')
    if (!anchor.current || !position) {
      return
    }
    // The mesh is non-indexed: triangle t is vertices 3t to 3t + 2.
    const box = new Box3()
    const point = new Vector3()
    for (const region of request.regions) {
      const range = part.regionIndex.rangeForRegion(region)
      if (!range) {
        continue
      }
      for (let vertex = range.start * 3; vertex < range.end * 3; vertex += 1) {
        box.expandByPoint(point.fromBufferAttribute(position, vertex))
      }
    }
    if (box.isEmpty()) {
      return
    }
    anchor.current.updateWorldMatrix(true, false)
    const toWorld = anchor.current.matrixWorld
    // Tipped off the side, as the CAD viewer zooms to a feature: straight down, a wall stands
    // edge-on and its colour can't be seen. The side is the part's own, so it turns with the part
    // as the box does. Among enough of the part to say where it is.
    controls.frameBox(box.applyMatrix4(toWorld), {
      direction: request.look
        ? threeQuarterDirection(request.look).transformDirection(toWorld)
        : undefined,
      minShare: FEATURE_CONTEXT,
    })
  }, [request, part, controls])
  return <group ref={anchor} />
}

/** The toolbar's Focus: the package's own X-ray, everything outside the selection at its default opacity. */
const X_RAY = {}
/** Isolated, only the selection is drawn: the rest of the part goes invisible. */
const ISOLATED = { opacity: 0 }

/**
 * The toolbar's Directions: an arrow for each way the part is machined from, in the colour its
 * faces are washed in. Only a sign — nothing to press — so a click goes on to the part behind it.
 * On the plan page it stands in for the page's own arrows, except while those pick a direction.
 */
const WashArrows: FC<{ report: unknown }> = ({ report }) => {
  const directions = useMemo(() => normalizePartReport(report).candidateDirections, [report])
  return <DirectionArrows directions={directions} />
}

/** How high the arrow jumps, as a share of the part's size, and how long it is in the air, in seconds. */
const JUMP_HEIGHT = 0.04
const JUMP_SECONDS = 0.4

/**
 * The arrow of the folder pointed at in the tree, jumping once along the way it points as the
 * pointer arrives: up fast and slowing to the top, then down faster and landing at rest — a thrown
 * arc, `4p(1 − p)` over the jump — and then handed back (`onLanded`). It finishes however the
 * pointer moves meanwhile. Landed at once for somebody who asks for less motion.
 */
const BouncingArrow: FC<{
  named: NamedDirection
  onLanded: () => void
  onPick?: ((index: number) => void) | undefined
}> = ({ named, onLanded, onPick }) => {
  const box = useContentBox()
  const group = useRef<Group>(null)
  const { x, y, z } = named.direction
  const unit = useMemo(() => new Vector3(x, y, z).normalize(), [x, y, z])
  const height = box.isEmpty() ? 0 : box.getSize(new Vector3()).length() * JUMP_HEIGHT
  // jsdom has no matchMedia.
  const still = useMemo(
    () =>
      'matchMedia' in globalThis &&
      globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches,
    [],
  )
  /*
    The viewer draws on demand, so a frame is asked for to start the jump and again after every one
    until it lands — then none: the arrow rests. A frame on the way out puts the arrows back.
  */
  const invalidate = useThree((state) => state.invalidate)
  useEffect(() => {
    invalidate()
    return () => invalidate()
  }, [invalidate])
  // Nothing to jump: handed straight back.
  useEffect(() => {
    if (still) {
      onLanded()
    }
  }, [still, onLanded])
  // Timed from the hover, so the jump starts from rest.
  const started = useRef<number | null>(null)
  const landed = useRef(false)
  useFrame(({ clock }) => {
    if (!group.current || still || landed.current) {
      return
    }
    started.current ??= clock.elapsedTime
    const progress = Math.min((clock.elapsedTime - started.current) / JUMP_SECONDS, 1)
    // A thrown arc: 0 at take-off and landing, 1 at the top.
    const lift = 4 * progress * (1 - progress)
    group.current.position.copy(unit).multiplyScalar(height * lift)
    if (progress < 1) {
      invalidate()
    } else {
      landed.current = true
      onLanded()
    }
  })
  // The part is measured in the still group round the jump, not the one jumping.
  const frame = useRef<Group>(null)
  return (
    <group ref={frame}>
      <group ref={group}>
        <DirectionArrows
          directions={[]}
          namedDirections={[named]}
          {...(onPick === undefined ? {} : { onPickDirection: onPick })}
          frame={frame}
        />
      </group>
    </group>
  )
}

const PlanArrows: FC<{
  report: unknown
  shown: number | ReadonlyArray<number> | null
  /** The colours chosen for the part's directions: their arrows are drawn in them. */
  colors?: ReadonlyArray<DirectionColor> | undefined
  /** The arrow of the folder pointed at in the tree, which jumps as it is; null for none. */
  bounce?: number | null | undefined
  /** The page's own arrows (`PartSceneProps.ownArrows`). */
  own?: ReadonlyArray<NamedDirection> | undefined
  onPick?: ((index: number) => void) | undefined
}> = ({ report, shown, colors, bounce = null, own = NO_ARROWS, onPick }) => {
  // Every direction a folder can face: those analyzed, in their own colours, then the others
  // Toolpath detected, gray until a folder faces one and it is analyzed. Keyed on which are shown,
  // not the list naming them, which the page makes afresh each render: read back from the key.
  const sameShown = useSameJson(shown)
  const sameColors = useSameJson(colors ?? NO_COLORS)
  const read = useMemo(() => {
    const analyzed = normalizePartReport(report).candidateDirections
    return {
      analyzed,
      plannable: plannableDirections(analyzed, report),
      shown: sameShown,
      chosen: sameColors,
    }
  }, [report, sameShown, sameColors])
  // The arrow pointed at, as it is drawn: its direction and colour, to jump.
  const pointed = useMemo(
    () =>
      bounce === null
        ? null
        : planArrows(read.analyzed, read.plannable, read.shown, read.chosen, {
            index: bounce,
            colorOf: directionColor,
          }).bouncing,
    [read, bounce],
  )
  /*
    The arrows in the air: each pointed at starts a jump, which runs to its landing whatever the
    pointer does meanwhile — one pointed at again mid-jump carries on. Landed, it is handed back to
    the arrows at rest, drawn there only if it still is.
  */
  const [jumps, setJumps] = useState<ReadonlyArray<NamedDirection>>([])
  // Started while rendering, as the arrow pointed at changes, rather than an effect later.
  const pointedIndex = pointed?.index ?? null
  const [startedFor, setStartedFor] = useState<number | null>(null)
  if (pointedIndex !== startedFor) {
    setStartedFor(pointedIndex)
    if (pointed && !jumps.some((jump) => jump.index === pointed.index)) {
      setJumps([...jumps, pointed])
    }
  }
  const arrows = useMemo(
    () =>
      planArrows(
        read.analyzed,
        read.plannable,
        read.shown,
        read.chosen,
        null,
        jumps.map((jump) => jump.index),
      ),
    [read, jumps],
  )
  // The page's own arrows beside the part's, the same list while neither changes.
  const named = useMemo(
    () => (own.length > 0 ? [...arrows.unanalyzed, ...own] : arrows.unanalyzed),
    [arrows, own],
  )
  return (
    <>
      <DirectionArrows
        directions={arrows.directions}
        namedDirections={named}
        shownDirection={arrows.shown}
        {...(onPick === undefined ? {} : { onPickDirection: onPick })}
      />
      {jumps.map((jump) => (
        <BouncingArrow
          key={jump.index}
          named={jump}
          onLanded={() => setJumps((was) => was.filter((each) => each.index !== jump.index))}
          onPick={onPick}
        />
      ))}
    </>
  )
}

interface RemovalInput {
  toolpath: ActionToolpath | null | undefined
  tool: SyntheticTool | null
  direction: Direction | null
  total: number
  clock: PlaybackClock
}
/** The part's own content, everything drawn in and on it: what its page hands the viewer. */
export interface PartSceneProps {
  /** Review Plan's exploded view; the page supplies the calculated plan and rule membership. */
  explodePreview?: ExplodePreview | undefined
  report: unknown
  meshUrl?: string | null | undefined
  selection?: ReadonlyArray<string> | undefined
  highlights?: ReadonlyArray<FeatureHighlight> | undefined
  arrows?: number | ReadonlyArray<number> | null | undefined
  /** The colours chosen for the part's directions, which their arrows are drawn in. */
  arrowColors?: ReadonlyArray<DirectionColor> | undefined
  /** The arrow of the folder pointed at in the tree, bouncing; null for none. */
  bouncingArrow?: number | null | undefined
  /**
   * Additional arrows, each with its own colour and index. Plan Part uses these for a confirmed
   * direction while Toolpath has no arrow for it.
   */
  ownArrows?: ReadonlyArray<NamedDirection> | undefined
  /** A selected 3+2 setup's reach, drawn round the part (`TiltReachView`); null for none. */
  tiltReach?: TiltReach | null | undefined
  onPickArrow?: ((index: number) => void) | undefined
  onPickFeature?: ((pick: PartPick) => void) | undefined
  onHoverFeature?: ((pick: PartPick | null) => void) | undefined
  /** Which faces touch which and how sharply, once the mesh is in; worked out only where this is passed. */
  onFaceGraph?: ((graph: FaceGraph) => void) | undefined
  activeDirection?: number | null | undefined
  pickedRegions?: ReadonlyArray<number> | undefined
  /**
   * Colours over the viewer's own for the part: its picks, selected features and hover (D-78).
   * Not the exploded part's, whose pieces take the viewer's own pair: blue on the Rules' warm paint.
   */
  theme?: Partial<ViewerTheme> | undefined
  regionHighlights?: ReadonlyArray<RegionHighlight> | undefined
  /** Lines across faces, in their colours, over the part's paint. */
  regionHatches?: ReadonlyArray<RegionHatchInput> | undefined
  hoveredFeatures?: ReadonlyArray<string> | undefined
  /** The toolbar's Sharp corners, already gated: the flagged features, or null for none drawn. */
  sharpCorners?: SharpCornerOptions | null | undefined
  /** The toolbar's Threads, already gated: the part's sheets, whose threads it draws, or null. */
  threadSheets?: FeatureSheets | null | undefined
  /**
   * The toolbar's Threads, already gated: the threads stated in Plan Part, drawn in place of the
   * modelled ones on their holes, or null for none.
   */
  statedThreads?: StatedThreads | null | undefined
  viewDirection?: Direction | null | undefined
  /** Faces to zoom to: a fresh request zooms again. */
  frameRegions?: RegionFrameRequest | null | undefined
  /** Draw only the selection: the rest of the part goes invisible. */
  isolate?: boolean | undefined
  /**
   * Draw only these faces, in their own paint rather than the selection's: the Plan page's
   * Not Machined view. `isolate` wins where both are given.
   */
  isolateRegions?: ReadonlyArray<number> | undefined
  /** A click on empty space, off the part: not an orbit or a pan, which end off it too. */
  onMiss?: (() => void) | undefined
  /** Features left out of the part, by tag (`withoutFeatures`): never drawn, picked or washed. */
  withoutFeatures?: ReadonlyArray<string> | undefined
  stock?: StockBlockShape | null | undefined
  stockGlb?: ArrayBuffer | null | undefined
  stockMeshKey?: string | undefined
  stockScope?: string | undefined
  onStockError?: (() => void) | undefined
  stockPreview?: StockPreviewInput | null | undefined
  /** What holds the part in the open setup (the vise), drawn while the toolbar's Vise is on. */
  fixtureGlb?: ArrayBuffer | null | undefined
  /** The pinch points drawn on the part (`shownPinchPoints`), and the open setup's direction. */
  pinches?: ShownPinches | null | undefined
  toolpaths?: ReadonlyArray<ActionToolpath> | undefined
  tools: ViewerToolState
  units: Units
  measurements: ReadonlyArray<MeasureGroup>
  onMeasurements: (next: ReadonlyArray<MeasureGroup>) => void
  onSectionChange: (state: SectionState) => void
  playback?: CanvasPlayback | null | undefined
  partLook?: ViewerLook | undefined
  /** Where the orientation cube sits: the page viewer's top right unless said. */
  cubeCorner?: CubeCorner | undefined
  /** Frame the part again when the viewer's box changes shape: a thumbnail whose neighbours load in. */
  refitOnResize?: boolean | undefined
  removalCheckpoints?: StockCheckpoints | undefined
  removalUpcoming?: ReadonlyArray<RemovalUpcoming> | undefined
  removalBridge?: RemovalBridge | undefined
  onRemovalStatus: (status: RemovalStatus | null) => void
  removalInput?: RemovalInput | undefined
}
export interface ViewerCanvasProps extends PartSceneProps {
  viewerRef: RefObject<ViewerHandle | null>
}

/**
 * The part and everything drawn in and on it, inside its fixtured group: what turns with it.
 * Loaded only behind the viewer's lazy boundaries, including every Three/R3F runtime import.
 */
const PartContentBase: FC<PartSceneProps> = ({
  explodePreview,
  report,
  meshUrl,
  selection,
  highlights,
  arrows,
  arrowColors,
  bouncingArrow,
  ownArrows,
  tiltReach,
  onPickArrow,
  onPickFeature,
  onHoverFeature,
  onFaceGraph,
  activeDirection,
  pickedRegions,
  theme,
  regionHighlights,
  regionHatches,
  hoveredFeatures,
  sharpCorners = null,
  threadSheets = null,
  statedThreads = null,
  frameRegions,
  isolate,
  isolateRegions,
  withoutFeatures,
  stock,
  stockGlb,
  stockMeshKey,
  stockScope,
  onStockError,
  stockPreview,
  fixtureGlb,
  pinches,
  toolpaths,
  tools,
  units,
  measurements,
  onMeasurements,
  onSectionChange,
  playback,
  partLook,
  removalCheckpoints,
  removalUpcoming,
  removalBridge,
  onRemovalStatus,
  removalInput,
}) => {
  const exploding = Boolean(explodePreview?.active)
  const hasReport = Boolean(report)
  const removalStock = removalCheckpoints && removalBridge && removalInput
  const paint = useMemo(
    () =>
      partPaint({
        directions: tools.directions && Boolean(report),
        wash: () =>
          directionHighlights(
            normalizePartReport(report, withoutFeatures === undefined ? {} : { withoutFeatures }),
          ),
        highlights,
        regionHighlights,
      }),
    [tools.directions, report, withoutFeatures, highlights, regionHighlights],
  )
  // The threads drawn back onto the features drawn: a left-out feature is not, and nor is its thread.
  // Those stated in Plan Part are drawn on their holes in place of the modelled ones.
  // Two steps, so a thread stated does not read the report again.
  const modeledThreads = useMemo(
    () =>
      threadSheets && hasReport
        ? threadMarks(
            normalizePartReport(report, withoutFeatures === undefined ? {} : { withoutFeatures })
              .features,
            threadSheets,
          )
        : null,
    [threadSheets, hasReport, report, withoutFeatures],
  )
  const threadOptions = useMemo(() => {
    if (!statedThreads) {
      return modeledThreads && { threads: modeledThreads }
    }
    return { threads: withStatedThreads(modeledThreads ?? [], statedThreads) }
  }, [modeledThreads, statedThreads])
  const arrowsAre = shownArrows({
    directions: tools.directions,
    planArrows: arrows !== undefined,
    picking: Boolean(onPickArrow),
    arrows: tools.arrows,
  })
  const reachShown = shownReach({ reach: tiltReach, arrows: tools.arrows })
  // Isolation is the page's own and wins; Focus fades the rest only while anything is selected.
  // Keyed by the faces, so a fresh list of the same faces is the same focus.
  const isolatedKey =
    isolateRegions !== undefined && isolateRegions.length > 0 ? isolateRegions.join(' ') : null
  const isolatedFaces = useMemo(
    () =>
      isolatedKey === null
        ? undefined
        : { ...ISOLATED, regions: isolatedKey.split(' ').map(Number) },
    [isolatedKey],
  )
  const isolating = Boolean(isolate) || isolatedFaces !== undefined
  const focus = isolate
    ? ISOLATED
    : (isolatedFaces ??
      (tools.focus && selection !== undefined && selection.length > 0 ? X_RAY : undefined))
  const completedStock = (showEdges = true) =>
    stockGlb ? (
      <StockDecodeBoundary
        key={stockScope}
        resetKey={stockMeshKey}
        onError={onStockError}
        fallback={stock ? <StockBlock block={stock} /> : null}
      >
        <Stock {...STOCK_APPEARANCE} showEdges={showEdges} retainPrevious glb={stockGlb} />
      </StockDecodeBoundary>
    ) : stockPreview && hasReport ? (
      <Suspense fallback={null}>
        <StockPreview report={report} preview={stockPreview} />
      </Suspense>
    ) : stock && (!stockPreview || removalStock) ? (
      <StockBlock block={stock} />
    ) : null
  return (
    <>
      <RemovalPart
        {...(removalBridge === undefined ? {} : { bridge: removalBridge })}
        stockVisible={tools.stock}
      >
        {/* Exploded pieces take the pointer to be inspected, whatever the page picks. */}
        <PartBody inert={!exploding && !onPickFeature && !tools.measuring && !tools.sectioning}>
          {hasReport ? (
            <EnginePart
              report={report}
              // Hidden, and out of picking and Fit, while its exploded pieces stand in for it.
              visible={!exploding && partLook !== 'hidden'}
              {...(partLook === 'see-through' ? { opacity: 0.3 } : {})}
              {...(withoutFeatures === undefined ? {} : { withoutFeatures })}
              {...(selection === undefined ? {} : { selection })}
              {...(activeDirection === undefined ? {} : { activeDirection })}
              {...(pickedRegions === undefined ? {} : { pickedRegions })}
              {...(theme === undefined ? {} : { theme })}
              {...(paint.highlights === undefined ? {} : { highlights: paint.highlights })}
              {...(paint.regionHighlights === undefined
                ? {}
                : { regionHighlights: paint.regionHighlights })}
              {...(hoveredFeatures === undefined ? {} : { hoveredFeatureIds: hoveredFeatures })}
              {...(focus === undefined ? {} : { focus })}
              display={tools.wireframe ? 'wireframe' : 'solid'}
              sharpCorners={sharpCorners}
              threads={threadOptions}
              // Off, the part stops lighting and reporting the face under the pointer — the
              // viewer reports one last null, so the page drops its hover — and clicks still pick.
              hover={tools.hover && partLook !== 'hidden'}
              {...(tools.measuring ||
              tools.sectioning ||
              partLook === 'hidden' ||
              onPickFeature === undefined
                ? {}
                : { onPick: onPickFeature })}
              {...(tools.measuring || tools.sectioning || onHoverFeature === undefined
                ? {}
                : { onHover: onHoverFeature })}
              onSectionChange={onSectionChange}
            >
              {onFaceGraph ? <FaceGraphReport onGraph={onFaceGraph} /> : null}
              {/* Inside the part: the tool measures the part it is mounted in, as a cut leaves it. */}
              {tools.measuring ? (
                <MeasureTool
                  measurements={measurements}
                  onChange={onMeasurements}
                  format={(mm) => formatLength(mm, units)}
                  labelClassName="rounded bg-white/90 px-1 py-0.5 text-xs font-medium text-gray-600 shadow-sm dark:bg-zinc-900/90 dark:text-zinc-100"
                  viewCube={VIEW_CUBE}
                />
              ) : null}
              {/* Reads the part's model and mesh, and stays drawn while the part is hidden. */}
              {explodePreview ? (
                <ExplodeScene
                  preview={explodePreview}
                  paint={paint}
                  selection={selection}
                  hoveredFeatures={hoveredFeatures}
                  hover={tools.hover}
                  onHover={tools.hover ? onHoverFeature : undefined}
                />
              ) : null}
            </EnginePart>
          ) : meshUrl && partLook !== 'hidden' ? (
            <MeshPreview url={meshUrl} />
          ) : null}
        </PartBody>
      </RemovalPart>
      {/* Hidden, and out of picking and Fit, while the exploded pieces stand in for the part. */}
      <VisibilityGroup visible={!exploding}>
        <group visible={tools.stock}>
          {removalCheckpoints && removalBridge && removalInput ? (
            <RemovalStock
              checkpoints={removalCheckpoints}
              {...(removalUpcoming === undefined ? {} : { upcoming: removalUpcoming })}
              toolpath={removalInput.toolpath}
              tool={removalInput.tool}
              direction={
                removalInput.direction
                  ? [removalInput.direction.x, removalInput.direction.y, removalInput.direction.z]
                  : null
              }
              total={removalInput.total}
              clock={removalInput.clock}
              bridge={removalBridge}
              onStatus={onRemovalStatus}
            >
              {completedStock}
            </RemovalStock>
          ) : tools.stock ? (
            completedStock()
          ) : null}
        </group>
        {/* What holds the part, as the stock is drawn: out of picking, in Fit, not the turn's centre. */}
        {tools.vise && fixtureGlb ? (
          <StockDecodeBoundary fallback={null}>
            <Stock {...FIXTURE_APPEARANCE} glb={fixtureGlb} />
          </StockDecodeBoundary>
        ) : null}
        {/* Labels the group cannot hide: none while the part is exploded or sectioned. */}
        {hasReport && pinches && pinches.points.length > 0 && !exploding && !tools.sectioning ? (
          <Suspense fallback={null}>
            <PinchTools report={report} pinches={pinches} units={units} />
          </Suspense>
        ) : null}
        {hasReport && frameRegions ? <RegionFrame report={report} request={frameRegions} /> : null}
        {/* Not over what isolating or a section hides: the lines would hang where no face is. */}
        {hasReport &&
        regionHatches !== undefined &&
        regionHatches.length > 0 &&
        !isolating &&
        !tools.sectioning ? (
          <Suspense fallback={null}>
            <RegionHatch report={report} hatches={regionHatches} />
          </Suspense>
        ) : null}
        {/* The wash's own arrows, except while the plan page is picking a direction with its own. */}
        {hasReport && arrowsAre === 'wash' ? (
          <WashArrows report={report} />
        ) : hasReport && arrowsAre === 'plan' ? (
          <PlanArrows
            report={report}
            shown={arrows ?? null}
            colors={arrowColors}
            bounce={bouncingArrow}
            own={ownArrows}
            onPick={onPickArrow}
          />
        ) : null}
        {hasReport && reachShown ? <TiltReachView reach={reachShown} /> : null}
        <Toolpaths
          toolpaths={
            playback && !playback.standing
              ? toolpaths?.filter((path) => path !== playback.toolpath)
              : toolpaths
          }
        />
        {/* A fresh component per action cannot carry the preceding action's end into its start. */}
        {playback ? <ToolPlayback key={playback.actionId} {...playback} /> : null}
      </VisibilityGroup>
    </>
  )
}

/** Drawn again only when a prop changes: a scene beside it changing leaves the part alone. */
export const PartContent = memo(PartContentBase)
PartContent.displayName = 'PartContent'

/** What the canvas draws of the toolbar's tools, around whatever part is in it. */
type HostTools = Pick<ViewerToolState, 'sectioning' | 'grid' | 'axes' | 'banana'>

/**
 * The canvas, its lights, camera, controls and view cube, and the toolbar's furniture around the
 * content: the part's own (`PartContent`), or an assembly's. Mounted once for as long as a page
 * keeps it, whatever it is handed to draw.
 */
/**
 * Frames the part again once the viewer's box has settled at a new shape. The viewer keeps the camera
 * it opened with when it is resized, which is right for a page's viewer and wrong for the Estimate
 * page's thumbnail, whose height follows the table beside it as that fills in.
 */
const RefitOnResize = () => {
  const { width, height } = useThree((state) => state.size)
  const controls = useViewerControls()
  const framed = useRef<{ width: number; height: number } | null>(null)
  useEffect(() => {
    if (!framed.current) {
      framed.current = { width, height }
      return
    }
    if (
      Math.abs(framed.current.width - width) < 24 &&
      Math.abs(framed.current.height - height) < 24
    ) {
      return
    }
    const timer = setTimeout(() => {
      framed.current = { width, height }
      controls.fit()
    }, 200)
    return () => clearTimeout(timer)
  }, [width, height, controls])
  return null
}

export const ViewerHost: FC<{
  viewerRef: RefObject<ViewerHandle | null>
  /** A click on empty space, off the part: not an orbit or a pan, which end off it too. */
  onMiss?: (() => void) | undefined
  /** The toolbar's tools drawn around the content; none while no part's toolbar is up. */
  tools?: HostTools | null | undefined
  /** The part the tools are sized to: another, and they measure it afresh. */
  contentKey?: string | null
  /** Where the orientation cube sits: the page viewer's top right unless said. */
  cubeCorner?: CubeCorner | undefined
  /** Frame the part again when the viewer's box changes shape: a thumbnail whose neighbours load in. */
  refitOnResize?: boolean | undefined
  children: ReactNode
}> = ({ viewerRef, onMiss, tools, contentKey, cubeCorner, refitOnResize, children }) => {
  const { prefs } = useViewerPrefs()
  return (
    <Viewer
      ref={viewerRef}
      style={{ height: '100%' }}
      controls={prefs.controls}
      freeOrbit={prefs.freeOrbit}
      {...(onMiss === undefined ? {} : { onPointerMissed: onMiss })}
    >
      {children}
      <Fragment key={contentKey ?? undefined}>
        {tools?.sectioning ? <SectionTool /> : null}
        {tools?.grid ? <PartGrid /> : null}
        {tools?.axes ? <PartAxes /> : null}
        {tools?.banana ? (
          <Suspense fallback={null}>
            <Banana />
          </Suspense>
        ) : null}
      </Fragment>
      <SizedViewCube corner={cubeCorner ?? VIEW_CUBE} />
      {refitOnResize ? <RefitOnResize /> : null}
    </Viewer>
  )
}

/** A part alone in a viewer of its own. Loaded only behind PartViewer's lazy boundary. */
const ViewerCanvasBase: FC<ViewerCanvasProps> = ({
  viewerRef,
  onMiss,
  viewDirection,
  cubeCorner,
  refitOnResize,
  ...scene
}) => (
  <ViewerHost
    viewerRef={viewerRef}
    onMiss={onMiss}
    tools={scene.tools}
    cubeCorner={cubeCorner}
    refitOnResize={refitOnResize}
  >
    {/* Re-fixture the part, not the camera; paths, stock and highlights turn in the same frame. */}
    <FixturedPart direction={viewDirection ?? null}>
      <PartContent {...scene} />
    </FixturedPart>
  </ViewerHost>
)

/**
 * Drawn again only when a prop changes. The pages hand down stable objects and callbacks, so a
 * quote re-read that changes nothing the viewer shows leaves the whole R3F tree alone.
 */
export const ViewerCanvas = memo(ViewerCanvasBase)
ViewerCanvas.displayName = 'ViewerCanvas'

/** Corrupt stock must not take down the part, measurements or simulation. */
class StockDecodeBoundary extends Component<
  {
    children: ReactNode
    fallback: ReactNode
    onError?: (() => void) | undefined
    resetKey?: string | undefined
  },
  { failed: boolean; resetKey?: string | undefined }
> {
  override state = { failed: false, resetKey: this.props.resetKey }
  static getDerivedStateFromProps(
    props: { resetKey?: string | undefined },
    state: { resetKey?: string | undefined },
  ) {
    return props.resetKey !== state.resetKey ? { failed: false, resetKey: props.resetKey } : null
  }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  override componentDidCatch() {
    this.props.onError?.()
  }
  override render() {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}
