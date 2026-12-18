import { StackIcon } from '@phosphor-icons/react'
import { cn, QuantityInput } from '@toolpath/ui'
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FC,
  type MouseEvent,
} from 'react'
import { Link, useNavigate } from 'react-router'
import { MAX_ASSEMBLY_COUNT, partMade, UNMARKED_COUNTED } from '@toolpath/quoting'
import { setAssemblyQuantity, setPartCount, type PartSummary } from '../api'
import { ActionsBar } from '../common/actions-bar'
import { money } from '../common/currencies'
import { MessageSlot, ORDER, type SlotItem } from '../common/message-slot'
import { tourAnchor, useOfferTour, type PageTourStep } from '../common/tours'
import { withUnsendRetry } from '../common/with-confirm-retry'
import { loadPartEstimate, type LoadedEstimate } from '../estimate/load-estimate'
import { useAskUnsend, useStageOptions } from '../plan/update-plan'
import { assemblyEstimate, countEditRefusal } from './assembly-estimate'
import { assemblyNote } from './assembly-rows'
import { estimateActions } from './estimate-actions'
import { unmadeLabel, viewOf } from './part-state-view'
import { pricedPartOf } from './quote-presentation'
import { moveAssembly } from './quote-status'
import { stockSizeNote } from './stock-size-note'

/** How long a typed or stepped number is left before it is saved: a count asks before unsending. */
export const COMMIT_DELAY = 600

/** Each number's way to be saved now, by its box's id: what the page waits on before it moves. */
type Settles = Map<string, () => Promise<boolean>>

/**
 * A number edited in place, at most `MAX_ASSEMBLY_COUNT` (a quantity or a count, as the server
 * takes them), saved a moment after the last change rather than on every step. Saved through
 * `onCommit`, which answers whether it took: where it did not — refused, declined, failed — the box
 * goes back to the number as it stands. It gives the page its `settle` (`settles`): the
 * number waiting for its pause saved at once, after any already on its way — and on unmount.
 */
const DraftNumber: FC<{
  id: string
  label: string
  value: number
  min: number
  disabled: boolean
  onCommit: (value: number) => Promise<boolean>
  settles: Settles
}> = ({ id, label, value, min, disabled, onCommit, settles }) => {
  const [draft, setDraft] = useState(value)
  const commit = useRef(onCommit)
  /** The number on screen and the one saved, as a late save or `settle` reads them. */
  const drafted = useRef(value)
  const held = useRef(value)
  /** The number last saved, until the page reads it back: not saved twice meanwhile. */
  const sent = useRef<number | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  /** The save on its way, if one is: `settle` waits for it. */
  const inFlight = useRef<Promise<boolean> | null>(null)
  useEffect(() => {
    commit.current = onCommit
  })
  // A new value read back replaces the draft in this render; the refs follow once it is committed.
  const [readBack, setReadBack] = useState(value)
  if (readBack !== value) {
    setReadBack(value)
    setDraft(value)
  }
  useEffect(() => {
    drafted.current = value
    held.current = value
    sent.current = null
  }, [value])
  const edit = (next: number) => {
    drafted.current = next
    setDraft(next)
  }

  const send = useCallback((next: number): Promise<boolean> => {
    sent.current = next
    const going = commit.current(next).then((took) => {
      if (!took) {
        sent.current = null
        drafted.current = held.current
        setDraft(held.current)
      }
      return took
    })
    inFlight.current = going
    void going.finally(() => {
      if (inFlight.current === going) {
        inFlight.current = null
      }
    })
    return going
  }, [])

  useEffect(() => {
    if (draft === value || draft === sent.current) {
      return
    }
    timer.current = setTimeout(() => void send(draft), COMMIT_DELAY)
    return () => clearTimeout(timer.current)
  }, [draft, value, send])

  /** Saved now: true once it is, or when nothing was waiting; false if it was not taken. */
  const settle = useCallback(async (): Promise<boolean> => {
    clearTimeout(timer.current)
    const earlier = inFlight.current ? await inFlight.current : true
    const next = drafted.current
    if (next === held.current || next === sent.current) {
      return earlier
    }
    return (await send(next)) && earlier
  }, [send])

  useEffect(() => {
    settles.set(id, settle)
    return () => {
      settles.delete(id)
      // Leaving the page must not drop the last moment's edit.
      void settle()
    }
  }, [id, settle, settles])

  return (
    <>
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <QuantityInput
        id={id}
        value={draft}
        onValueChange={edit}
        min={min}
        max={MAX_ASSEMBLY_COUNT}
        disabled={disabled}
        className="w-24"
      />
    </>
  )
}

