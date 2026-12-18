import {
  CaretDownIcon,
  CaretRightIcon,
  ClockIcon,
  CubeIcon,
  WrenchIcon,
  XIcon,
} from '@phosphor-icons/react'
import { Button, EmptyState, IconButton, Panels, Tooltip, cn } from '@toolpath/ui'
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { onListKeyDown, SELECTING_ROW } from '../../common/list-nav'
import { MessageSlot, type SlotItem } from '../../common/message-slot'
import { money } from '../../common/currencies'
import { useStoredLayout } from '../../common/use-stored-layout'
import { useUnits } from '../../common/units-context'
import type { Units } from '@toolpath/quoting/units'
import { VIEW_MODE_LABELS, type ViewMode } from '../../plan/view-mode'
import type { ViewerLook } from '../../viewer/tool-playback'
import type { Playback } from '../../viewer/use-playback'
import type { RemovalStatus } from '../../viewer/removal/types'
import { formatDuration, parseDuration } from '../duration'
import { DfmBadge, DfmTip } from '../dfm/dfm-badge'
import { rowReasons, type DfmEntry, type DfmReason } from '../dfm/dfm-explain'
import { OperationDetailsPanel } from '../operation-details-panel'
import type { ResolvedLine, UserLine } from '../types'
import { InlineNumber } from './inline-number'
import type { ProgramCatalog, ProgramFocus, ProgramOperation, ProgramTarget } from './catalog'
import { ProgramTimeline } from './program-timeline'
import { ProgramTools } from './program-tools'
import { ProgramToolSheet } from './program-tool-sheet'
import type { ProgramReads } from './use-program-reads'

const MODES: ReadonlyArray<[ViewMode, string]> = (
  ['selected', 'directions', 'dfm', 'notMachined'] as const
).map((mode) => [mode, VIEW_MODE_LABELS[mode]])
const PANEL_STYLE =
  'flex min-h-0 flex-col overflow-hidden rounded-xl border border-gray-100 bg-white shadow-sm dark:border-zinc-800 dark:bg-zinc-900'
const nextLook = (look: ViewerLook): ViewerLook =>
  look === 'shown' ? 'see-through' : look === 'see-through' ? 'hidden' : 'shown'

/** The list row a "view in program" link was about: the one that takes the keyboard on arrival. */
const rowFor = (target: ProgramTarget): string => {
  const named = (attribute: string, key: string) => `[${attribute}="${CSS.escape(key)}"]`
  switch (target.kind) {
    case 'folder':
      return named('data-program-folder', target.key)
    case 'operation':
      return named('data-program-operation', target.key)
    case 'tool':
      return named('data-program-tool', target.key)
    case 'operations':
      return target.tab === 'tools' || target.keys[0] === undefined
        ? '[data-program-tool]'
        : named('data-program-operation', target.keys[0])
    case 'tools':
      return '[data-program-tool]'
  }
}

/**
 * A setup's time, or the whole cycle's, which can be typed over the sum of its operations. The
 * timeline keeps the calculated times, so a typed one is marked.
 */
const TotalTime = ({
  name,
  line,
  calculated,
  readOnly,
  change,
}: {
  name: string
  line: ResolvedLine | undefined
  calculated: number
  readOnly: boolean
  change: (key: string, value: number | undefined) => void
}) => {
  if (!line) {
    return <span className="tabular-nums">{formatDuration(calculated)}</span>
  }
  const edited = line.patch.durationSeconds !== undefined
  return (
    <span className="flex shrink-0 items-center gap-1">
      {edited ? (
        <Tooltip tip="Time edited. The timeline still shows calculated times.">
          <span role="img" aria-label={`${name} time edited`} className="flex text-blue-500">
            <ClockIcon aria-hidden />
          </span>
        </Tooltip>
      ) : null}
      <InlineNumber
        label={`Duration for ${name}`}
        value={formatDuration(line.durationSeconds)}
        edited={edited}
        parse={parseDuration}
        className="w-[5.5rem] text-right"
        readOnly={readOnly}
        commit={(value) => change(line.sourceKey, value)}
      />
    </span>
  )
}

