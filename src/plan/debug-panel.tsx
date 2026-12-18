import { BugIcon, CaretDownIcon, CaretUpIcon, CopyIcon } from '@phosphor-icons/react'
import { IconButton, Tooltip } from '@toolpath/ui'
import { useEffect, useState, type FC } from 'react'
import { useSearchParams } from 'react-router'
import { fetchPartDebug, type PartSummary } from '../api'
import { storageOf } from '../common/storage'
import { debugSnapshot, type DebugSnapshot, type PlanUiState } from './plan-debug'

const STORAGE_KEY = 'toolpath.debugPanel'
/** How often the server's facts are read again while the panel is up. */
const REFRESH_MS = 5000

const readExpanded = (): boolean => {
  try {
    return storageOf()?.getItem(STORAGE_KEY) === 'expanded'
  } catch (_error) {
    // Private mode, or storage cleared: collapsed, as a first visit.
    return false
  }
}

const writeExpanded = (expanded: boolean) => {
  try {
    storageOf()?.setItem(STORAGE_KEY, expanded ? 'expanded' : 'collapsed')
  } catch (_error) {
    // Storage full or unavailable: the panel still opens; it starts collapsed next time.
  }
}

/**
 * The Plan page's debug panel, up only with `?debug=true` in the address: the part as the quote
 * reads it, the server's facts (`fetchPartDebug`: fingerprints, run, baseline, draft, jobs — read
 * again on every change to the part and every five seconds) and the page's whole selection state,
 * as one JSON object with a button to copy it. Hovers over the lower left, above the status bar
 * and the viewer; a "Debug" pill until its header expands it, which is remembered.
 */
export const DebugPanel: FC<{ part: PartSummary; ui: PlanUiState }> = ({ part, ui }) => {
  const [params] = useSearchParams()
  return params.get('debug') === 'true' ? <DebugCard part={part} ui={ui} /> : null
}

/** The clipboard, missing outside a secure context (a page served over plain HTTP). */
const clipboard = (): Clipboard | undefined => navigator.clipboard

const DebugCard: FC<{ part: PartSummary; ui: PlanUiState }> = ({ part, ui }) => {
  const [expanded, setExpanded] = useState(readExpanded)
  const [server, setServer] = useState<DebugSnapshot['server']>(null)
  // Read again as the part changes — every event re-reads the quote, so a new summary comes in —
  // and on an interval meanwhile, since the stamps move without a summary changing.
  useEffect(() => {
    let cancelled = false
    const read = () => {
      void fetchPartDebug(part.id)
        .then((facts) => !cancelled && setServer(facts))
        .catch(
          (err: unknown) =>
            !cancelled &&
            setServer({ error: err instanceof Error ? err.message : 'Could not read.' }),
        )
    }
    read()
    const timer = setInterval(read, REFRESH_MS)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [part])
  const snapshot = debugSnapshot(part, server, ui)
  const toggle = () => {
    setExpanded((was) => {
      writeExpanded(!was)
      return !was
    })
  }
  return (
    <aside
      aria-label="Debug"
      className="pointer-events-auto absolute bottom-14 left-4 z-40 flex max-h-[60vh] w-[28rem] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-lg border border-gray-200 bg-white/95 font-mono text-2xs text-gray-600 shadow-lg backdrop-blur-md dark:border-zinc-700 dark:bg-zinc-900/95 dark:text-zinc-200"
    >
      <header className="flex shrink-0 items-center gap-1 pl-2 pr-1">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={toggle}
          className="flex flex-1 items-center gap-1.5 py-1.5 text-left font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75"
        >
          <BugIcon weight="fill" className="size-3.5 shrink-0 text-info" aria-hidden />
          Debug
          {expanded ? (
            <CaretDownIcon className="size-3 shrink-0" aria-hidden />
          ) : (
            <CaretUpIcon className="size-3 shrink-0" aria-hidden />
          )}
        </button>
        {expanded ? (
          <Tooltip tip="Copy as JSON">
            <IconButton
              variant="muted"
              size="sm"
              aria-label="Copy as JSON"
              onClick={() => void clipboard()?.writeText(JSON.stringify(snapshot, null, 2))}
            >
              <CopyIcon />
            </IconButton>
          </Tooltip>
        ) : null}
      </header>
      {expanded ? (
        <pre className="min-h-0 flex-1 overflow-auto whitespace-pre border-t border-gray-100 p-2 dark:border-zinc-800">
          {JSON.stringify(snapshot, null, 1)}
        </pre>
      ) : null}
    </aside>
  )
}
