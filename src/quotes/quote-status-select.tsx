import { CaretDownIcon } from '@phosphor-icons/react'
import { Button, Dialog, Menu, Toast } from '@toolpath/ui'
import { useState, type FC } from 'react'
import { useNavigate } from 'react-router'
import { hasBeenSent, QUOTE_STATUSES, type QuoteStatus } from '@toolpath/quoting'
import { wonChoiceNeeded, type WonChoice } from '../api'
import { StatusPill, StatusSegments } from '../common/status-pill'
import { failed, reason } from '../common/toast-message'
import { quoteDocumentPath } from './quote-route'
import type { ItemWord } from './assembly-rows'
import type { PaySelection } from '../pay/pay-order'
import { changeQuoteStatus, QUOTE_STATUS_LABELS, type ShownRevision } from './quote-status'
import { WonChoiceModal } from './won-choice-modal'

/** Parts (or items) on the quote that are not approved yet, and what to call them. */
export interface Unapproved {
  count: number
  word: ItemWord
}

/** Asked before a move off New approves every part not approved yet, which Cancel leaves as it was. */
const ApproveDialog: FC<{ to: QuoteStatus; unapproved: Unapproved }> = ({ to, unapproved }) => (
  <Dialog variant="success">
    <Dialog.Title>{`Approve ${unapproved.count} unapproved ${unapproved.word}${unapproved.count === 1 ? '' : 's'}?`}</Dialog.Title>
    <Dialog.Message>
      {`Moving the quote to ${QUOTE_STATUS_LABELS[to]} approves their plans and estimates.`}
    </Dialog.Message>
    <Dialog.Actions>
      <Dialog.Dismiss>Cancel</Dialog.Dismiss>
      <Dialog.Confirm>{`Move to ${QUOTE_STATUS_LABELS[to]}`}</Dialog.Confirm>
    </Dialog.Actions>
  </Dialog>
)

/** Asked before a change that takes every part's sign-off back at once. */
const TakeBackDialog: FC = () => (
  <Dialog variant="danger">
    <Dialog.Title>Take every approval back?</Dialog.Title>
    <Dialog.Message>
      Every part’s plan and estimate go back to not approved, and the quote is no longer marked
      sent. The plans and estimates themselves are kept.
    </Dialog.Message>
    <Dialog.Actions>
      <Dialog.Dismiss>Cancel</Dialog.Dismiss>
      <Dialog.Confirm>Move to New</Dialog.Confirm>
    </Dialog.Actions>
  </Dialog>
)

/**
 * Asked when a quote that has not gone out is marked sent: the status is a record of sending, not
 * the sending, and somebody picking Sent from a dropdown may well think it emails the customer.
 *
 * The way to actually send it is the quote document, so that is what it offers first. Marking it
 * anyway is still offered — a quote handed over in person or sent from another inbox was sent —
 * and says it is the second choice by being the plainer button. `choice` is how that button is
 * told apart from Cancel, which a two-way confirm cannot otherwise say.
 */
const NotSentDialog: FC<{ signsOff: boolean; choice: { current: 'mark' | null } }> = ({
  signsOff,
  choice,
}) => (
  <Dialog variant="success">
    <Dialog.Title>Quote not sent yet</Dialog.Title>
    <Dialog.Message>
      Marking it sent emails nothing: open the quote to send it.
      {signsOff ? ' Either way, every part not approved yet is approved first.' : ''}
    </Dialog.Message>
    <Dialog.Actions>
      <Dialog.Dismiss>Cancel</Dialog.Dismiss>
      {/* Captured before the button's own click closes the dialog, so the answer is known. */}
      <span className="contents" onClickCapture={() => (choice.current = 'mark')}>
        <Dialog.Dismiss>Mark as sent anyway</Dialog.Dismiss>
      </span>
      <Dialog.Confirm>Open quote</Dialog.Confirm>
    </Dialog.Actions>
  </Dialog>
)

/**
 * A quote's status, and the way to change it: the status bar is the dropdown's button.
 *
 * The one control for it wherever a status is shown, so a quote reads and changes the same on the
 * dashboard as inside it. A locked revision is a record of what was quoted, so its status is only
 * shown. A move that takes sign-offs back asks first, and so does one that signs parts off while
 * some are not approved — it does to every part at once what the part lists do one row at a time.
 */
