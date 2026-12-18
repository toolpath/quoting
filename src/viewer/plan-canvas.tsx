import { Suspense, useEffect, useMemo, useState, type FC, type RefObject } from 'react'
import { useViewerControls, type ViewerHandle } from '@toolpath/viewer'
import type { PartSummary } from '../api'
import { Loading } from '../common/loading'
import { useDraftStore, useHeldAssemblyBodies } from '../plan/part-drafts'
import { useAssemblyModels } from '../plan/use-assembly-models'
import type { AssemblyToolState } from '../estimate/viewer-toolbar-controls'
import { AssemblyParts, type AssemblyExplode, type FramedModes } from './assembly-parts'
import { FixturedPart, PartContent, ViewerHost } from './viewer-canvas'
import type { DrawnIdsStore } from './drawn-round'
import type { PublishedPart } from './viewer-slot'

/*
  The Plan page's one viewer, kept by its shell (`plan/plan-shell.tsx`) for as long as the page
  shows one assembly, in both modes and whichever part is planned: one canvas, one camera, one
  collection of the assembly's parts. Loaded only behind the shell's lazy boundary, with the rest of
  three.js.
*/

/** Frames the part planned the first time part mode shows one, as a viewer of its own would. */
const FramePart: FC<{ framed: FramedModes }> = ({ framed }) => {
  const controls = useViewerControls()
  useEffect(() => {
    if (!framed.has('part')) {
      framed.add('part')
      controls.reset()
    }
  }, [framed, controls])
  return null
}

const NO_PARTS: ReadonlyArray<PartSummary> = []

export interface PlanCanvasProps {
  viewerRef: RefObject<ViewerHandle | null>
  /** A split assembly: its other parts drawn round the part planned, or all together. */
  assembly: boolean
  /**
   * The assembly's parts, in list order: each drawn once Toolpath has its model, a copy where its
   * file places each.
   */
  parts: ReadonlyArray<PartSummary>
  /** The part planned (part mode) — the one its page published, as it publishes it — or null. */
  activeId: string | null
  /** What the planned part's page published: its part, overlays and handlers. */
  part: PublishedPart | null
  /** A part picked in assembly mode. */
  onPickPart: (partId: string) => void
  /** A body not quoted picked in assembly mode, by its shape: its row in the tree selected. */
  onPickBody?: (shapeIndex: number) => void
  /** The toolbar's Assembly toggle: the other parts shown round the part planned. */
  assemblyShown: boolean
  /** Where the ids drawn round the part planned are written, for the toolbar's Assembly button. */
  drawnRound?: DrawnIdsStore
  /** Where the ids drawn in assembly mode are written, for the assembly's Explode. */
  drawnWhole?: DrawnIdsStore
  /** The assembly's Explode, drawn in assembly mode only. */
  explode?: AssemblyExplode
  /** Assembly mode's grid and axes: its bar's, as a part's tools are its page's. */
  assemblyTools?: AssemblyToolState
}

/**
 * The part planned is drawn as its page draws it (`PartContent`, fresh for each part: the viewer's
 * overlays measure the part they are mounted on), in its fixtured group; the assembly's other parts
 * as one collection (`AssemblyParts`) in the same group, ghosted round it, or every part together
 * in assembly mode. Switching part or mode hands the collection, the fixture and the viewer new
 * props; none of them is mounted again, and the camera stays where the person left it but for the
 * first time each mode is shown.
 *
 * A part alone ×1 is drawn exactly as a viewer of its own draws it: the part, no collection, and
 * nothing read but what its page reads.
 */
export const PlanCanvas: FC<PlanCanvasProps> = ({
  viewerRef,
  assembly,
  parts,
  activeId,
  part,
  onPickPart,
  onPickBody,
  assemblyShown,
  drawnRound,
  drawnWhole,
  explode,
  assemblyTools,
}) => {
  const [framed] = useState<FramedModes>(() => new Set())
  // Where the file places each part's copies: each drawn once, at the identity, until they land.
  // Each part cut from the body its draft holds, as its page reads it.
  const store = useDraftStore()
  const partIds = useMemo(() => parts.map((each) => each.id), [parts])
  const { bodies } = useHeldAssemblyBodies(
    store,
    assembly ? (parts[0]?.assemblyId ?? null) : null,
    partIds,
  )
  const { models, reading } = useAssemblyModels(assembly ? parts : NO_PARTS, bodies)
  const shown = part?.partId === activeId ? part : null
  const scene = shown?.scene ?? null
  const content = scene ? <PartContent key={activeId} {...scene} /> : null
  return (
    <>
      <ViewerHost
        viewerRef={viewerRef}
        onMiss={scene?.onMiss}
        // In assembly mode the collection draws its own grid and axes, round its items where they are.
        tools={scene?.tools}
        contentKey={activeId}
      >
        {/* Re-fixture the part, not the camera; paths, stock and highlights turn in the same frame. */}
        <FixturedPart
          direction={scene?.viewDirection ?? null}
          instant={activeId === null}
          contentKey={activeId}
        >
          {assembly ? (
            <>
              {/* The part's mesh read meanwhile, its ghosts and the camera stay as they are. */}
              <Suspense fallback={null}>
                {content}
                {scene ? <FramePart framed={framed} /> : null}
              </Suspense>
              <AssemblyParts
                models={models}
                activeId={activeId}
                stockId={shown?.stockPartId}
                // Not while toggled off, nor while isolating: then only the selection is drawn; nor
                // while the part is exploded, its pieces standing in for it alone.
                hidden={
                  Boolean(scene?.isolate) ||
                  Boolean(scene?.isolateRegions?.length) ||
                  Boolean(scene?.explodePreview?.active) ||
                  !assemblyShown
                }
                onPickPart={onPickPart}
                onPickBody={onPickBody}
                framed={framed}
                bodiesSettled={bodies !== null}
                drawnRound={drawnRound}
                drawnWhole={drawnWhole}
                explode={explode}
                furniture={assemblyTools}
              />
            </>
          ) : (
            content
          )}
        </FixturedPart>
      </ViewerHost>
      {/* Assembly mode with nothing to draw yet: over the canvas, which stays for what comes. */}
      {assembly && activeId === null && models.length === 0 ? (
        <div className="pointer-events-none absolute inset-0">
          {reading ? (
            <Loading extent="panel" />
          ) : (
            <div className="grid h-full place-items-center px-6 text-center text-sm text-gray-300 dark:text-zinc-400">
              Models are not ready yet.
            </div>
          )}
        </div>
      ) : null}
    </>
  )
}
