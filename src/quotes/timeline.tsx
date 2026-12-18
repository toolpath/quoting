import { GearIcon, XIcon } from '@phosphor-icons/react'
import { useState, type FC, type ReactNode } from 'react'
import { Callout, IconButton, Tooltip } from '@toolpath/ui'
import { Link } from 'react-router'
import { QUOTE_STATUSES, type QuoteDetail } from '../api'
import { PART_STAGES, type PartStage, quotedParts } from '@toolpath/quoting'
import { canBuildQuote, quotePath } from './quote-route'
import { usePartLanes } from './part-lanes'
import { useOpenExport } from './quote-export-param'
import { PART_STAGE_LABELS } from './quote-status'
import { itemWord } from './assembly-rows'
import { stagesFor, type QuoteView, type Stage } from './quote-view'
import { useRevisionParam, withRevision } from './revision-link'
import { tourAnchor, type PageTourStep } from '../common/tours'

/** What each stage is for, on its name's tooltip. */
const STAGE_TIPS: Record<PartStage, string> = {
  setup: 'Choose how the part is machined',
  review: 'Check the plan Toolpath made for the part',
  estimate: 'Price the part from its machining times',
  quote: 'Gather approved estimates into one quote',
}

/**
 * The lanes' steps: the stages, moving a part between them, and a whole stage at once. Part of the
 * summary's tour (`quote-summary`); the quote's other pages offer tours of their own, or none.
 */
export const LANES_TOUR: ReadonlyArray<PageTourStep> = [
  {
    id: 'stages',
    anchor: tourAnchor('stages'),
    title: 'Plan Part',
    body: 'A part moves through Plan Part, Review Plan, Estimate, then Quote. A stage is checked once every part is past it.',
    side: 'right',
    docs: 'quote#stages',
  },
  {
    id: 'card',
    anchor: tourAnchor('lane-card'),
    title: 'Move a part',
    body: 'Drag it to another stage, or use its ⋯ menu. A flagged part stays where it is until its flag is cleared.',
    side: 'right',
    docs: 'quote#move-parts',
  },
  {
    id: 'accept-all',
    anchor: tourAnchor('accept-all'),
    title: 'Accept all',
    body: 'Moves every ready part in this stage to the next; any it leaves are named, with why.',
    side: 'right',
  },
]

/** How far the quote has to have got for a stage to be finished. */
const completesAt = (stage: Stage): number => QUOTE_STATUSES.indexOf(stage.completes)

const quoteStageOf = (stages: ReadonlyArray<Stage>): Stage => {
  const quote = stages.find((stage) => stage.key === 'quote')
  if (quote === undefined) {
    throw new Error('Every quote’s stages hold Quote.')
  }
  return quote
}

/**
 * Whether a stage can be opened yet.
 *
 * A stage with a `needs` waits for the quote to have got that far. Rendering it as plain text
 * until then is the honest version of a disabled link: there is nothing behind it to show, and
 * saying so by not being clickable needs no explanation.
 */
const canOpen = (reached: number, stage: Stage): boolean =>
  stage.needs === undefined || reached >= QUOTE_STATUSES.indexOf(stage.needs)

/** A stage reads as the current page only when nothing more specific is open. */
const stageClass = (current: boolean): string =>
  current
    ? 'bg-gray-50 font-medium text-gray-600 dark:bg-zinc-800 dark:text-zinc-100'
    : 'font-medium text-gray-600 dark:text-zinc-200'

/** Where the quote stands at a stage: finished, the one being worked on, or not reached yet. */
type Progress = 'done' | 'current' | 'ahead'