/** Each part made, as read for pricing: its estimate, or why it could not be read. */
type Read = LoadedEstimate | { error: string }
type Reads = ReadonlyMap<string, Read>

/**
 * What a part's estimate is read from, as the quote says it: read again only where this moves (or
 * the pricing does). Its count and the assembly's quantity are not among it: those re-price in hand.
 */
const readKeyOf = (part: PartSummary): string =>
  JSON.stringify([
    partMade(part),
    part.state,
    part.estimate,
    part.materialId,
    part.machineProfileId,
    part.stockVersion,
    part.sizeMm,
  ])

/**
 * The assembly Estimate page's tour: its quantity, a part's way to its own estimate, and the
 * counts that decide which parts are made.
 */
const ASSEMBLY_ESTIMATE_TOUR: ReadonlyArray<PageTourStep> = [
  {
    id: 'quantity',
    anchor: tourAnchor('assembly-quantity'),
    title: 'Quantity',
    body: 'How many assemblies to make. Each part’s Pieces are this times its count.',
    side: 'bottom',
  },
  {
    id: 'part',
    anchor: tourAnchor('assembly-part'),
    title: 'Part',
    body: 'Open a part that is made to edit its estimate lines, until the assembly is in Quote; its Each and Total here follow.',
    side: 'bottom',
  },
  {
    id: 'counts',
    anchor: tourAnchor('assembly-counts'),
    title: 'Count per assembly',
    body: '0 means the part is not made: not priced, ordered or on the documents. The last part made can’t be 0; No quote leaves the assembly out.',
    side: 'bottom',
    docs: 'estimate#assembly',
  },
]

/**
 * A split assembly's own Estimate page: how many assemblies are quoted, each part's count per
 * assembly — edited here and only here — with the pieces that makes and what each part comes to,
 * and the assembly's price. A part counted 0 is not made: no figures. A part's lines are on its
 * own estimate (`?part=`), opened from its name.
 *
 * Counts are edited in Estimate and in Quote, where a count keeps the approval (but for a part not
 * made counted again); the quantity, as the rest of the estimate, in Estimate alone. Edits waiting
 * for their pause are saved before Confirm, Back, a part's link or leaving the page.
 *
 * The figures are the documents': each part made priced at its pieces (`pricedPartOf`) and rolled
 * up by `assemblyPrice`. A count or quantity saved re-reads the quote (`onChanged`), and the parts
 * are priced again from what it says: each part's estimate read again only where it could have
 * changed, or the pricing has (`pricingVersion`).
 */