export const QuoteStatusSelect: FC<{
  quoteId: string
  status: QuoteStatus
  /** The parts on the quote, not counting any set to No quote: with none, only New is offered. */
  partCount: number
  /** The parts not approved yet, which a move off New approves: said before it is made. */
  unapproved: Unapproved
  /** The revision on screen, which the change names; null where only the open one is listed. */
  revision: ShownRevision | null
  locked?: boolean
  /** The status on one line, its segments square and to the word's right: see `StatusPill`. */
  inline?: boolean
  /** A button, as a part's status is above the part (D34), where the quote page shows it. */
  variant?: 'plain' | 'button'
  onChanged: () => void
}> = ({
  quoteId,
  status,
  partCount,
  unapproved,
  revision,
  locked = false,
  inline = false,
  variant = 'plain',
  onChanged,
}) => {
  const { confirm } = Dialog.useDialog()
  const toasts = Toast.useToastManager()
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)
  /** What the quote offers, while Won waits on which of it the customer ordered. */
  const [wonChoice, setWonChoice] = useState<WonChoice | null>(null)

  if (locked) {
    return <StatusPill status={status} inline={inline} />
  }

  const move = async (to: QuoteStatus) => {
    if (to === status) {
      return
    }
    const signsOff = status === 'new' && unapproved.count > 0
    const takesBack = to === 'new'
    /*
      Sent, for a quote not sent yet, asks whether to go and send it instead. That question also
      says what happens to the parts, so it stands in for the sign-off one rather than stacking.
    */
    if (to === 'sent' && !hasBeenSent(status)) {
      const choice: { current: 'mark' | null } = { current: null }
      const openQuote = await confirm(<NotSentDialog signsOff={signsOff} choice={choice} />)
      if (openQuote) {
        openToSend()
        return
      }
      if (choice.current !== 'mark') {
        return
      }
    } else if (takesBack && !(await confirm(<TakeBackDialog />))) {
      return
    } else if (
      signsOff &&
      to !== 'new' &&
      !(await confirm(<ApproveDialog to={to} unapproved={unapproved} />))
    ) {
      return
    }
    await change(to)
  }

  /**
   * Make the change. Won by hand, where a line has more than one option, is refused whole until
   * the shop names the one the customer ordered: the refusal carries what is offered, and the
   * answer comes back here as `selection`.
   */
  const change = async (to: QuoteStatus, selection?: PaySelection) => {
    setBusy(true)
    try {
      await changeQuoteStatus(quoteId, to, revision, selection)
      setWonChoice(null)
    } catch (err) {
      const needed = to === 'won' ? wonChoiceNeeded(err) : null
      setWonChoice(needed)
      if (needed) {
        // Nothing was changed, so there is nothing to read again.
        return
      }
      toasts.add(failed('Status not changed', reason(err, 'Could not change the quote’s status.')))
    } finally {
      setBusy(false)
    }
    // Either way: a change that failed part-way has still changed some of the parts.
    onChanged()
  }

  /** Open the quote document to send it from, which is where sending — and its warnings — live. */
  const openToSend = () => {
    void navigate(quoteDocumentPath(quoteId))
  }

  const label = `Status: ${QUOTE_STATUS_LABELS[status]}. Change status`
  return (
    <>
      {wonChoice ? (
        <WonChoiceModal
          choice={wonChoice}
          busy={busy}
          onSubmit={(selection) => void change('won', selection)}
          onClose={() => setWonChoice(null)}
        />
      ) : null}
      <Menu>
        {variant === 'button' ? (
          <Menu.Trigger
            nativeButton
            disabled={busy}
            render={
              <Button variant="secondary" aria-label={label} disabled={busy}>
                <span className="flex items-center gap-1">
                  <StatusPill status={status} inline />
                  <CaretDownIcon weight="bold" className="size-3" aria-hidden />
                </span>
              </Button>
            }
          />
        ) : (
          <Menu.Trigger>
            <button
              type="button"
              disabled={busy}
              aria-label={label}
              // The dashboard's tour points at the first row's.
              data-tour="quote-status"
              className={`pointer-events-auto relative z-10 -mx-1.5 -my-1 flex ${inline ? 'items-center' : 'items-end'} gap-1 rounded px-1.5 py-1 hover:bg-gray-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 disabled:opacity-60 dark:hover:bg-zinc-700`}
            >
              <StatusPill status={status} inline={inline} />
              <CaretDownIcon
                weight="bold"
                className={`${inline ? '' : 'mb-0.5'} size-3 text-gray-300 dark:text-zinc-400`}
                aria-hidden
              />
            </button>
          </Menu.Trigger>
        )}
        <Menu.Popover className="min-w-56">
          {QUOTE_STATUSES.filter((option) => option !== status).map((option) => (
            <Menu.Item
              key={option}
              className="py-2"
              onClick={() => void move(option)}
              // Nothing to send, or to have won, without a part on it.
              disabled={busy || (option !== 'new' && partCount === 0)}
              icon={<StatusSegments status={option} />}
              description={
                busy
                  ? WAIT_FOR_CHANGE
                  : option !== 'new' && partCount === 0
                    ? NO_PARTS_TO_MOVE
                    : QUOTE_MOVE_NOTES[option](status)
              }
            >
              {QUOTE_MOVE_LABELS[option]}
            </Menu.Item>
          ))}
        </Menu.Popover>
      </Menu>
    </>
  )
}

/** Why a move waits: a change is on its way, or no part is on the quote to send or win. */
const WAIT_FOR_CHANGE = 'Wait for the change to finish'
const NO_PARTS_TO_MOVE = 'Needs a part on the quote'

/** Each status as the action of moving there, as a part's choices are worded (D34). */
const QUOTE_MOVE_LABELS: Record<QuoteStatus, string> = {
  new: 'Back to New',
  estimated: 'Mark Ready to send',
  sent: 'Mark Sent',
  won: 'Mark Won',
  lost: 'Mark Lost',
}

/** What moving there does, from where the quote is now. */
const QUOTE_MOVE_NOTES: Record<QuoteStatus, (from: QuoteStatus) => string> = {
  new: () => 'Unapproves every part',
  estimated: (from) => (from === 'new' ? 'Approves every part' : 'Clears the sent mark'),
  sent: (from) => (from === 'new' ? 'Approves every part; emails nothing' : 'Emails nothing'),
  won: (from) => (from === 'new' ? 'Approves every part' : 'Customer ordered'),
  lost: (from) => (from === 'new' ? 'Approves every part' : 'Customer declined'),
}
