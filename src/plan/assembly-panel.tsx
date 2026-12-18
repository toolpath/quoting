import { InfoIcon, StackIcon } from '@phosphor-icons/react'
import { Button, cn, Tooltip } from '@toolpath/ui'
import { useId, useState, type FC } from 'react'
import { formatDimensions } from '@toolpath/quoting/units'
import {
  assemblySignedOff,
  canRetry,
  PART_STAGE_LABELS,
  partMade,
  partMarked,
  piecesOf,
} from '@toolpath/quoting'
import { retryPart, type PartSummary } from '../api'
import { useAnnounce } from '../common/announcer'
import { ORDER, type SlotItem } from '../common/message-slot'
import { useUnits } from '../common/units-context'
import { AssemblyDefaults } from './assembly-defaults'
import { GLASS, Row } from './folder-details'
import { useAskUnsend } from './update-plan'
import { createDraftStore, useApplying, useDraftStore } from './part-drafts'
import { applyHeldPlans, applyKeptAssembly } from './use-plan-draft'
import { blockedWords } from '../quotes/quote-status'
import { measureOffered } from '../quotes/stock-size'
import { TRY_AGAIN_TIP, unmadeLabel } from '../quotes/part-state-view'

/*
  A split assembly's panel in assembly mode, the right column: its file, its stage, approval and
  quantity, read here and changed where they always are (the lanes, the status menu, the Estimate
  page), and its parts marked with their counts — edited on the Estimate page. Its parts Toolpath
  refused are tried again from here, each as its own Try again would, and in Plan Part the edits
  its parts hold are applied from here, in its one Apply. What either leaves to say is the page's
  messages' (`onSaid`), at the head of the tree.
*/

/** Assembly mode's messages (`MessageSlot`), at the head of the tree. */
export const ASSEMBLY_MESSAGES = 'assembly-messages'

const COUNTS_TIP = 'Counts are set on the Estimate page'

/**
 * The parts Try again (N parts) sends again: those made that Toolpath refused, and one counted 0 that
 * a part made waits on to be measured (`measureOffered`), whose analysis alone is sent.
 */
export const partsToRetry = (parts: ReadonlyArray<PartSummary>): Array<PartSummary> =>
  parts.filter((part) => (partMade(part) && canRetry(part.state)) || measureOffered(part, parts))

/** How one part's Try again went: sent again, or why not. */
export interface RetryOutcome {
  partId: string
  name: string
  /** Why it was not sent again; null where it was. */
  error: string | null
}

/**
 * Try each part again in turn, through its own Try again (`retryPart`): one billed request at a
 * time, each refusal its part's, none stopping the rest.
 */
export const retryEach = async (
  parts: ReadonlyArray<PartSummary>,
  retry: (partId: string) => Promise<unknown> = retryPart,
): Promise<Array<RetryOutcome>> => {
  const outcomes: Array<RetryOutcome> = []
  for (const { id, name } of parts) {
    try {
      await retry(id)
      outcomes.push({ partId: id, name, error: null })
    } catch (err) {
      outcomes.push({
        partId: id,
        name,
        error: err instanceof Error ? err.message : 'Toolpath could not take the request.',
      })
    }
  }
  return outcomes
}

const partsWord = (count: number) => `${count} ${count === 1 ? 'part' : 'parts'}`

/**
 * What the panel's Apply or Try again leaves to say among the page's messages, and whether it
 * still holds of the assembly's parts as the quote is read again: said until it does not.
 */
export interface Said extends SlotItem {
  holds: (parts: ReadonlyArray<PartSummary>) => boolean
}

/** Whether part `partId` is still as it was (`state`, as JSON), and still made. */
const stillAsIt =
  (partId: string, state: string | undefined) => (parts: ReadonlyArray<PartSummary>) =>
    parts.some(
      (part) => part.id === partId && partMade(part) && JSON.stringify(part.state) === state,
    )