/** Why the operation being read is flagged, written out. */
const OperationFlags = ({ reasons }: { reasons: ReadonlyArray<DfmReason> }) =>
  reasons.length === 0 ? null : (
    <div className="rounded-lg border border-gray-100 p-2 text-xs dark:border-zinc-800">
      <DfmTip
        heading={reasons.some((reason) => reason.unmachined) ? 'Not machined' : 'Rules'}
        rows={reasons.map((reason, index) => ({
          key: String(index),
          color: reason.color,
          text: reason.text,
        }))}
      />
    </div>
  )

/**
 * One operation in the list. Memoized, so picking a setup or a clock tick redraws the rows whose
 * state changed and not every row of every open folder.
 */
const OperationRow = memo(
  ({
    op,
    current,
    lit,
    toolNumber,
    entries,
    units,
    readOnly,
    pick,
    changeDuration,
  }: {
    op: ProgramOperation
    current: boolean
    lit: boolean
    toolNumber: string | undefined
    entries: ReadonlyArray<DfmEntry> | undefined
    units: Units
    readOnly: boolean
    pick: (key: string) => void
    changeDuration: (key: string, value: number | undefined) => void
  }) => (
    <div
      className={cn(
        'flex items-center gap-1 py-0.5 pl-6 pr-2',
        current ? 'bg-info/20' : lit && 'bg-info/10',
        !op.line.enabled && 'text-gray-400',
      )}
    >
      <button
        type="button"
        {...SELECTING_ROW}
        aria-pressed={current}
        data-program-operation={op.sourceKey}
        className="flex min-w-0 flex-1 items-center gap-1 truncate text-left"
        onClick={() => pick(op.sourceKey)}
      >
        <span className="shrink-0 text-gray-400">{toolNumber}</span>
        <span className="truncate">{op.line.name}</span>
        {!op.line.enabled ? <span className="text-[0.65rem]">Disabled</span> : null}
        {op.total === null ? <span className="text-[0.65rem]">Refused</span> : null}
      </button>
      <DfmBadge reasons={rowReasons(entries ?? [], units)} />
      <InlineNumber
        label={`Duration for ${op.line.name}`}
        value={formatDuration(op.line.durationSeconds)}
        edited={op.line.patch.durationSeconds !== undefined}
        parse={parseDuration}
        className="w-[5.5rem] text-right"
        readOnly={readOnly}
        commit={(value) => changeDuration(op.sourceKey, value)}
      />
    </div>
  ),
)

