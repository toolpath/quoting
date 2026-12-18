// Type-only, for the `<mesh>` JSX intrinsics; see `part-viewer.tsx` for why this module needs it.
import type {} from '@react-three/fiber'
import { useFrame, useThree } from '@react-three/fiber'
import { Edges, Line } from '@react-three/drei'
import { Stock, Viewer, contentBounds, type ViewerHandle } from '@toolpath/viewer'
import { useEffect, useMemo, useRef, type FC, type RefObject } from 'react'
import {
  Box3,
  BoxGeometry,
  CylinderGeometry,
  Vector3,
  type BufferGeometry,
  type Group,
} from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import {
  dimensionSegments,
  framePoints,
  leaderPoint,
  stackLabels,
  type Point,
  type StockDiagram,
} from './stock-diagram-layout'

const vec = ([x, y, z]: Point) => ({ x, y, z })
/** How much of the canvas the framed drawing fills. */
const FILL = 0.92

/** Space between a label and the outer edge of its column. */
const LABEL_INSET = 6

/** `@toolpath/ui`'s primary, the highlighted label's background. */
const ACCENT = '#e07a48'

/** The sample part as one mesh, so its edges draw as one outline. */
const partGeometry = (part: StockDiagram['part']): BufferGeometry => {
  if (part.shape === 'bracket') {
    const [length, width, height] = part.size
    const plate = new BoxGeometry(length, width, 12).translate(0, 0, 6)
    const raised = new BoxGeometry(36, width, height - 12).translate(
      -length / 2 + 18,
      0,
      12 + (height - 12) / 2,
    )
    return mergeGeometries([plate, raised])
  }
  return mergeGeometries(
    part.steps.map((step) =>
      new CylinderGeometry(step.radius, step.radius, step.to - step.from, 48)
        .rotateX(Math.PI / 2)
        .translate(0, 0, (step.from + step.to) / 2),
    ),
  )
}

/** The twelve edges of a box, as segment pairs. */
const boxEdges = (lower: Point, upper: Point): Array<Point> => {
  const corner = (i: number): Point => [
    (i & 1) !== 0 ? upper[0] : lower[0],
    (i & 2) !== 0 ? upper[1] : lower[1],
    (i & 4) !== 0 ? upper[2] : lower[2],
  ]
  const pairs = [0, 1, 2, 3, 4, 5, 6, 7].flatMap((i) =>
    [1, 2, 4].filter((bit) => (i & bit) === 0).map((bit) => [corner(i), corner(i | bit)]),
  )
  return pairs.flat()
}

/**
 * Lays the labels out in a column either side of the model, each with a leader to its dimension.
 *
 * Beside the canvas rather than over it, so no label can cover the part, the stock or a line. A
 * dimension on the left half of the picture is labelled on the left, and each column is ordered by
 * height, so leaders run inward without crossing. The labels are DOM in the dialog's own tree; the
 * view is fixed and renders on demand, so this runs when the scene or the view's size changes.
 */
const Projector: FC<{
  leaders: ReadonlyArray<{ key: string; at: Point }>
  /** Each label column's width, either side of the canvas. */
  column: number
  labels: RefObject<Map<string, HTMLElement>>
  lines: RefObject<Map<string, SVGGElement>>
}> = ({ leaders, column, labels, lines }) => {
  const { camera, size, invalidate } = useThree()
  const point = useMemo(() => new Vector3(), [])
  // New leaders are a new frame to place labels in, even though nothing moved.
  useEffect(() => invalidate(), [leaders, invalidate])
  useFrame(() => {
    // Fresh matrices: the viewer may have framed the camera since its last render.
    camera.updateMatrixWorld()
    const placed = leaders.flatMap(({ key, at }) => {
      const element = labels.current.get(key)
      if (!element) {
        return []
      }
      point.set(...at).project(camera)
      const x = column + ((point.x + 1) / 2) * size.width
      const y = ((1 - point.y) / 2) * size.height
      return [{ key, element, x, y, left: x < column + size.width / 2 }]
    })
    for (const left of [true, false]) {
      const side = placed.filter((label) => label.left === left).sort((a, b) => a.y - b.y)
      const centres = stackLabels(
        side.map((label) => label.y),
        side.map((label) => label.element.offsetHeight),
        size.height,
      )
      side.forEach(({ key, element, x, y }, index) => {
        const width = element.offsetWidth
        const top = centres[index]! - element.offsetHeight / 2
        const labelX = left ? LABEL_INSET : column * 2 + size.width - LABEL_INSET - width
        element.style.transform = `translate(${labelX}px, ${top}px)`
        element.style.textAlign = left ? 'right' : 'left'
        element.style.visibility = 'visible'
        const [line, dot] = Array.from(lines.current.get(key)?.children ?? [])
        line?.setAttribute('x1', String(left ? labelX + width : labelX))
        line?.setAttribute('y1', String(centres[index]))
        line?.setAttribute('x2', String(x))
        line?.setAttribute('y2', String(y))
        dot?.setAttribute('cx', String(x))
        dot?.setAttribute('cy', String(y))
        lines.current.get(key)?.setAttribute('visibility', 'visible')
      })
    }
  })
  return null
}