/** Whether the assembly is still in Plan Part, where its edits are applied. */
const inPlanPart = (parts: ReadonlyArray<PartSummary>) => parts[0]?.stage === 'setup'

/**
 * In Plan Part, Apply for the edits the assembly's parts hold — in their live drafts, in the Plan
 * page's shell (`applyHeldPlans`), else kept in the browser (`applyKeptAssembly`) — all in the
 * assembly's one Apply, the unsend question asked once. Applied, the quote is read again for its
 * new stage, said to screen readers — or, where another part's state kept it in Plan Part, that is
 * said in the page's messages (`onSaid`), with what any part held back; refused, why, and the part
 * it names is `onRefused`. One Apply at a time among the assembly's parts: while a part's own is on
 * its way, this waits, and it them.
 */
const ApplyHeld: FC<{
  parts: ReadonlyArray<PartSummary>
  /** How many parts hold edits. */
  held: number
  onChanged: () => void
  onRefused: (refused: { partId: string; reason: string } | null) => void
  /** What the last Apply leaves to say, among the page's messages; none as the next one goes. */
  onSaid: (said: ReadonlyArray<Said>) => void
  /** The page's messages, which Apply points at while they say why it was refused. */
  messagesId: string
}> = ({ parts, held, onChanged, onRefused, onSaid, messagesId }) => {
  const askUnsend = useAskUnsend('edit')
  const announce = useAnnounce()
  const drafts = useDraftStore()
  // With no shell, a lock of its own: nothing else applies here.
  const [own] = useState(createDraftStore)
  const applyingAny = useApplying(drafts ?? own)
  const [busy, setBusy] = useState(false)
  const [refused, setRefused] = useState(false)
  const lead = parts[0]
  if (!lead || held === 0) {
    return null
  }
  const apply = async () => {
    const lock = (drafts ?? own).applyLock
    if (!lock.claim()) {
      return
    }
    setBusy(true)
    setRefused(false)
    onSaid([])
    onRefused(null)
    try {
      const ask = () => askUnsend('assembly')
      const result = drafts
        ? await applyHeldPlans(lead.assemblyId, () => drafts.heldPlans(null), ask)
        : await applyKeptAssembly(lead.assemblyId, parts, ask)
      if (result?.kind === 'applied') {
        const { blocked } = result
        // Until it changes: the part kept the assembly where it is by its state.
        const blocking = blocked && parts.find((part) => part.id === blocked.partId)
        onSaid([
          ...(blocked
            ? [
                {
                  id: 'assembly-stayed',
                  variant: 'warning' as const,
                  order: ORDER.partialSuccess,
                  text: blockedWords(blocked),
                  holds: stillAsIt(
                    blocked.partId,
                    blocking ? JSON.stringify(blocking.state) : undefined,
                  ),
                },
              ]
            : []),
          ...(result.notes ?? []).map((note, index) => ({
            id: `held-back-${index}`,
            variant: 'info' as const,
            order: ORDER.partialSuccess,
            text: note,
            holds: inPlanPart,
          })),
        ])
        if (result.stage === 'review') {
          announce(`Moved to ${PART_STAGE_LABELS.review}`)
        }
      } else if (result?.kind === 'refused') {
        setRefused(true)
        onSaid([
          {
            id: 'apply-refused',
            variant: 'danger',
            order: ORDER.actionError,
            text: result.reason,
            holds: inPlanPart,
          },
        ])
        if (result.partId) {
          onRefused({ partId: result.partId, reason: result.reason })
        }
      }
    } finally {
      lock.release()
      setBusy(false)
      onChanged()
    }
  }
  return (
    <section className="border-t border-gray-100 p-3 dark:border-zinc-800">
      <Button
        variant="success"
        size="sm"
        disabled={busy || applyingAny}
        aria-describedby={refused ? messagesId : undefined}
        onClick={() => void apply()}
      >
        {busy || applyingAny ? 'Applying…' : 'Apply'}
      </Button>
    </section>
  )
}

