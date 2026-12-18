import { ArrowLeftIcon, XIcon } from '@phosphor-icons/react'
import { Button, IconButton } from '@toolpath/ui'
import { readReachCurve } from '@toolpath/dfm/model'
import { formatLength } from '@toolpath/quoting/units'
import { ToolDrawing } from '@toolpath/tool-drawing'
import { assemblyOutline } from '@toolpath/tool-drawing/geometry'
import { ClearanceOverlay, tightestGaps, NO_MARGINS } from '@toolpath/tool-drawing/clearance'
import { materialProfile } from '@toolpath/tool-support'
import { useState } from 'react'
import { useUnits } from '../../common/units-context'
import { useTheme } from '../../common/theme'
import { formatDuration } from '../duration'
import { realHolder, toDrawable, toDrawnTool } from '../tool-drawing-input'
import { humanizeKind } from '../tool-format'
import type { ProgramOperation, ProgramTool } from './catalog'
import type { ProgramReads } from './use-program-reads'

const LAYERS = ['Tool', 'Holder', 'Part'] as const

export const ProgramToolSheet = ({
  tool,
  operation,
  reads,
  onClose,
  onBack,
  onOperation,
}: {
  tool: ProgramTool
  operation?: ProgramOperation | undefined
  reads: ProgramReads
  onClose: () => void
  onBack?: (() => void) | undefined
  onOperation: (key: string) => void
}) => {
  const { units } = useUnits()
  const { dark } = useTheme()
  const [layers, setLayers] = useState<ReadonlySet<string>>(new Set(LAYERS))
  const spec = tool.spec
  const scope = operation?.toolKey === tool.key ? [operation] : tool.operations
  const tags = [...new Set(scope.flatMap((op) => op.tags))]
  const feature = tags
    .map((tag) => reads.featureOf(tag))
    .sort((a, b) => (b?.profile.depth ?? -1) - (a?.profile.depth ?? -1))[0]
  const reach = readReachCurve(feature ? reads.sheetValues?.[feature.tag.toLowerCase()] : null)
  const curve = reach ? { horizontalOffset: reach.offsets, verticalOffset: reach.heights } : null
  const holder = spec ? realHolder(spec.assembly) : null
  const drawn = spec ? toDrawable(spec) : null
  const outline = drawn ? assemblyOutline(drawn) : null
  const radius = (spec?.diameter ?? 0) / 2
  const gaps =
    curve && outline && holder
      ? tightestGaps(outline.segments, curve, radius, NO_MARGINS)
      : { axial: null, radial: null }
  const minimum = [gaps.axial, gaps.radial]
    .flatMap((gap) => (gap ? [gap] : []))
    .sort((a, b) => a.gap - b.gap)[0]
  const assembly = spec && !layers.has('Holder') ? toDrawnTool(spec) : drawn
  const drawing = assembly && layers.has('Tool')
  return (
    <section className="flex min-h-0 w-full flex-col rounded-xl border border-gray-100 bg-white shadow-lg dark:border-zinc-800 dark:bg-zinc-900">
      <header className="flex items-center justify-between gap-2 border-b border-gray-100 p-2 dark:border-zinc-800">
        {onBack ? (
          <IconButton aria-label="Back to operation" variant="muted" onClick={onBack}>
            <ArrowLeftIcon />
          </IconButton>
        ) : null}
        <h2 className="flex-1 truncate text-sm font-bold">{tool.name}</h2>
        <IconButton aria-label="Close tool details" variant="muted" onClick={onClose}>
          <XIcon />
        </IconButton>
      </header>
      <div className="min-h-0 space-y-2 overflow-auto p-2 text-xs">
        <details open>
          <summary className="cursor-pointer font-semibold uppercase">Specs</summary>
          {spec ? (
            <dl className="grid grid-cols-2 gap-1 py-2">
              <dt>Type</dt>
              <dd>{humanizeKind(spec.kind)}</dd>
              <dt>Diameter</dt>
              <dd>{formatLength(spec.diameter, units)}</dd>
              <dt>Flute length</dt>
              <dd>{formatLength(spec.fluteLength, units)}</dd>
              {spec.fluteCount === undefined ? null : (
                <>
                  <dt>Flutes</dt>
                  <dd>{spec.fluteCount}</dd>
                </>
              )}
              {spec.stickout === undefined ? null : (
                <>
                  <dt>Stickout</dt>
                  <dd>{formatLength(spec.stickout, units)}</dd>
                </>
              )}
              <dt>Library</dt>
              <dd>{tool.library}</dd>
              <dt>Holder</dt>
              <dd>
                {holder?.name ??
                  holder?.description ??
                  (holder ? 'Library holder' : 'No holder stated')}
              </dd>
            </dl>
          ) : null}
        </details>
        <details open>
          <summary className="cursor-pointer font-semibold uppercase">Drawing</summary>
          <div className="flex gap-1 pt-2">
            {LAYERS.map((layer) => (
              <Button
                variant="secondary"
                size="sm"
                key={layer}
                aria-pressed={layers.has(layer)}
                disabled={(layer === 'Holder' && !holder) || (layer === 'Part' && !curve)}
                onClick={() =>
                  setLayers((old) => {
                    const next = new Set(old)
                    if (next.has(layer)) {
                      next.delete(layer)
                    } else {
                      next.add(layer)
                    }
                    return next
                  })
                }
              >
                {layer}
              </Button>
            ))}
          </div>
          {drawing ? (
            // The drawing fills its parent and runs along the longer side: taller than wide
            // stands the tool up.
            <div className="mx-auto h-64 w-48 max-w-full py-1">
              <ToolDrawing
                assembly={assembly}
                theme={dark ? 'dark' : 'light'}
                dimensions
                dimensionSides="one"
                padding={0}
                caption=""
                className="size-full [&>figcaption]:hidden!"
              >
                {curve && layers.has('Part') ? (
                  <ClearanceOverlay
                    profile={materialProfile(curve, radius)}
                    gaps={{ axial: null, radial: null }}
                    cuttingRadius={radius}
                    formatLength={() => ''}
                  />
                ) : null}
              </ToolDrawing>
            </div>
          ) : null}
          <div className="flex justify-between gap-2">
            <span>Minimum clearance</span>
            <span className={minimum && minimum.gap < 0.508 ? 'text-danger' : ''}>
              {minimum ? `${formatLength(minimum.gap, units)} · ${minimum.part}` : 'Not measured'}
            </span>
          </div>
        </details>
        <details open>
          <summary className="cursor-pointer font-semibold uppercase">Operations</summary>
          {tool.operations.map((op) => (
            <button
              key={op.sourceKey}
              type="button"
              className="block w-full truncate py-1 text-left hover:underline"
              onClick={() => onOperation(op.sourceKey)}
            >
              {op.line.name}
            </button>
          ))}
        </details>
      </div>
      <footer className="flex justify-between border-t border-gray-100 p-2 text-xs dark:border-zinc-800">
        Cut time per part <strong>{formatDuration(tool.seconds)}</strong>
      </footer>
    </section>
  )
}