/** A stage's marker: a check once it is finished, a ring for the one being worked on, else a dot. */
const Marker: FC<{
  progress: Progress
  onAccept?: (() => void) | undefined
  /** What Accept all does, on its tooltip. */
  acceptTip?: string | undefined
  /** Checked just now by Accept all: the check pops and pulses, motion allowing. */
  accepted?: boolean | undefined
  /** The pulse, which outlasts the pop, is over. */
  onAccepted?: (() => void) | undefined
}> = ({ progress, onAccept, acceptTip, accepted = false, onAccepted }) => {
  if (progress === 'current' && onAccept) {
    // The ring being worked on, pressed: every part in the stage moved on, so it is checked.
    return (
      <span className="absolute left-0 top-1 flex size-4 items-center justify-center">
        <Tooltip tip={acceptTip ?? null}>
          <button
            type="button"
            data-tour="accept-all"
            aria-label="Accept all"
            onClick={onAccept}
            className="flex size-4 cursor-pointer items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75"
          >
            <span className="size-3.5 rounded-full border-[3px] border-success bg-white dark:border-success dark:bg-zinc-900" />
          </button>
        </Tooltip>
      </span>
    )
  }
  return (
    <span className="absolute left-0 top-1 flex size-4 items-center justify-center" aria-hidden>
      {progress === 'done' ? (
        <>
          {accepted ? (
            <span
              className="absolute inset-0 hidden rounded-full bg-success/50 motion-safe:block motion-safe:animate-[check-pulse_600ms_ease-out_forwards] dark:bg-success/50"
              onAnimationEnd={onAccepted}
            />
          ) : null}
          {/* A disc with the check on it, not the icon's cut-out check: white in dark mode too. */}
          <span
            className={`relative flex size-[15px] shrink-0 items-center justify-center rounded-full bg-success dark:bg-success ${
              accepted ? 'motion-safe:animate-[check-pop_450ms_cubic-bezier(0.34,1.56,0.64,1)]' : ''
            }`}
          >
            {/* Drawn rather than Phosphor's: its bold check is thinner than this disc wants. */}
            <svg
              viewBox="0 0 10 10"
              className="size-2.5 shrink-0 text-white dark:text-white"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.5}
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M2 5.25 4.1 7.25 8 3" />
            </svg>
          </span>
        </>
      ) : (
        <span
          className={`rounded-full ${
            progress === 'current'
              ? 'size-3.5 border-[3px] border-success bg-white dark:bg-zinc-900'
              : 'size-2.5 bg-gray-200 dark:bg-zinc-700'
          }`}
        />
      )}
    </span>
  )
}

/** One stage of the timeline: its marker, the line on to the next, and what is in it. */
const Step: FC<{
  progress: Progress
  last: boolean
  /** Accept all, on the stage being worked on: its parts moved on to the next stage. */
  onAccept?: (() => void) | undefined
  acceptTip?: string | undefined
  accepted?: boolean | undefined
  onAccepted?: (() => void) | undefined
  children: ReactNode
}> = ({ progress, last, onAccept, acceptTip, accepted, onAccepted, children }) => (
  <li className="relative pl-7" data-progress={progress}>
    {last ? null : (
      <span
        className={`absolute left-[7px] top-5 h-full w-0.5 ${
          progress === 'done' ? 'bg-success' : 'bg-gray-100 dark:bg-zinc-800'
        }`}
        aria-hidden
      />
    )}
    <Marker
      progress={progress}
      onAccept={onAccept}
      acceptTip={acceptTip}
      accepted={accepted}
      onAccepted={onAccepted}
    />
    {children}
  </li>
)

/**
 * The quote's timeline down the side panel: its parts' stages — Plan, Estimate, Quote — each holding
 * the parts in it, then Invoice or Purchase order once there is one. One level: a part moves along
 * the same line the quote does, dragged from one stage to another (`usePartLanes`), and moving it
 * into Quote adds its estimate to the quote. The Quote heading opens the quote's page.
 *
 * A stage is finished once every part on the quote has moved past it — Quote once the quote has gone
 * out — and the first stage not finished is the one being worked on: a ring, where the ones after
 * it are dots. Invoice and Purchase order are finished by the quote's status, read off the shared
 * status order, as the dashboard's progress bar reads it.
 */
