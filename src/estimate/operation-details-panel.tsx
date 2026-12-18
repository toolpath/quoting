import { WarningIcon, XIcon } from '@phosphor-icons/react'
import { SHEETS, ToolDrawing } from '@toolpath/tool-drawing'
import { Button, Dialog, IconButton, Tooltip, cn } from '@toolpath/ui'
import type { FC, ReactNode } from 'react'
import type { ActionToolpath } from '../api'
import { formatFeed, formatLength, formatSurfaceSpeed } from '@toolpath/quoting/units'
import { outsideLibraryShort } from '../common/dfm-flags'
import { useTheme } from '../common/theme'
import { useUnits } from '../common/units-context'
import type { FeedSpeed } from './adapter'
import { isRecord } from '../quotes/offer/guards'
import { formatDuration } from './duration'
import { toDrawable } from './tool-drawing-input'
import { chipLoad, humanizeKind, surfaceSpeed, toolLibraryNote, toolOf } from './tool-format'
import { toolpathLengths } from './toolpath-lines'
import type { ResolvedLine } from './types'

interface Props {
  /** The selected operation's line. Everything shown is read off its `metadata`. */
  line: ResolvedLine
  /** The operation's toolpath geometry, for the measured lengths — null until it loads. */
  toolpath?: ActionToolpath | null | undefined
  onClose: () => void
  onTool?: (() => void) | undefined
  dfm?: ReactNode
}

/** One term/definition row. Rendered only for a value that is present. */
interface Detail {
  label: string
  value: string
  /**
   * A catalog's text of any length — a product id, a holder's name — which shrinks and truncates
   * beside its label, its whole text in a tooltip, rather than squeezing the label out.
   */
  long?: boolean
}

/**
 * What a selected operation is and runs at, beside the part it cuts.
 *
 * A panel over the viewer rather than a modal: the model shows the operation's toolpath and features
 * while this reads out its tool, its feeds & speeds and what the path measures. Everything comes off
 * the line's `metadata` — the same data the estimate table already holds — so opening it is free.
 *
 * Millimetres throughout, matching the rest of the tool detail. A section is shown only when it has
 * something to say: speeds & feeds appear once the Engine serves them, the measured lengths once the
 * toolpath has loaded, and the whole panel degrades to the tool name on a baseline older than either.
 */
const isFeedSpeed = (value: unknown): value is FeedSpeed =>
  isRecord(value) &&
  typeof value.spindleSpeed === 'number' &&
  typeof value.cuttingFeedRate === 'number'