/**
 * Zooms the drawing to fill the canvas.
 *
 * The viewer frames its content's bounding sphere, which leaves room for a part turned any way.
 * This view never turns, so once the viewer has framed, the drawing's projected outline — at the
 * largest any setting draws, so typing never moves it — is fitted to the canvas instead, through
 * `frameBox`: a box whose sphere is the content's divided by the zoom wanted.
 */
const FitDrawing: FC<{
  points: ReadonlyArray<Point>
  viewer: RefObject<ViewerHandle | null>
  content: RefObject<Group | null>
}> = ({ points, viewer, content }) => {
  const { camera, size, invalidate } = useThree()
  const fitted = useRef<string | null>(null)
  const waited = useRef(0)
  const key = `${size.width}x${size.height}`
  useFrame(() => {
    if (fitted.current === key || !viewer.current || !content.current) {
      return
    }
    // The viewer frames on its first frames; this tightens that frame, so it lets it land first.
    if (waited.current < 3) {
      waited.current += 1
      invalidate()
      return
    }
    camera.updateMatrixWorld()
    const projected = new Box3()
    const at = new Vector3()
    for (const point of points) {
      projected.expandByPoint(at.set(...point).project(camera))
    }
    const { center, radius } = contentBounds(content.current, new Box3())
    const wide = ((projected.max.x - projected.min.x) / 2) * size.width
    const tall = ((projected.max.y - projected.min.y) / 2) * size.height
    const zoom = camera.zoom * Math.min((size.width * FILL) / wide, (size.height * FILL) / tall)
    const middle = new Vector3(
      (projected.min.x + projected.max.x) / 2,
      (projected.min.y + projected.max.y) / 2,
      center.clone().project(camera).z,
    ).unproject(camera)
    const half = radius / zoom / Math.sqrt(3)
    viewer.current.frameBox(
      new Box3(middle.clone().subScalar(half), middle.clone().addScalar(half)),
    )
    fitted.current = key
    waited.current = 0
  })
  return null
}

/** The sample part, its stock and a dimension line for every setting. Loaded only when shown. */
const StockModelCanvas: FC<{
  diagram: StockDiagram
  dark: boolean
  /** The setting being typed in, whose leader is drawn in the accent over the rest. */
  active: string | null
  column: number
  labels: RefObject<Map<string, HTMLElement>>
  lines: RefObject<Map<string, SVGGElement>>
}> = ({ diagram, dark, active, column, labels, lines }) => {
  const geometry = useMemo(() => partGeometry(diagram.part), [diagram.part])
  useEffect(() => () => geometry.dispose(), [geometry])
  const leaders = useMemo(
    () =>
      diagram.dimensions.map((dimension) => ({ key: dimension.key, at: leaderPoint(dimension) })),
    [diagram.dimensions],
  )
  // The drawings' ink: slate on light, near-white on dark.
  const ink = dark ? '#e5e5e5' : '#4d5168'
  const { stock, bounds } = diagram
  const viewer = useRef<ViewerHandle>(null)
  const content = useRef<Group>(null)
  const points = useMemo(
    () =>
      framePoints(diagram.part.shape === 'bracket' ? 'automaticFlatBar' : 'automaticRoundStock'),
    [diagram.part.shape],
  )
  return (
    // Keyed by part, so a new stock type is framed afresh rather than measured against the last.
    <Viewer key={diagram.part.shape} ref={viewer} style={{ height: '100%' }}>
      <group ref={content}>
        <mesh geometry={geometry}>
          <meshStandardMaterial color={dark ? '#6b6f7e' : '#b9bdcb'} />
          <Edges threshold={15} color={dark ? '#1f1f23' : '#4d5168'} />
        </mesh>
        {stock.shape === 'box' ? (
          <Stock box={{ lower: vec(stock.lower), upper: vec(stock.upper) }} />
        ) : (
          <Stock
            cylinder={{
              origin: vec(stock.origin),
              axis: vec(stock.axis),
              diameter: stock.diameter,
              length: stock.length,
            }}
          />
        )}
        {bounds ? (
          <Line
            segments
            points={boxEdges(bounds.lower, bounds.upper)}
            color={ink}
            lineWidth={1}
            dashed
            dashSize={3}
            gapSize={2}
            transparent
            opacity={0.6}
          />
        ) : null}
        {diagram.dimensions.map((dimension) => {
          const on = dimension.key === active
          return (
            <Line
              key={dimension.key}
              segments
              points={dimensionSegments(dimension)}
              color={on ? ACCENT : ink}
              lineWidth={on ? 3 : 1.5}
              transparent
              opacity={on || active === null ? 1 : 0.35}
              depthTest={false}
              renderOrder={on ? 11 : 10}
            />
          )
        })}
      </group>
      <FitDrawing points={points} viewer={viewer} content={content} />
      <Projector leaders={leaders} column={column} labels={labels} lines={lines} />
    </Viewer>
  )
}

export default StockModelCanvas