export const Timeline: FC<{
  quote: QuoteDetail
  parts: QuoteDetail['parts']
  /** The part open on the right, so the timeline shows where in the quote a person is. */
  selectedPartId?: string | null
  /** Which of the quote's pages is open. */
  view: QuoteView
  /** A locked revision's parts are a record: shown in their stages, never moved. */
  locked: boolean
  /** Opens the estimate's settings — its estimate profile — from a gear beside Estimate. */
  onEstimateSettings?: (() => void) | undefined
  /** A part was moved, flagged or left off: the quote is read again. */
  onChanged: () => void
}> = ({ quote, parts, selectedPartId = null, view, locked, onEstimateSettings, onChanged }) => {
  /* Read here rather than passed in: this component builds links, so it is the one that has to
     know what they carry. */
  const revision = useRevisionParam()
  const { open: exportOpen } = useOpenExport()
  const lanes = usePartLanes({
    quoteId: quote.id,
    revisionId: quote.revision.id,
    revision,
    parts,
    selectedPartId: view === 'part' ? selectedPartId : null,
    locked,
    onChanged,
  })
  const stages = stagesFor(quote)
  const quoteStage = quoteStageOf(stages)
  const after = stages.filter((stage) => stage.key !== 'quote')
  const reached = QUOTE_STATUSES.indexOf(quote.status)
  /** Whether somebody has asked why the quote will not open. Cleared when it becomes reachable. */
  const [blocked, setBlocked] = useState(false)
  /** The stage Accept all just checked, so its check pops; let go when the pop is over. */
  const [accepted, setAccepted] = useState<PartStage | null>(null)
  const buildable = canBuildQuote({ status: quote.status, parts })

  const blockedReason =
    parts.length === 0 ? 'Upload a part first' : `Every ${itemWord(parts)} is set to No quote`

  /* Nothing to explain once the way is open, and a callout left showing would outlive its reason. */
  if (buildable && blocked) {
    setBlocked(false)
  }

  // A part stage is finished once every part on the quote is past it; Quote once the quote is out.
  const quoted = quotedParts(parts)
  const order = (stage: PartStage) => PART_STAGES.indexOf(stage)
  const finished = (stage: PartStage): boolean =>
    stage === 'quote'
      ? reached >= completesAt(quoteStage)
      : // Where each part was moved to, before the move is saved: Accept all checks at once.
        quoted.length > 0 && quoted.every((part) => order(lanes.stageOf(part)) > order(stage))
  const current = PART_STAGES.find((stage) => !finished(stage)) ?? null
  // A move refused takes the check back: nothing is left to pop if the stage is checked again.
  const acceptedHolds = accepted !== null && finished(accepted)
  const [heldBefore, setHeldBefore] = useState(acceptedHolds)
  if (acceptedHolds !== heldBefore) {
    setHeldBefore(acceptedHolds)
    if (!acceptedHolds) {
      setAccepted(null)
    }
  }
  const progressOf = (stage: PartStage): Progress =>
    finished(stage) ? 'done' : stage === current ? 'current' : 'ahead'

  const heading = (stage: PartStage): ReactNode => {
    if (stage !== 'quote') {
      return (
        <div className="flex items-center justify-between gap-1 px-2 py-0.5">
          <Tooltip tip={STAGE_TIPS[stage]}>
            <span
              data-tour={stage === 'setup' ? 'stages' : undefined}
              className="text-sm font-medium text-gray-600 dark:text-zinc-200"
            >
              {PART_STAGE_LABELS[stage]}
            </span>
          </Tooltip>
          {/* The settings' profile is the quote's: say where a part is priced at one of its own. */}
          {stage === 'estimate' && quote.partsOnOtherProfile > 0 ? (
            <Tooltip
              tip={
                quote.partsOnOtherProfile === 1
                  ? '1 part uses another estimate profile'
                  : `${quote.partsOnOtherProfile} parts use another estimate profile`
              }
            >
              <span className="ml-auto shrink-0 text-xs text-gray-300 dark:text-zinc-400">
                {quote.partsOnOtherProfile === 1
                  ? '1 own profile'
                  : `${quote.partsOnOtherProfile} own profiles`}
              </span>
            </Tooltip>
          ) : null}
          {stage === 'estimate' && onEstimateSettings ? (
            <Tooltip tip="Estimate profile and rates for this quote">
              <IconButton
                variant="muted"
                aria-label="Estimate settings"
                onClick={onEstimateSettings}
              >
                <GearIcon className="size-3.5" weight="fill" aria-hidden />
              </IconButton>
            </Tooltip>
          ) : null}
        </div>
      )
    }
    if (!buildable) {
      /*
        A quote that cannot be opened yet is still worth pressing: the question it raises is "why
        not", and the answer belongs where the question was asked.
      */
      return (
        <Callout
          id="stage-blocked-quote"
          show={blocked}
          side="right"
          align="start"
          // Not remembered: the answer to one press, not a tip somebody dismisses for good.
          rememberDismissed={false}
        >
          <Callout.Trigger>
            <button
              type="button"
              onClick={() => setBlocked(true)}
              className={`block w-full rounded px-2 py-0.5 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 ${stageClass(false)}`}
            >
              Quote
            </button>
          </Callout.Trigger>
          <Callout.Content>
            <div className="flex flex-col gap-1">
              <span className="font-semibold text-gray-800 dark:text-zinc-100">
                Not ready to quote
              </span>
              <span>{blockedReason}</span>
            </div>
          </Callout.Content>
        </Callout>
      )
    }
    // Not while an export preview covers it: then this link is the way back to the quote's page.
    const here = view === 'quote' && exportOpen === null
    const to = withRevision(`/quotes/${quote.id}${quoteStage.to}`, revision)
    if (!here) {
      return (
        <Tooltip tip={STAGE_TIPS.quote}>
          <Link
            to={to}
            className={`block rounded px-2 py-0.5 text-sm hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 dark:hover:bg-zinc-800 ${stageClass(false)}`}
          >
            Quote
          </Link>
        </Tooltip>
      )
    }
    // Open, it is closed as an open part's card is: an × back to the quote's summary.
    return (
      <div className={`flex items-center rounded pr-1 ${stageClass(true)}`}>
        <Link
          to={to}
          aria-current="page"
          className="block min-w-0 flex-1 rounded px-2 py-0.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75"
        >
          Quote
        </Link>
        <Tooltip tip="Close quote">
          <Link
            to={withRevision(quotePath(quote.id), revision)}
            aria-label="Close quote"
            className="flex items-center rounded p-0.5 text-gray-300 hover:bg-gray-200 hover:text-gray focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 dark:text-zinc-400 dark:hover:bg-zinc-700 dark:hover:text-zinc-100"
          >
            <XIcon weight="bold" className="size-3" aria-hidden />
          </Link>
        </Tooltip>
      </div>
    )
  }

  return (
    <>
      {lanes.board(
        <ol className="select-none space-y-2">
          {PART_STAGES.map((stage, index) => (
            <Step
              key={stage}
              progress={progressOf(stage)}
              last={index === PART_STAGES.length - 1 && after.length === 0}
              onAccept={
                lanes.canAccept(stage)
                  ? () => {
                      setAccepted(stage)
                      lanes.acceptAll(stage)
                    }
                  : undefined
              }
              acceptTip={
                index < PART_STAGES.length - 1
                  ? `Moves every ready part in ${PART_STAGE_LABELS[stage]} to ${PART_STAGE_LABELS[PART_STAGES[index + 1]!]}`
                  : undefined
              }
              accepted={accepted === stage}
              onAccepted={() => setAccepted(null)}
            >
              {lanes.lane(
                stage,
                <>
                  {heading(stage)}
                  {lanes.cards(stage)}
                </>,
              )}
            </Step>
          ))}
          {after.map((stage, index) => {
            const done = reached >= completesAt(stage)
            const open = canOpen(reached, stage)
            return (
              <Step
                key={stage.key}
                progress={done ? 'done' : open ? 'current' : 'ahead'}
                last={index === after.length - 1}
              >
                {open ? (
                  <Link
                    to={withRevision(`/quotes/${quote.id}${stage.to}`, revision)}
                    aria-current={view === stage.key ? 'page' : undefined}
                    className={`block rounded px-2 py-0.5 text-sm hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 dark:hover:bg-zinc-800 ${stageClass(view === stage.key)}`}
                  >
                    {stage.label}
                  </Link>
                ) : (
                  <span className={`block px-2 py-0.5 text-sm ${stageClass(false)}`}>
                    {stage.label}
                  </span>
                )}
              </Step>
            )
          })}
        </ol>,
      )}
    </>
  )
}