export const AssemblyPanel: FC<{
  /** The assembly's parts, in list order. */
  parts: ReadonlyArray<PartSummary>
  locked: boolean
  /** Re-read the quote: parts were sent again, or their edits applied. */
  onChanged: () => void
  /** The parts holding plan edits not yet applied. */
  held?: ReadonlySet<string>
  /** An Apply refused for a part, or put right: its row marked in the tree. */
  onRefused?: (refused: { partId: string; reason: string } | null) => void
  /**
   * What its Apply or Try again leaves to say, among the page's messages, by which said it: each
   * says nothing more as it goes again.
   */
  onSaid?: (from: 'apply' | 'retry', said: ReadonlyArray<Said>) => void
  /** The page's messages, which an action that failed points at. */
  messagesId?: string
  /** Whether the messages still say which parts Try again could not send: it points at them. */
  retrySaid?: boolean
}> = ({
  parts,
  locked,
  onChanged,
  held,
  onRefused = () => undefined,
  onSaid = () => undefined,
  messagesId = ASSEMBLY_MESSAGES,
  retrySaid = false,
}) => {
  const { units } = useUnits()
  const heading = useId()
  const [busy, setBusy] = useState(false)
  /**
   * The parts sent again, each with its state as it was: Try again waits while any still reads so,
   * until the quote read again says where it went — never sent twice meanwhile (billed).
   */
  const [sent, setSent] = useState<ReadonlyMap<string, string>>(new Map())
  // A part read again anywhere else than it was sent from is waited on no more: a later refusal is new.
  // Let go while rendering, as the parts are read again.
  const [sentOf, setSentOf] = useState(parts)
  if (sentOf !== parts) {
    setSentOf(parts)
    const still = [...sent].filter(([id, state]) =>
      parts.some((part) => part.id === id && JSON.stringify(part.state) === state),
    )
    if (still.length !== sent.size) {
      setSent(new Map(still))
    }
  }
  const lead = parts[0]
  if (!lead) {
    return null
  }
  const marked = parts.filter(partMarked)
  const notQuoted = lead.assemblyBodiesUnmarked
  const failed = partsToRetry(parts)
  const waiting = failed.some((part) => sent.get(part.id) === JSON.stringify(part.state))
  const tryAgain = async () => {
    setBusy(true)
    onSaid('retry', [])
    try {
      const tried = await retryEach(failed)
      // What went is seen on its row; what did not is said, each part with why, while it is still
      // to send as it was: sent since, or refused anew, the words are not this refusal's.
      onSaid(
        'retry',
        tried.flatMap((outcome) => {
          const was = failed.find((part) => part.id === outcome.partId)
          return outcome.error && was
            ? [
                {
                  id: `retry-${outcome.partId}`,
                  variant: 'warning' as const,
                  order: ORDER.partialSuccess,
                  text: `${outcome.name}: ${outcome.error}`,
                  holds: (now: ReadonlyArray<PartSummary>) =>
                    partsToRetry(now).some(
                      (part) =>
                        part.id === was.id &&
                        JSON.stringify(part.state) === JSON.stringify(was.state),
                    ),
                },
              ]
            : []
        }),
      )
      setSent(
        new Map(
          failed
            .filter((part) => tried.some((each) => each.partId === part.id && !each.error))
            .map((part) => [part.id, JSON.stringify(part.state)]),
        ),
      )
    } finally {
      setBusy(false)
      onChanged()
    }
  }
  return (
    <aside aria-label={`${lead.assemblyName} details`} className={GLASS}>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <header className="flex items-start gap-2 p-3">
          <StackIcon
            weight="duotone"
            className="mt-0.5 size-5 shrink-0 text-gray dark:text-zinc-300"
            aria-hidden
          />
          <h2 className="min-w-0 flex-1 truncate text-base font-bold text-gray-600 dark:text-zinc-50">
            {lead.assemblyName}
          </h2>
        </header>
        <dl className="px-3 pb-3 text-sm">
          {lead.sourceFilename ? (
            <Row label="File">
              <span className="block max-w-48 truncate">{lead.sourceFilename}</span>
            </Row>
          ) : null}
          <Row label="Stage">{PART_STAGE_LABELS[lead.stage]}</Row>
          <Row label="Approval">{assemblySignedOff(parts) ? 'Approved' : 'Not approved'}</Row>
          <Row label="Quantity">{lead.assemblyQuantity}</Row>
        </dl>
        <AssemblyDefaults
          assemblyId={lead.assemblyId}
          defaults={lead.assemblyDefaults}
          locked={locked}
          onChanged={onChanged}
        />
        {notQuoted > 0 && marked.length > 0 ? (
          <p className="px-3 pb-3 text-xs text-gray-300 dark:text-zinc-400">
            Bodies not quoted are left off: it can be approved without them.
          </p>
        ) : null}
        <section
          aria-labelledby={heading}
          className="border-t border-gray-100 p-3 dark:border-zinc-800"
        >
          <h3
            id={heading}
            className="flex items-center gap-1 text-xs font-semibold uppercase tracking-wide text-gray dark:text-zinc-300"
          >
            Parts
            <Tooltip tip={COUNTS_TIP}>
              <InfoIcon role="img" aria-label={COUNTS_TIP} className="size-4 shrink-0" />
            </Tooltip>
          </h3>
          <ul className="mt-1 flex flex-col text-sm">
            {marked.map((part) => {
              const made = partMade(part)
              const pieces = piecesOf(part.assemblyQuantity, part)
              return (
                <li
                  key={part.id}
                  data-part-id={part.id}
                  className="flex items-baseline justify-between gap-3 py-1"
                >
                  <span className="min-w-0">
                    <span
                      className={cn(
                        'block truncate',
                        made
                          ? 'text-gray-600 dark:text-zinc-100'
                          : 'text-gray-300 dark:text-zinc-500',
                      )}
                    >
                      {part.name}
                    </span>
                    {part.sizeMm ? (
                      <span className="block truncate text-xs text-gray-300 dark:text-zinc-400">
                        {formatDimensions(part.sizeMm, units)}
                      </span>
                    ) : null}
                  </span>
                  <span className="shrink-0 text-right tabular-nums">
                    {made ? (
                      <>
                        <span className="block font-medium text-gray-600 dark:text-zinc-100">
                          {`×${part.count}`}
                        </span>
                        <span className="block text-xs text-gray-300 dark:text-zinc-400">
                          {`${pieces} ${pieces === 1 ? 'piece' : 'pieces'}`}
                        </span>
                      </>
                    ) : (
                      <span className="text-gray-300 dark:text-zinc-500">{unmadeLabel(part)}</span>
                    )}
                  </span>
                </li>
              )
            })}
          </ul>
          {/* No part marked, and the bodies not quoted, are the tree's to say: it marks them. */}
        </section>
        {lead.stage === 'setup' && !locked ? (
          <ApplyHeld
            parts={marked}
            held={held?.size ?? 0}
            onChanged={onChanged}
            onRefused={onRefused}
            onSaid={(said) => onSaid('apply', said)}
            messagesId={messagesId}
          />
        ) : null}
        {/* Toolpath refused some of its parts: each sent again, as its own Try again would. */}
        {failed.length > 0 && !locked ? (
          <section className="border-t border-gray-100 p-3 dark:border-zinc-800">
            <Tooltip tip={TRY_AGAIN_TIP}>
              <Button
                variant="secondary"
                size="sm"
                disabled={busy || waiting}
                aria-busy={busy || undefined}
                aria-describedby={retrySaid ? messagesId : undefined}
                onClick={() => void tryAgain()}
              >
                {busy ? 'Trying again…' : `Try again (${partsWord(failed.length)})`}
              </Button>
            </Tooltip>
          </section>
        ) : null}
      </div>
    </aside>
  )
}