export const AssemblyEstimatePage: FC<{
  /** The assembly's parts, in list order. */
  parts: ReadonlyArray<PartSummary>
  /** A part's own estimate, for its name's link. */
  partHref: (part: PartSummary) => string
  /** The assembly's Plan page, where a body of its file not quoted is linked to. */
  planHref?: string
  locked: boolean
  /** Bumped when what the parts are priced with may have changed: the quote's estimate profile. */
  pricingVersion: number
  onChanged: () => void
}> = ({ parts, partHref, planHref, locked, pricingVersion, onChanged }) => {
  const askUnsend = useAskUnsend('count')
  const askUnsendMade = useAskUnsend('countMade')
  const stageOptions = useStageOptions()
  const navigate = useNavigate()
  const [reads, setReads] = useState<Reads>(new Map())
  const [error, setError] = useState<string | null>(null)
  /** The last write that failed, said in the page's messages: Back and Confirm point at it. */
  const errorId = useId()
  const [busy, setBusy] = useState(false)
  const settles = useRef<Settles>(new Map()).current
  const lead = parts.find(partMade) ?? parts[0]
  useOfferTour('assembly-estimate', ASSEMBLY_ESTIMATE_TOUR, lead !== undefined)

  // What each part was last read from, and the pricing it was read at.
  const readFrom = useRef(new Map<string, string>())
  const readAt = useRef(pricingVersion)
  const readKey = parts.map((part) => `${part.id}:${readKeyOf(part)}`).join('\n')
  useEffect(() => {
    let cancelled = false
    const repriced = readAt.current !== pricingVersion
    const made = parts.filter(partMade)
    const due = made.filter((part) => repriced || readFrom.current.get(part.id) !== readKeyOf(part))
    void Promise.all(
      due.map(async (part): Promise<[string, Read]> => {
        try {
          return [part.id, await loadPartEstimate(part.id)]
        } catch (err) {
          return [part.id, { error: err instanceof Error ? err.message : 'Could not read it.' }]
        }
      }),
    ).then((entries) => {
      if (cancelled) {
        return
      }
      readAt.current = pricingVersion
      due.forEach((part) => readFrom.current.set(part.id, readKeyOf(part)))
      setReads((current) => {
        const next = new Map([...current, ...entries])
        // A part no longer made, or gone, keeps no figures.
        for (const id of next.keys()) {
          if (!made.some((part) => part.id === id)) {
            next.delete(id)
            readFrom.current.delete(id)
          }
        }
        return next
      })
    })
    return () => {
      cancelled = true
    }
    // `parts` is read through `readKey`, which is everything the reads take from it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readKey, pricingVersion])

  const { rows, price, priced, made } = useMemo(() => {
    const lines = new Map(
      parts.flatMap((part) => {
        const read = reads.get(part.id)
        return read && !('error' in read) ? [[part.id, pricedPartOf(part, read)] as const] : []
      }),
    )
    return assemblyEstimate(parts, lines)
  }, [parts, reads])

  /** Every count and quantity waiting for its pause, saved now: false if any was not taken. */
  const settle = async (): Promise<boolean> =>
    (await Promise.all([...settles.values()].map((each) => each()))).every(Boolean)

  if (!lead) {
    return null
  }
  const currency =
    Array.from(reads.values()).find((read): read is LoadedEstimate => !('error' in read))?.settings
      .currency ?? 'USD'
  const readOnly = locked || lead.stage !== 'estimate'
  // A count keeps the approval, so it is edited in Quote too.
  const countsReadOnly = locked || (lead.stage !== 'estimate' && lead.stage !== 'quote')
  const stale = parts.some((part) => partMade(part) && viewOf(part.state).estimate === 'stale')
  /**
   * Every part made has its times. One whose material waits on its stock body's size
   * (`stockSizePending`) is not priced, but Confirm is left to the server, which says why it refuses.
   */
  const timed =
    price !== null ||
    (made > 0 && rows.every((row) => !row.made || row.line !== null || row.part.stockSizePending))

  /**
   * Run a write, and read the quote again unless nothing was asked of the server (said no to
   * unsending); a failure is said here. Answers whether it went through.
   */
  const write = async (what: () => Promise<boolean>, fallback: string): Promise<boolean> => {
    setError(null)
    try {
      const took = await what()
      if (took) {
        onChanged()
      }
      return took
    } catch (err) {
      setError(err instanceof Error ? err.message : fallback)
      onChanged()
      return false
    }
  }

  const saveQuantity = (quantity: number) =>
    write(async () => {
      await setAssemblyQuantity(lead.assemblyId, quantity)
      return true
    }, 'Could not save the quantity.')

  /**
   * A count, refused at once where the server would refuse it; asked first on a sent quote, in
   * words for a part made again where it was counted 0 — which takes the approval back.
   */
  const saveCount = async (part: PartSummary, count: number) => {
    const refused = countEditRefusal(parts, part.id, count)
    if (refused) {
      setError(refused)
      return false
    }
    const ask = part.count === 0 && count > 0 ? askUnsendMade : askUnsend
    // Saved answers nothing, as declining does: `true` tells the two apart.
    return write(
      async () =>
        (await withUnsendRetry(async (unsend) => {
          await setPartCount(part.id, count, { unsend })
          return true
        }, ask)) === true,
      'Could not save the count.',
    )
  }

  /** Move the assembly once its edits are saved: what it approves is what is on screen. */
  const move = async (to: 'review' | 'quote') => {
    setBusy(true)
    if (await settle()) {
      await write(async () => {
        await moveAssembly({ lead, parts }, to, stageOptions(lead.id, 'assembly'))
        return true
      }, 'Could not move the assembly.')
    } else {
      setError((said) => said ?? 'The counts could not be saved, so the assembly was not moved.')
    }
    setBusy(false)
  }

  /** A part's link, followed once the edits are saved; opened elsewhere, as a link is. */
  const openPart = (event: MouseEvent<HTMLAnchorElement>, href: string) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return
    }
    event.preventDefault()
    void settle().then((saved) => {
      if (saved) {
        void navigate(href)
      }
    })
  }

  const bodies = lead.assemblyBodiesUnmarked
  /*
    The page's messages, above its table: a write that failed, the file's bodies not quoted — the
    assembly is approved all the same, a body not quoted being no part of it — and each part made
    whose material waits on its stock body's size.
  */
  const messages: Array<SlotItem> = [
    ...(error
      ? [
          {
            id: 'request',
            variant: 'danger' as const,
            order: ORDER.actionError,
            text: <span id={errorId}>{error}</span>,
          },
        ]
      : []),
    ...(bodies > 0
      ? [
          {
            id: 'bodies-not-quoted',
            variant: 'info' as const,
            order: ORDER.other,
            text: (
              <span data-bodies-not-quoted>
                {`${bodies} ${bodies === 1 ? 'body' : 'bodies'} of the file not quoted: the assembly can be confirmed without ${bodies === 1 ? 'it' : 'them'}`}
              </span>
            ),
            // Its Plan page is where they are marked, on a revision still open.
            action:
              planHref && !locked ? (
                <Link
                  to={planHref}
                  className="whitespace-nowrap font-medium underline underline-offset-2 hover:text-gray focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75"
                >
                  Open plan
                </Link>
              ) : undefined,
          },
        ]
      : []),
    ...parts
      .map((part) => (partMade(part) ? stockSizeNote({ part, parts, partHref, planHref }) : null))
      .filter((item) => item !== null),
  ]

  return (
    <div className="absolute inset-0 overflow-y-auto">
      <div className="mx-auto w-full max-w-5xl px-6 py-6">
        <div className="mb-4 flex items-start justify-between gap-4">
          <div className="flex min-w-0 items-start gap-2">
            <StackIcon
              weight="duotone"
              className="mt-1 size-5 shrink-0 text-gray dark:text-zinc-300"
              aria-hidden
            />
            <div className="min-w-0">
              <h1 className="truncate text-lg font-bold text-gray-600 dark:text-zinc-50">
                {lead.assemblyName}
              </h1>
              <p className="text-xs text-gray-300 dark:text-zinc-400">
                {assemblyNote(parts)} · Open a part for its estimate lines
              </p>
            </div>
          </div>
          {/* The assembly's own way back and on: Confirm approves it whole (`moveForAssembly`). */}
          <ActionsBar
            actions={estimateActions(
              {
                stage: lead.stage,
                locked,
                hasTimes: timed,
                stale,
                busy,
                subject: 'assembly',
                describedBy: error ? errorId : undefined,
              },
              {
                export: () => undefined,
                back: () => void move('review'),
                confirm: () => void move('quote'),
              },
            ).filter((action) => action.key !== 'export')}
          />
        </div>

        <MessageSlot id="assembly-estimate-messages" items={messages} className="mb-3" />

        <div className="overflow-hidden rounded-xl border border-gray-100 bg-white text-sm dark:border-zinc-800 dark:bg-zinc-900">
          <div className="flex items-center justify-between gap-4 border-b border-gray-100 px-4 py-3 dark:border-zinc-800">
            <span data-tour="assembly-quantity" className="text-gray dark:text-zinc-300">
              Quantity
            </span>
            <span className="flex items-center gap-2">
              <DraftNumber
                id="assembly-quantity"
                label="Assemblies quoted"
                value={lead.assemblyQuantity}
                min={1}
                disabled={readOnly}
                onCommit={saveQuantity}
                settles={settles}
              />
              <span className="text-xs text-gray-300 dark:text-zinc-400">
                {lead.assemblyQuantity === 1 ? 'assembly' : 'assemblies'}
              </span>
            </span>
          </div>
          <table className="w-full">
            <thead>
              <tr className="text-left text-xs text-gray-300 dark:text-zinc-400">
                <th scope="col" data-tour="assembly-part" className="px-4 py-2 font-medium">
                  Part
                </th>
                <th scope="col" data-tour="assembly-counts" className="px-4 py-2 font-medium">
                  Count per assembly
                </th>
                <th scope="col" className="px-4 py-2 text-right font-medium">
                  Pieces
                </th>
                <th scope="col" className="px-4 py-2 text-right font-medium">
                  Each
                </th>
                <th scope="col" className="px-4 py-2 text-right font-medium">
                  Total
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ part, made: isMade, pieces, fileSays, line }) => {
                const read = reads.get(part.id)
                const unpriced = !isMade
                  ? unmadeLabel(part)
                  : read && 'error' in read
                    ? read.error
                    : read && !line
                      ? part.stockSizePending
                        ? 'Waits for its stock body’s size'
                        : 'Not priced yet'
                      : null
                return (
                  <tr
                    key={part.id}
                    data-part-id={part.id}
                    className="border-t border-gray-100 align-top dark:border-zinc-800"
                  >
                    <td className="px-4 py-2">
                      {/* A part in Quote has no page of its own: it is read on the quote. */}
                      {isMade && lead.stage !== 'quote' ? (
                        <Link
                          to={partHref(part)}
                          onClick={(event) => openPart(event, partHref(part))}
                          className="truncate text-gray-600 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 dark:text-zinc-100"
                        >
                          {part.name}
                        </Link>
                      ) : (
                        <span
                          className={cn(
                            'truncate',
                            isMade
                              ? 'text-gray-600 dark:text-zinc-100'
                              : 'text-gray-300 dark:text-zinc-500',
                          )}
                        >
                          {part.name}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2">
                      <DraftNumber
                        id={`count-${part.id}`}
                        label={`Count per assembly of ${part.name}`}
                        value={part.count}
                        min={0}
                        // A part not marked is a body of its file: marked first, it is counted.
                        disabled={countsReadOnly || part.unmarked}
                        onCommit={(count) => saveCount(part, count)}
                        settles={settles}
                      />
                      {part.unmarked ? (
                        <span className="mt-0.5 block max-w-48 text-xs text-gray-300 dark:text-zinc-400">
                          {UNMARKED_COUNTED}
                        </span>
                      ) : null}
                      {fileSays !== null ? (
                        <span className="mt-0.5 block text-xs text-gray-300 dark:text-zinc-400">
                          {`File says ×${fileSays}`}
                        </span>
                      ) : null}
                    </td>
                    {unpriced !== null || !line ? (
                      <td
                        colSpan={3}
                        className={cn(
                          'px-4 py-2 text-right',
                          unpriced === null
                            ? 'text-gray-200 dark:text-zinc-600'
                            : 'text-gray-300 dark:text-zinc-400',
                        )}
                      >
                        {unpriced ?? '…'}
                      </td>
                    ) : (
                      <>
                        <td className="px-4 py-2 text-right tabular-nums">{pieces}</td>
                        <td className="px-4 py-2 text-right tabular-nums">
                          {money(line.priceEach, currency)}
                        </td>
                        <td className="px-4 py-2 text-right tabular-nums text-gray-600 dark:text-zinc-100">
                          {money(line.total, currency)}
                        </td>
                      </>
                    )}
                  </tr>
                )
              })}
            </tbody>
          </table>
          <dl className="border-t border-gray-100 px-4 py-3 dark:border-zinc-800">
            <div className="flex items-center justify-between gap-4 py-0.5">
              <dt className="text-gray dark:text-zinc-300">Price each assembly</dt>
              <dd className="tabular-nums text-gray-600 dark:text-zinc-100">
                {price ? money(price.priceEach, currency) : '—'}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4 py-0.5">
              <dt className="font-semibold text-gray-600 dark:text-zinc-50">Total</dt>
              <dd className="font-semibold tabular-nums text-gray-600 dark:text-zinc-50">
                {price ? money(price.total, currency) : '—'}
              </dd>
            </div>
            {price === null && made > 0 ? (
              <p className="text-right text-xs text-gray-300 dark:text-zinc-400">
                {`${priced} of ${made} parts priced`}
              </p>
            ) : null}
          </dl>
        </div>
      </div>
    </div>
  )
}
