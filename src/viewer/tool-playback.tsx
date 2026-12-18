import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { SHEETS } from '@toolpath/tool-drawing'
import { EXCLUDE_FROM_FRAME } from '@toolpath/viewer'
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  LatheGeometry,
  LineBasicMaterial,
  MeshLambertMaterial,
  Quaternion,
  Vector2,
  Vector3,
  type Object3D,
} from 'three'
import type { ActionToolpath } from '../api'
import type { SyntheticTool } from '../estimate/adapter'
import type { Direction } from '../estimate/setup-direction'
import { AT_REST, advancePlayback, type FrameCarry, type PlaybackClock } from './playback'
import { canAdvanceRemoval, canFinishRemoval, type RemovalBridge } from './removal/types'
import { creased, toolSolid, type SolidSection } from './tool-solid'
import { TOOLPATH_COLORS } from '../estimate/toolpath-colors'
import { MOVE_KINDS, sampleTimeline } from './toolpath-timeline'
import { usePlaybackPath } from './use-playback-path'

/** Imported only inside the viewer's lazy boundary. */
export interface CanvasPlayback {
  actionId: string
  toolpath: ActionToolpath
  total: number
  tool: SyntheticTool | null
  direction: Direction | null
  clock: PlaybackClock
  onEnded: () => void
  removal?: RemovalBridge
  standing?: boolean
  look?: ViewerLook | undefined
}

export type ViewerLook = 'shown' | 'see-through' | 'hidden'

const NO_RAYCAST = () => {}
const KIND_COLOURS = MOVE_KINDS.map((kind) => new Color(TOOLPATH_COLORS[kind]))
const PLAYED_PATH = new LineBasicMaterial({
  vertexColors: true,
  transparent: true,
  depthTest: false,
})
/*
  The tool in the 2D preview's colours (`@toolpath/tool-drawing`'s sheet): gold flutes, a light grey
  shank, a real holder grey up to its spindle connection, which is darker. The light sheet in either
  theme: the theme does not reach inside the canvas. Transparent in name only: the tool covers its
  path while the part still occludes the tool.
*/
const SHEET = SHEETS.light
const metal = (color: string) =>
  new MeshLambertMaterial({ color, emissive: 0x27272a, transparent: true })
const CUTTER = metal(SHEET.flutes)
const SHANK = metal(SHEET.body)
const HOLDER = metal(SHEET.holder)
const CONNECTION = metal(SHEET.connection)
const translucent = (material: MeshLambertMaterial) => {
  const copy = material.clone()
  copy.opacity = 0.3
  copy.depthWrite = false
  return copy
}
const TRANSPARENT_HOLDER = translucent(HOLDER)
const TRANSPARENT_CONNECTION = translucent(CONNECTION)
/** The stand-in holder of a tool whose plan states none: see-through, nobody's real one. */
const STAND_IN = new MeshLambertMaterial({
  color: 0x94a3b8,
  emissive: 0x3c4051,
  transparent: true,
  opacity: 0.3,
  depthWrite: false,
})

/**
 * What a section of the tool is drawn in, as the preview fills it: the flutes and tip gold, the
 * shank, neck and an extension light grey, a real holder grey and its flange — the spindle
 * connection, the sheet's own reading of a holder stated from the API, which states no assumed
 * body — darker. The stand-in holder stays see-through.
 */
export const sectionMaterial = (section: SolidSection): MeshLambertMaterial => {
  if (section.placeholder) {
    return STAND_IN
  }
  switch (section.part) {
    case 'tip':
    case 'flutes':
      return CUTTER
    case 'shank':
    case 'neck':
    case 'extension':
      return SHANK
    case 'flange':
      return CONNECTION
    case 'collet':
    case 'nose':
    case 'body':
      return HOLDER
  }
}
const LATHE_AXIS = new Vector3(0, 1, 0)
const LATHE_SEGMENTS = 48
const PLAYBACK_ORDER = { path: 4, current: 5, cutter: 6, holder: 7 } as const