export const ProgramView = ({
  title,
  dimensions,
  actions,
  messages,
  viewer,
  back,
  catalog,
  focus,
  members,
  current,
  reads,
  entries,
  leftOut,
  currency,
  price,
  each,
  pieces,
  charged,
  readOnly,
  saving,
  playback,
  removal,
  removalStatus,
  colorOf,
  startTab,
  arriveAt = null,
  pickFocus,
  pick,
  close,
  whole,
  clearFocus,
  escape,
  changeRemoval,
  changeDuration,
  charge,
  reveal,
  emptyReason,
}: {
  title: string
  dimensions: ReactNode
  actions: ReactNode
  messages: Array<SlotItem>
  viewer: (view: { mode: ViewMode; partLook: ViewerLook; toolLook: ViewerLook }) => ReactNode
  back: () => void
  catalog: ProgramCatalog
  focus: ProgramFocus | null
  members: ReadonlySet<string>
  current: ProgramOperation | undefined
  reads: ProgramReads
  entries: ReadonlyMap<string, ReadonlyArray<DfmEntry>>
  leftOut: ReactNode
  currency: string
  price: number
  each: number
  pieces: number
  charged: ReadonlyMap<string, UserLine>
  readOnly: boolean
  saving: boolean
  playback: Playback
  removal: boolean
  removalStatus: RemovalStatus | null
  colorOf: (folder: string) => string
  startTab: 'operations' | 'tools'
  /** What the link that opened the page was about; null where it was about the whole program. */
  arriveAt?: ProgramTarget | null
  pickFocus: (focus: ProgramFocus) => void
  pick: (key: string) => void
  close: () => void
  whole: () => void
  clearFocus: () => void
  escape: () => void
  changeRemoval: (value: boolean) => void
  changeDuration: (key: string, value: number | undefined) => void
  charge: (values: Array<{ key: string; name: string; price: number }>) => void
  reveal: (id: string) => void
  emptyReason: string | null
}) => {
  const { units } = useUnits()
  const [mode, setMode] = useState<ViewMode>('selected')
  const [partLook, setPartLook] = useState<ViewerLook>('shown')
  const [toolLook, setToolLook] = useState<ViewerLook>('see-through')
  const [tabOverride, setTab] = useState<'operations' | 'tools' | null>(null)
  const tab = tabOverride ?? startTab
  const [folds, setFolds] = useState<ReadonlyMap<string, boolean>>(new Map())
  const [nested, setNested] = useState<string | null>(null)
  const [showLeftOut, setShowLeftOut] = useState(false)
  const [lastAction, setLastAction] = useState(current?.sourceKey)
  if (lastAction !== current?.sourceKey) {
    setLastAction(current?.sourceKey)
    setNested(null)
    if (current) {
      setShowLeftOut(false)
    }
  }
  const hasLeftOut = Boolean(leftOut)
  const left = useRef<HTMLDivElement>(null)
  // What a row calls, read when it is called, so the rows are handed the same two functions each time.
  const commands = useRef({ pick, changeDuration })
  const pickOperation = useCallback((key: string) => commands.current.pick(key), [])
  const editDuration = useCallback(
    (key: string, value: number | undefined) => commands.current.changeDuration(key, value),
    [],
  )
  const escapeRef = useRef(escape)
  useLayoutEffect(() => {
    commands.current = { pick, changeDuration }
    escapeRef.current = escape
  })
  useEffect(() => {
    const closeOnEscape = (event: globalThis.KeyboardEvent) => {
      if (
        event.key !== 'Escape' ||
        event.defaultPrevented ||
        !(event.target instanceof HTMLElement) ||
        event.target.closest(
          'input, textarea, select, [contenteditable], [role="dialog"], [role="menu"], [role="listbox"]',
        )
      ) {
        return
      }
      event.preventDefault()
      if (showLeftOut) {
        setShowLeftOut(false)
      } else if (nested) {
        setNested(null)
      } else {
        escapeRef.current()
      }
    }
    document.addEventListener('keydown', closeOnEscape)
    return () => document.removeEventListener('keydown', closeOnEscape)
  }, [nested, showLeftOut])

  const layout = useStoredLayout('estimate-program')
  const toolFocus = focus?.kind === 'tool' ? catalog.tools.get(focus.key) : undefined
  const tool =
    nested && current ? catalog.tools.get(current.toolKey) : !current ? toolFocus : undefined
  const toolKeys = new Set(
    catalog.operations
      .filter((op) => members.has(op.sourceKey) || current === op)
      .map((op) => op.toolKey),
  )
  const focusName =
    focus?.kind === 'feature'
      ? (reads.featureOf(focus.key)?.label ?? 'Feature')
      : focus?.kind === 'folder'
        ? catalog.byFolder.get(focus.key)?.name
        : toolFocus?.number === ''
          ? toolFocus.name
          : toolFocus?.number
  const focusMembers = catalog.operations.filter((op) => members.has(op.sourceKey))
  const position = focusMembers.findIndex((op) => op === current)
  const chip = focusName
    ? `${focusName} · ${position < 0 ? `${members.size} ops` : `${position + 1} of ${members.size}`}`
    : null
  useEffect(() => {
    const value = tab === 'operations' ? current?.sourceKey : current?.toolKey
    if (value) {
      left.current
        ?.querySelector(
          `[data-program-${tab === 'operations' ? 'operation' : 'tool'}="${CSS.escape(value)}"]`,
        )
        ?.scrollIntoView({ block: 'nearest' })
    }
  }, [current?.sourceKey, current?.toolKey, tab])
  // Once, as soon as its row is drawn, so the arrow keys carry on from what was clicked.
  const arrived = useRef(false)
  useEffect(() => {
    if (arriveAt === null || arrived.current) {
      return
    }
    const row = left.current?.querySelector<HTMLElement>(rowFor(arriveAt))
    if (row) {
      arrived.current = true
      row.focus()
      row.scrollIntoView({ block: 'nearest' })
    }
  })
  if (emptyReason) {
    return (
      <EmptyState
        title="No program available"
        description={emptyReason}
        action={
          <Button variant="secondary" onClick={back}>
            Back to estimate
          </Button>
        }
      />
    )
  }
  return (
    <div className="absolute inset-0">
      {/* This page stacks the timeline on the viewer's bar, so the bar is drawn tighter and lower. */}
      <div className="absolute inset-0 [&_.viewer-toolbar-button]:size-7.5 [&_.viewer-toolbar-stack]:pb-1">
        {viewer({ mode, partLook, toolLook })}
      </div>
      <header className="pointer-events-none absolute inset-x-0 top-0 z-10 flex flex-wrap items-start justify-between gap-2 p-5">
        <div>
          <h1 className="text-lg font-bold">{title} · Program</h1>
          <div className="text-xs text-gray-400">{dimensions}</div>
        </div>
        <div
          role="group"
          aria-label="Part paint"
          className="pointer-events-auto flex rounded-lg bg-gray-100 p-0.5 dark:bg-zinc-800"
        >
          {MODES.map(([key, label]) => (
            <button
              type="button"
              key={key}
              aria-pressed={mode === key}
              className={cn(
                'rounded-md px-2 py-1 text-xs focus-visible:outline-info',
                mode === key && 'bg-white shadow-sm dark:bg-zinc-700',
              )}
              onClick={() => setMode(key)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="pointer-events-auto flex items-center gap-2">{actions}</div>
      </header>
      <div className="pointer-events-none absolute inset-x-4 bottom-13.5 top-24 flex flex-col gap-2">
        <div className="relative min-h-0 flex-1">
          <Panels.Group orientation="horizontal" {...layout} className="size-full">
            <Panels.Panel id="program-list" defaultSize="25rem" minSize="16rem" maxSize="55%">
              <section
                className={cn(PANEL_STYLE, 'pointer-events-auto h-fit max-h-full')}
                ref={left}
              >
                <div
                  role="tablist"
                  tabIndex={-1}
                  aria-label="Program lists"
                  className="flex gap-2 border-b border-gray-100 px-2 dark:border-zinc-800"
                  onKeyDown={(event) => {
                    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                      event.preventDefault()
                      const next = tab === 'operations' ? 'tools' : 'operations'
                      setTab(next)
                      event.currentTarget
                        .querySelector<HTMLElement>(`[data-program-tab="${next}"]`)
                        ?.focus()
                    }
                  }}
                >
                  {(['operations', 'tools'] as const).map((key) => (
                    <button
                      type="button"
                      role="tab"
                      key={key}
                      data-program-tab={key}
                      tabIndex={tab === key ? 0 : -1}
                      aria-selected={tab === key}
                      className={cn(
                        'border-b-2 border-transparent px-1 py-2 text-xs font-semibold',
                        tab === key && 'border-info',
                      )}
                      onClick={() => setTab(key)}
                    >
                      {key === 'operations'
                        ? `Operations (${catalog.operations.length})`
                        : `Tools (${catalog.tools.size})`}
                    </button>
                  ))}
                </div>
                <MessageSlot id="program-messages" items={messages} className="px-2" />
                <div
                  role="tabpanel"
                  aria-label={tab === 'operations' ? 'Operations' : 'Tools'}
                  className="flex min-h-0 flex-col"
                >
                  {/* oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- moves between the rows with the arrow keys as they bubble up; the rows are what is focused */}
                  <div
                    hidden={tab !== 'operations'}
                    className="min-h-0 overflow-auto text-xs"
                    onKeyDown={onListKeyDown}
                  >
                    <div className="px-2 pt-1">
                      <button
                        type="button"
                        aria-pressed={showLeftOut}
                        disabled={!hasLeftOut}
                        className="flex w-full justify-between gap-2 rounded bg-gray-50 px-2 py-1 text-left focus-visible:outline-info aria-pressed:bg-info/20 disabled:text-gray-400 dark:bg-zinc-800 dark:aria-pressed:bg-info/20"
                        onClick={() => setShowLeftOut(!showLeftOut)}
                      >
                        <span>Not machined by Toolpath</span>
                        <span>
                          {reads.details?.results.counts.notMachined ?? (hasLeftOut ? '—' : 0)}
                        </span>
                      </button>
                    </div>
                    <details className="mx-2 my-1 rounded bg-gray-50 px-2 py-1 dark:bg-zinc-800">
                      <summary className="cursor-pointer">
                        Ignore <span className="float-right">{reads.ignored?.length ?? '—'}</span>
                      </summary>
                      {reads.ignored === null ? (
                        <p>Saved ignored faces unavailable</p>
                      ) : (
                        <p>{reads.ignored.length} ignored faces</p>
                      )}
                    </details>
                    {[...catalog.byFolder.values()].map((folder) => {
                      const highlighted = focus?.kind === 'folder' && focus.key === folder.key
                      const relevant = folder.operations.some((op) => members.has(op.sourceKey))
                      const open =
                        folder.key === current?.folder || (folds.get(folder.key) ?? relevant)
                      return (
                        <div key={folder.key}>
                          <div
                            className={cn(
                              'flex items-center gap-1 px-2 py-1',
                              highlighted && 'bg-info/15',
                            )}
                          >
                            <button
                              type="button"
                              aria-label={`${open ? 'Collapse' : 'Expand'} ${folder.name}`}
                              aria-expanded={open}
                              onClick={() => setFolds(new Map(folds).set(folder.key, !open))}
                            >
                              {open ? <CaretDownIcon /> : <CaretRightIcon />}
                            </button>
                            <button
                              type="button"
                              {...SELECTING_ROW}
                              data-program-folder={folder.key}
                              aria-pressed={highlighted}
                              className="flex min-w-0 flex-1 items-center gap-1 text-left font-semibold"
                              onClick={() => {
                                setShowLeftOut(false)
                                pickFocus({ kind: 'folder', key: folder.key })
                              }}
                            >
                              <span
                                className="size-2 shrink-0 rounded-full"
                                style={{ background: colorOf(folder.key) }}
                              />
                              <span className="truncate">{folder.name}</span>
                            </button>
                            {!open ? (
                              <DfmBadge
                                reasons={folder.operations.flatMap((op) =>
                                  rowReasons(entries.get(op.sourceKey) ?? [], units),
                                )}
                              />
                            ) : null}
                            <TotalTime
                              name={folder.name}
                              line={folder.line}
                              calculated={folder.seconds}
                              readOnly={readOnly}
                              change={editDuration}
                            />
                          </div>
                          {open
                            ? folder.operations.map((op) => (
                                <OperationRow
                                  key={op.sourceKey}
                                  op={op}
                                  current={op === current}
                                  lit={members.has(op.sourceKey)}
                                  toolNumber={catalog.tools.get(op.toolKey)?.number}
                                  entries={entries.get(op.sourceKey)}
                                  units={units}
                                  readOnly={readOnly}
                                  pick={pickOperation}
                                  changeDuration={editDuration}
                                />
                              ))
                            : null}
                        </div>
                      )
                    })}
                  </div>
                  <div
                    hidden={tab !== 'tools'}
                    className="min-h-0 [&:not([hidden])]:flex [&:not([hidden])]:flex-col"
                  >
                    <ProgramTools
                      tools={[...catalog.tools.values()]}
                      charged={charged}
                      selected={toolFocus?.key}
                      lit={toolKeys}
                      currency={currency}
                      readOnly={readOnly}
                      saving={saving}
                      pick={(key) => {
                        setShowLeftOut(false)
                        pickFocus({ kind: 'tool', key })
                      }}
                      add={charge}
                      reveal={reveal}
                    />
                  </div>
                </div>
                {tab === 'operations' ? (
                  <footer className="grid grid-cols-[1fr_auto] items-center gap-1 border-t border-gray-100 px-3 py-2 text-xs dark:border-zinc-800">
                    <span>
                      Cycle time <span className="text-gray-400">per part</span>
                    </span>
                    <strong className="justify-self-end">
                      <TotalTime
                        name="cycle time"
                        line={catalog.machining}
                        calculated={catalog.cycleSeconds}
                        readOnly={readOnly}
                        change={editDuration}
                      />
                    </strong>
                    <span>
                      Estimate{' '}
                      <span className="text-gray-400">
                        {pieces} · {money(each, currency)} each
                      </span>
                    </span>
                    <strong className="justify-self-end">{money(price, currency)}</strong>
                  </footer>
                ) : null}
              </section>
            </Panels.Panel>
            <Panels.Separator className="pointer-events-auto opacity-0 hover:opacity-100" />
            <Panels.Panel id="program-canvas" minSize="20%">
              <div className="absolute right-2 bottom-0 flex max-h-[90%] w-80 max-w-[53%]">
                {showLeftOut && hasLeftOut ? (
                  <section
                    aria-label="Not machined by Toolpath"
                    className={cn(PANEL_STYLE, 'pointer-events-auto w-full shadow-xl')}
                  >
                    <div className="flex items-center justify-between gap-2 border-b border-gray-100 px-3 py-2 dark:border-zinc-800">
                      <h2 className="truncate text-base font-bold text-gray-600 dark:text-zinc-50">
                        Not machined by Toolpath
                      </h2>
                      <IconButton
                        onClick={() => setShowLeftOut(false)}
                        aria-label="Close not machined"
                        variant="muted"
                        size="lg"
                      >
                        <XIcon aria-hidden />
                      </IconButton>
                    </div>
                    <div className="min-h-0 overflow-y-auto p-2 text-xs">{leftOut}</div>
                  </section>
                ) : tool ? (
                  <div className="pointer-events-auto flex min-h-0 w-full">
                    <ProgramToolSheet
                      tool={tool}
                      operation={current}
                      reads={reads}
                      onOperation={(key) => {
                        setNested(null)
                        pick(key)
                      }}
                      onBack={nested ? () => setNested(null) : undefined}
                      onClose={() => {
                        if (nested) {
                          setNested(null)
                        } else {
                          close()
                        }
                      }}
                    />
                  </div>
                ) : current ? (
                  <div className="pointer-events-auto flex min-h-0 w-full">
                    <OperationDetailsPanel
                      line={current.line}
                      toolpath={playback.toolpath}
                      onClose={close}
                      onTool={() => setNested(current.sourceKey)}
                      dfm={
                        <OperationFlags
                          reasons={rowReasons(entries.get(current.sourceKey) ?? [], units)}
                        />
                      }
                    />
                  </div>
                ) : null}
              </div>
            </Panels.Panel>
          </Panels.Group>
        </div>
        <div className="relative z-10">
          <div className="pointer-events-auto absolute bottom-[-2.875rem] flex w-fit items-center gap-1 rounded-lg bg-white p-1 shadow-sm dark:bg-zinc-900">
            <Tooltip tip={`Part: ${partLook}`}>
              <button
                type="button"
                aria-label={`Part look: ${partLook}`}
                onClick={() => setPartLook(nextLook(partLook))}
                className="p-1"
              >
                <CubeIcon />
              </button>
            </Tooltip>
            <Tooltip tip={`Tool: ${toolLook}`}>
              <button
                type="button"
                aria-label={`Tool look: ${toolLook}`}
                onClick={() => setToolLook(nextLook(toolLook))}
                className="p-1"
              >
                <WrenchIcon />
              </button>
            </Tooltip>
          </div>
          <ProgramTimeline
            playback={playback}
            operations={catalog.operations}
            current={current}
            members={members}
            cycle={catalog.cycleSeconds}
            label={chip}
            colorOf={colorOf}
            removal={removal}
            removalStatus={removalStatus}
            pick={pick}
            clearFocus={clearFocus}
            whole={whole}
            changeRemoval={changeRemoval}
          />
        </div>
      </div>
    </div>
  )
}