export const OperationDetailsPanel: FC<Props> = ({ line, toolpath, onClose, onTool, dfm }) => {
  const { confirm } = Dialog.useDialog()
  const { dark } = useTheme()
  const { units } = useUnits()
  const theme = dark ? 'dark' : 'light'
  const metadata = line.metadata ?? {}

  const tool = toolOf(metadata)
  const feedSpeed = isFeedSpeed(metadata.feedSpeed) ? metadata.feedSpeed : null
  // The tool's number in the plan — `@st-01`, `@lt-01`, `T9` — heads its section and captions its
  // drawing; the type and diameter are rows beneath. The kernel's own name stands in only on a
  // baseline without one.
  const toolName =
    typeof metadata.toolNumber === 'string'
      ? metadata.toolNumber
      : typeof metadata.toolName === 'string'
        ? metadata.toolName
        : null
  const setupNumber = typeof metadata.setupNumber === 'number' ? metadata.setupNumber : null
  const operationNumber =
    typeof metadata.operationNumber === 'number' ? metadata.operationNumber : null
  const toolChange = metadata.toolChange === true
  const machiningTime = onTool
    ? line.durationSeconds
    : typeof metadata.machiningTime === 'number'
      ? metadata.machiningTime
      : null
  const cuttingLength = typeof metadata.cuttingLength === 'number' ? metadata.cuttingLength : null
  const pathLength = typeof metadata.pathLength === 'number' ? metadata.pathLength : null
  const featureTags = Array.isArray(metadata.featureTags) ? metadata.featureTags : []

  // A shop's own tool is named as its library names it, and says which library; its type and
  // diameter are still the rows beneath.
  const libraryNote = toolLibraryNote(tool)
  // Drawn in its holder where the plan states its assembly, else alone from the summary.
  const drawn = tool ? toDrawable(tool) : null
  // A tool in its holder is long and narrow: its preview is taller, 64 × 132 px, than one alone.
  const inHolder = drawn !== null && 'holder' in drawn && drawn.holder !== null

  const operation: Array<Detail> = []
  if (machiningTime !== null) {
    operation.push({ label: 'Machining time', value: formatDuration(machiningTime) })
  }
  if (cuttingLength !== null) {
    operation.push({ label: 'Cutting length', value: formatLength(cuttingLength, units) })
  }
  if (pathLength !== null) {
    operation.push({ label: 'Path length', value: formatLength(pathLength, units) })
  }

  const toolDetails: Array<Detail> = []
  if (tool) {
    // What the plan's assembly names, where it states it. The rows after stay the planned numbers,
    // which the library's own statement of the tool may not agree with.
    const cutter = tool.assembly?.tool
    const holder = tool.assembly?.holder
    const holderName = holder?.name ?? holder?.description
    if (cutter?.vendor) {
      toolDetails.push({ label: 'Vendor', value: cutter.vendor, long: true })
    }
    if (cutter?.productId) {
      toolDetails.push({ label: 'Product', value: cutter.productId, long: true })
    }
    if (holderName) {
      toolDetails.push({ label: 'Holder', value: holderName, long: true })
    }
    toolDetails.push({ label: 'Type', value: humanizeKind(tool.kind) })
    toolDetails.push({ label: 'Diameter', value: formatLength(tool.diameter, units) })
    // A radius endmill's corner: a square tool's zero says nothing, so it is left out.
    if (tool.cornerRadius !== undefined && tool.cornerRadius > 0) {
      toolDetails.push({ label: 'Corner radius', value: formatLength(tool.cornerRadius, units) })
    }
    toolDetails.push({ label: 'Flute length', value: formatLength(tool.fluteLength, units) })
    if (tool.fluteCount !== undefined) {
      toolDetails.push({ label: 'Flutes', value: String(tool.fluteCount) })
    }
    if (tool.stickout !== undefined) {
      toolDetails.push({ label: 'Stickout', value: formatLength(tool.stickout, units) })
    }
  }
  const toolChangeDetails = [
    {
      label: 'Tool change',
      value: toolChange ? 'Yes' : 'No',
    },
  ]

  const feeds: Array<Detail> = []
  if (feedSpeed) {
    feeds.push({ label: 'Spindle speed', value: `${Math.round(feedSpeed.spindleSpeed)} rpm` })
    feeds.push({ label: 'Feed', value: formatFeed(feedSpeed.cuttingFeedRate, units) })
    if (tool) {
      const speed = surfaceSpeed(tool.diameter, feedSpeed.spindleSpeed)
      feeds.push({ label: 'Surface speed', value: formatSurfaceSpeed(speed, units) })
      const { fluteCount } = tool
      const load = chipLoad(feedSpeed.cuttingFeedRate, feedSpeed.spindleSpeed, fluteCount)
      if (load !== null && fluteCount !== undefined) {
        feeds.push({
          label: 'Chip load',
          value: `${formatLength(load, units)} · ${fluteCount} flutes`,
        })
      }
    }
    if (feedSpeed.stepover !== undefined) {
      const ofDiameter =
        tool && tool.diameter > 0
          ? ` · ${Math.round((feedSpeed.stepover / tool.diameter) * 100)}% of Ø`
          : ''
      feeds.push({
        label: 'Stepover',
        value: `${formatLength(feedSpeed.stepover, units)}${ofDiameter}`,
      })
    }
    if (feedSpeed.stepdown !== undefined) {
      feeds.push({ label: 'Stepdown', value: formatLength(feedSpeed.stepdown, units) })
    }
  }

  const measured: Array<Detail> = []
  if (toolpath) {
    const lengths = toolpathLengths(toolpath)
    measured.push({ label: 'Leads', value: formatLength(lengths.lead, units) })
    measured.push({ label: 'Links & rapids', value: formatLength(lengths.rapid, units) })
  }

  const features: Array<Detail> = []
  if (featureTags.length > 0) {
    features.push({ label: 'Features', value: String(featureTags.length) })
  }

  const heading =
    setupNumber !== null && operationNumber !== null
      ? `Setup ${setupNumber} · Operation ${operationNumber}`
      : 'Operation'

  return (
    // Its own scroll body so a long operation never runs off a short viewer; the caller places it.
    <div className="flex min-h-0 w-full flex-col overflow-hidden rounded-xl border border-gray-100 bg-white shadow-xl dark:border-zinc-800 dark:bg-zinc-900">
      <div className="flex items-start justify-between gap-2 border-b border-gray-100 px-3 py-2 dark:border-zinc-800">
        <div className="min-w-0">
          <p className="text-xs uppercase tracking-wide text-gray-300 dark:text-zinc-500">
            {heading}
          </p>
          <h2 className="truncate text-base font-bold text-gray-600 dark:text-zinc-50">
            {line.name}
          </h2>
        </div>
        <IconButton
          onClick={onClose}
          aria-label="Close operation details"
          variant="muted"
          size="lg"
        >
          <XIcon aria-hidden />
        </IconButton>
      </div>

      <div className="flex-1 space-y-2 overflow-y-auto px-3 py-2">
        {/* Part of what the panel says about its tool, there whenever it opens on one: not
            announced as an alert each time it does. */}
        {dfm}
        {!onTool && tool?.outsideCrib ? (
          <p className="flex gap-2 rounded-lg border border-orange-500/40 bg-orange-500/10 p-2 text-xs text-gray-600 dark:text-zinc-100">
            <WarningIcon
              weight="fill"
              className="mt-0.5 size-3.5 shrink-0 text-orange-500"
              aria-hidden
            />
            <span>
              <span className="font-semibold">Not in your tool libraries</span> ·{' '}
              {outsideLibraryShort(tool.outsideCrib.reasons)}
            </span>
          </p>
        ) : null}
        <Section title="Operation" details={operation} />
        <Section title="Speeds & feeds" details={feeds} />
        <div>
          <h3 className="mb-1 text-xs uppercase tracking-wide text-gray-300 dark:text-zinc-500">
            Tool
            {toolName ? (
              <span className="ml-2 normal-case font-semibold text-gray-600 dark:text-zinc-100">
                {toolName}
              </span>
            ) : null}
          </h3>
          {tool && libraryNote ? (
            <div className="mb-1 min-w-0">
              <p className="truncate text-sm font-semibold text-gray-600 dark:text-zinc-100">
                {tool.name}
              </p>
              <p className="truncate text-xs text-gray-300 dark:text-zinc-400">{libraryNote}</p>
            </div>
          ) : null}
          <div className="flex items-start gap-3">
            {drawn ? (
              <Button
                variant="secondary"
                aria-label={`View full tool drawing${toolName ? ` for ${toolName}` : ''}`}
                className={cn('w-16 overflow-hidden rounded-lg p-0', inHolder ? 'h-33' : 'h-20')}
                onClick={() => {
                  if (onTool) {
                    onTool()
                    return
                  }
                  void confirm(
                    <Dialog variant="success">
                      <Dialog.Title>{toolName ?? 'Tool drawing'}</Dialog.Title>
                      <div
                        className="mx-3 h-[min(50vh,24rem)] overflow-hidden rounded-lg"
                        style={{ background: SHEETS[theme].ground }}
                      >
                        <ToolDrawing
                          assembly={drawn}
                          theme={theme}
                          caption={toolName ?? ''}
                          dimensions
                          dimensionSides="one"
                          className="size-full"
                        />
                      </div>
                      <Dialog.Actions>
                        <Dialog.Dismiss>Close</Dialog.Dismiss>
                      </Dialog.Actions>
                    </Dialog>,
                  )
                }}
              >
                <div className="size-full" style={{ background: SHEETS[theme].ground }}>
                  {/* The tool number is above this thumbnail. Hide the empty caption so its
                      padding cannot shorten the SVG and trigger the drawing's horizontal layout. */}
                  <ToolDrawing
                    assembly={drawn}
                    theme={theme}
                    caption=""
                    className="size-full [&>figcaption]:hidden!"
                  />
                </div>
              </Button>
            ) : null}
            <div className="min-w-0 flex-1">
              <DetailList details={toolDetails} />
            </div>
          </div>
          <div className="mt-1">
            <DetailList details={toolChangeDetails} />
          </div>
        </div>
        <Section title="Toolpath" details={[...measured, ...features]} />
      </div>
    </div>
  )
}