/** Keyed by action, inside the fixtured group. Only this frame loop advances the clock. */
export const ToolPlayback = ({
  actionId,
  toolpath,
  total,
  tool,
  direction,
  clock,
  onEnded,
  removal,
  standing = false,
  look,
}: CanvasPlayback) => {
  const invalidate = useThree((state) => state.invalidate)
  const prepared = usePlaybackPath(toolpath, total, KIND_COLOURS)
  const timeline = prepared?.timeline
  const path = useMemo(() => {
    const geometry = new BufferGeometry()
    if (prepared) {
      // Prepared arrays, not copies; reveal completed moves through the draw range.
      geometry.setAttribute('position', new BufferAttribute(prepared.timeline.moves, 3))
      geometry.setAttribute('color', new BufferAttribute(prepared.colours, 3))
    }
    geometry.setDrawRange(0, 0)
    return geometry
  }, [prepared])
  const current = useMemo(() => {
    const geometry = new BufferGeometry()
    const position = new BufferAttribute(new Float32Array(6), 3)
    const colour = new BufferAttribute(new Float32Array(6), 3)
    geometry.setAttribute('position', position)
    geometry.setAttribute('color', colour)
    return { geometry, position, colour }
  }, [])
  const sections = useMemo(() => (tool ? toolSolid(tool) : []), [tool])
  const lathes = useMemo(
    () =>
      sections.map(
        (section) =>
          new LatheGeometry(
            creased(section.profile).map(({ r, z }) => new Vector2(r, z)),
            LATHE_SEGMENTS,
          ),
      ),
    [sections],
  )
  const upright = useMemo(() => {
    const axis = direction
      ? new Vector3(direction.x, direction.y, direction.z)
      : new Vector3(0, 0, 1)
    return axis.lengthSq() > 0
      ? new Quaternion().setFromUnitVectors(LATHE_AXIS, axis.normalize())
      : new Quaternion()
  }, [direction])
  useEffect(() => () => path.dispose(), [path])
  useEffect(() => () => current.geometry.dispose(), [current])
  useEffect(() => () => lathes.forEach((lathe) => lathe.dispose()), [lathes])
  useEffect(() => clock.subscribe(() => invalidate()), [clock, invalidate])
  useEffect(() => {
    invalidate()
    return () => invalidate()
  }, [invalidate, path, lathes, look, standing])
  const stand = useRef<Object3D>(null)
  const carry = useRef<FrameCarry>(AT_REST)
  const show = (seconds: number) => {
    const held = stand.current
    if (!timeline || timeline.kinds.length === 0) {
      path.setDrawRange(0, 0)
      current.geometry.setDrawRange(0, 0)
      if (held) {
        held.visible = false
      }
      return
    }
    const { moves, kinds } = timeline
    const { move, tip } = sampleTimeline(timeline, seconds)
    path.setDrawRange(0, move * 2)
    current.position.setXYZ(0, moves[move * 6]!, moves[move * 6 + 1]!, moves[move * 6 + 2]!)
    current.position.setXYZ(1, tip[0], tip[1], tip[2])
    current.position.needsUpdate = true
    const { r, g, b } = KIND_COLOURS[kinds[move]!]!
    current.colour.setXYZ(0, r, g, b)
    current.colour.setXYZ(1, r, g, b)
    current.colour.needsUpdate = true
    current.geometry.setDrawRange(0, 2)
    if (held) {
      held.visible = look !== 'hidden'
      held.position.set(tip[0], tip[1], tip[2])
    }
  }
  useFrame((_, delta) => {
    if (standing) {
      show(total)
      return
    }
    // Autoplay may change the clock's action before this old component unmounts.
    if (clock.actionId !== actionId) {
      return
    }
    if (!timeline) {
      // Async preparation/loading must never advance the clock or become catch-up motion.
      carry.current = AT_REST
      show(clock.seconds)
      return
    }
    if (removal && !canAdvanceRemoval(removal, actionId, clock.seconds, carry.current.running)) {
      removal.pump?.(actionId, clock.seconds)
      if (!canAdvanceRemoval(removal, actionId, clock.seconds, carry.current.running)) {
        carry.current = AT_REST
        show(clock.seconds)
        if (clock.playing) {
          invalidate()
        }
        return
      }
    }
    const frame = advancePlayback(clock, timeline.total, delta, carry.current)
    carry.current = frame.carry
    if (frame.seconds !== clock.seconds) {
      clock.seconds = frame.seconds
      clock.tick()
    }
    show(clock.seconds)
    removal?.pump?.(actionId, clock.seconds)
    if (frame.again) {
      invalidate()
    }
    if (frame.report) {
      if (!removal || canFinishRemoval(removal, actionId)) {
        clock.publish()
        onEnded()
      } else {
        carry.current = { ...carry.current, reported: false }
        invalidate()
      }
    }
  })
  return (
    <group userData={{ [EXCLUDE_FROM_FRAME]: true }}>
      {!standing ? (
        <lineSegments
          geometry={path}
          material={PLAYED_PATH}
          renderOrder={PLAYBACK_ORDER.path}
          frustumCulled={false}
          raycast={NO_RAYCAST}
        />
      ) : null}
      {!standing ? (
        <lineSegments
          geometry={current.geometry}
          material={PLAYED_PATH}
          renderOrder={PLAYBACK_ORDER.current}
          frustumCulled={false}
          raycast={NO_RAYCAST}
        />
      ) : null}
      <group ref={stand} quaternion={upright} visible={Boolean(prepared)}>
        {sections.map((section, index) => (
          <mesh
            key={index}
            geometry={lathes[index]!}
            material={
              look === 'see-through'
                ? sectionMaterial(section) === HOLDER
                  ? TRANSPARENT_HOLDER
                  : sectionMaterial(section) === CONNECTION
                    ? TRANSPARENT_CONNECTION
                    : sectionMaterial(section)
                : sectionMaterial(section)
            }
            renderOrder={section.placeholder ? PLAYBACK_ORDER.holder : PLAYBACK_ORDER.cutter}
            raycast={NO_RAYCAST}
          />
        ))}
      </group>
    </group>
  )
}
