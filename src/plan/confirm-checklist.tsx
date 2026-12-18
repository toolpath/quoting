import { CircleIcon, WarningIcon, XCircleIcon } from '@phosphor-icons/react'
import { Dialog } from '@toolpath/ui'
import type { FC, ReactElement } from 'react'
import type { ConfirmCheck, ShowTarget } from '@toolpath/plan'
import { checkText, type ShownCheck } from './plan-words'

const SEVERITY_ICON: Record<ShownCheck['severity'], ReactElement> = {
  info: <CircleIcon className="size-4 shrink-0 text-gray-300" aria-hidden />,
  warning: <WarningIcon weight="fill" className="size-4 shrink-0 text-warning" aria-hidden />,
  blocking: <XCircleIcon weight="fill" className="size-4 shrink-0 text-danger" aria-hidden />,
}

/** A check that found something. */
const found = (check: ConfirmCheck): check is ShownCheck => check.severity !== 'ok'

/**
 * What a move out of Plan is asked through when the Plan page is open (QF35): what stops it, what
 * is worth a look first — each with Show, which puts the list away and goes there. What passed is
 * not said. With only warnings it moves on anyway; with anything blocking it cannot move at all.
 * When every line passed it is not shown (`allClear`).
 */
export const ConfirmChecklist: FC<{
  checks: ReadonlyArray<ConfirmCheck>
  /** Which Shows are offered: every one, unless said. */
  shows?: (target: ShowTarget) => boolean
  /** Told which check's Show was pressed, just before the list is put away. */
  onShow: (target: ShowTarget) => void
}> = ({ checks, shows = () => true, onShow }) => {
  const blocked = checks.some((check) => check.severity === 'blocking')
  const warned = checks.some((check) => check.severity === 'warning')
  return (
    <Dialog variant="success">
      <Dialog.Title>Ready to move on?</Dialog.Title>
      <Dialog.Message>
        <ul className="flex flex-col gap-2 text-left">
          {checks.filter(found).map((check) => {
            const text = checkText(check)
            const show = 'show' in check && shows(check.show) ? check.show : null
            return (
              <li key={text} className="flex items-center gap-2 text-sm">
                {SEVERITY_ICON[check.severity]}
                <span className="min-w-0 flex-1">{text}</span>
                {show ? (
                  // The kit's Dismiss takes no click of its own; the press is heard on its way down.
                  <span onClickCapture={() => onShow(show)}>
                    <Dialog.Dismiss size="sm">Show</Dialog.Dismiss>
                  </span>
                ) : null}
              </li>
            )
          })}
        </ul>
      </Dialog.Message>
      <Dialog.Actions>
        <Dialog.Dismiss>Cancel</Dialog.Dismiss>
        <Dialog.Confirm disabled={blocked}>{warned ? 'Move on anyway' : 'Move on'}</Dialog.Confirm>
      </Dialog.Actions>
    </Dialog>
  )
}