const Section: FC<{ title: string; subheading?: string | null; details: Array<Detail> }> = ({
  title,
  subheading = null,
  details,
}) =>
  details.length === 0 && !subheading ? null : (
    <div>
      <h3 className="mb-1 text-xs uppercase tracking-wide text-gray-300 dark:text-zinc-500">
        {title}
      </h3>
      {subheading ? (
        <p className="mb-1 text-sm font-semibold text-gray-600 dark:text-zinc-100">{subheading}</p>
      ) : null}
      <DetailList details={details} />
    </div>
  )

const DetailList: FC<{ details: Array<Detail> }> = ({ details }) =>
  details.length === 0 ? null : (
    <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 text-sm">
      {details.map(({ label, value, long }) =>
        // Out of the subgrid, so a long value is not what sizes the value column for every row.
        long ? (
          <div key={label} className="col-span-2 flex min-w-0 gap-3">
            <dt className="shrink-0 text-gray-300 dark:text-zinc-400">{label}</dt>
            <dd className="min-w-0 flex-1 truncate text-right text-gray dark:text-zinc-200">
              <Tooltip tip={value}>
                <span>{value}</span>
              </Tooltip>
            </dd>
          </div>
        ) : (
          <div key={label} className="col-span-2 grid grid-cols-subgrid">
            <dt className="text-gray-300 dark:text-zinc-400">{label}</dt>
            <dd className="text-right tabular-nums text-gray dark:text-zinc-200">{value}</dd>
          </div>
        ),
      )}
    </dl>
  )
