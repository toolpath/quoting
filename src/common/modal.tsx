import { Dialog } from '@base-ui/react/dialog'
import { Button } from '@toolpath/ui'
import { ActionButton } from './actions-bar'
import {
  useEffect,
  useRef,
  useState,
  type FC,
  type KeyboardEvent,
  type ReactNode,
  type SubmitEvent,
} from 'react'

interface ModalProps {
  title: string
  /** The submit button's label. Omit — with `onSubmit` — for a read-only dialog that only closes. */
  submitLabel?: string
  /** `danger` for a dialog that destroys something. Green would say the opposite of what it does. */
  submitVariant?: 'success' | 'danger'
  error?: string | null
  busy?: boolean
  /** Cancel waits too while `busy`: for a dialog whose work can't be left part way. */
  cancelWaits?: boolean
  submitDisabled?: boolean
  /** Why the submit button is off (`submitDisabled`), said on hover, focus and tap as an action's is. */
  submitReason?: string
  /**
   * `xl` is wide enough for a table — the upload dialog's, one row per file. `full` fills the
   * window (less its margin), for a form with more fields than a card holds.
   */
  size?: 'md' | 'lg' | 'xl' | 'full'
  /** Laid over the element it is rendered in — its nearest positioned ancestor — not the window. */
  pane?: boolean
  /** A control beside the title, at the header's end: a pane's way back to the page it covers. */
  headerAction?: ReactNode
  /** A control at the footer's start, apart from Cancel and the submit button. */
  footerAction?: ReactNode
  /**
   * Enter submits from anywhere in it — a checkbox, a toggle, a closed dropdown — except a text
   * area, Cancel, or while a dropdown is open. For a dialog whose every choice is filled in already,
   * so Enter takes them as they stand.
   */
  enterSubmits?: boolean
  /**
   * False for a dialog only Cancel or submit may close, so a stray click or Escape loses no work:
   * a press outside it and Escape leave it open.
   */
  dismissible?: boolean
  onSubmit?: () => void
  onClose: () => void
  children: ReactNode
}

const DROPDOWN_ATTRIBUTE = 'data-dropdown'

/**
 * Marks a popover's popup inside a `Modal` as a dropdown, so a press on the scrim while it is open
 * closes only it. The kit's combobox lists and menus are known already; any other popover — the
 * upload table's crib cell — spreads this onto its popup.
 */
export const dropdownProps = { [DROPDOWN_ATTRIBUTE]: '' } as const

/**
 * An open dropdown: a combobox's list, a menu, or a popover marked with `dropdownProps`. Tooltips
 * are open popups too, and are not this.
 */
const OPEN_DROPDOWN = `[data-open] [role="listbox"], [role="menu"][data-open], [${DROPDOWN_ATTRIBUTE}][data-open]`

/**
 * The one dialog shape this app uses: a titled panel over a scrim.
 *
 * With an `onSubmit` it is a form with a cancel and a submit — a form element rather than buttons
 * wired to a handler, so Enter submits and the browser's own `required` validation runs before
 * anything is sent. Without one it is read-only: a plain panel whose only control is Close, for
 * showing something rather than editing it.
 *
 * Built on base-ui's Dialog, as the kit's dropdowns and menus are: Escape closes an open dropdown
 * before the dialog, a click that starts inside and is released on the scrim — a drag across a
 * field — closes nothing, and focus is kept inside while it is open and handed back when it closes.
 *
 * A click on the scrim while a dropdown is open closes only the dropdown; the next closes the
 * dialog. Base-ui does not do this one itself: a dropdown closes as the button goes down, so by the
 * time the click completes the dialog sees nothing open and would close too. So the dialog notes, as
 * each press begins — at the window, before any other listener — whether a dropdown is open.
 *
 * Enter in an open dropdown's search box is the dropdown's: it picks the highlighted choice and
 * never submits the dialog.
 *
 * A `pane` covers only the element it is rendered in and leaves the rest of the page usable, so it
 * is not modal; a click outside that element is not a click on its scrim and leaves it open.
 */
export const Modal: FC<ModalProps> = ({
  title,
  submitLabel,
  submitVariant = 'success',
  error,
  busy = false,
  cancelWaits = false,
  submitDisabled = false,
  submitReason,
  size = 'md',
  pane = false,
  headerAction,
  footerAction,
  enterSubmits = false,
  dismissible = true,
  onSubmit,
  onClose,
  children,
}) => {
  // A full-size dialog is laid out as a pane — fixed title and buttons, a scrolling body — inside the
  // scrim's margin rather than edge to edge.
  const framed = pane || size === 'full'
  /** Where a pane is drawn: an overlay of the element it is rendered in. */
  const [paneHost, setPaneHost] = useState<HTMLDivElement | null>(null)
  /** Whether the press now under way began with a dropdown open — which that press closes. */
  const pressClosesDropdown = useRef(false)
  const cancel = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const notePress = () => {
      pressClosesDropdown.current = document.querySelector(OPEN_DROPDOWN) !== null
    }
    window.addEventListener('pointerdown', notePress, true)
    return () => window.removeEventListener('pointerdown', notePress, true)
  }, [])

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!busy && onSubmit) {
      onSubmit()
    }
  }

  // An open dropdown's search box is a text field in this form, where Enter would submit the form.
  const keepEnterInDropdown = (event: KeyboardEvent<HTMLFormElement>) => {
    const target = event.target
    if (
      target instanceof Element &&
      event.key === 'Enter' &&
      target.getAttribute('role') === 'combobox' &&
      target.getAttribute('aria-expanded') === 'true'
    ) {
      event.preventDefault()
    }
  }

  // Before the control's own handling, which on a checkbox or a toggle would take Enter for itself.
  const submitOnEnter = (event: KeyboardEvent<HTMLFormElement>) => {
    const target = event.target
    if (
      !(target instanceof Element) ||
      event.key !== 'Enter' ||
      target.closest('textarea') ||
      cancel.current?.contains(target) ||
      document.querySelector(OPEN_DROPDOWN)
    ) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    if (!busy && onSubmit) {
      onSubmit()
    }
  }

  const position = pane ? 'absolute' : 'fixed'
  const hasFooterAction = Boolean(footerAction)
  const dialog = (
    <Dialog.Root
      open
      modal={!pane}
      onOpenChange={(open, details) => {
        if (open) {
          return
        }
        if (
          !dismissible &&
          (details.reason === 'outside-press' || details.reason === 'escape-key')
        ) {
          return
        }
        if (details.reason === 'outside-press' && pressClosesDropdown.current) {
          return
        }
        // Not modal, a pane hears presses and focus moving anywhere on the page; only its own scrim
        // closes it, so the page beside it stays usable.
        if (
          pane &&
          (details.reason === 'focus-out' ||
            (details.reason === 'outside-press' &&
              !(details.event.target instanceof Node && paneHost?.contains(details.event.target))))
        ) {
          return
        }
        onClose()
      }}
    >
      <Dialog.Portal container={pane ? paneHost : undefined}>
        <Dialog.Backdrop
          className={`${position} inset-0 z-50 bg-gray-900/50 backdrop-blur-sm dark:bg-black/70`}
        />
        <Dialog.Viewport
          className={`${position} inset-0 z-50 grid place-items-center ${pane ? '' : 'p-4'}`}
        >
          <Dialog.Popup
            render={
              // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- the form hears Enter from the fields inside it as it bubbles up, to keep it in an open dropdown or submit; the form is no control itself
              <form
                onSubmit={handleSubmit}
                onKeyDown={keepEnterInDropdown}
                onKeyDownCapture={enterSubmits ? submitOnEnter : undefined}
              />
            }
            className={`outline-none ${
              pane
                ? 'flex h-full min-h-0 w-full flex-col overflow-hidden bg-white dark:bg-zinc-900'
                : size === 'full'
                  ? 'flex h-full min-h-0 w-full flex-col overflow-hidden rounded-2xl bg-white shadow-xl dark:bg-zinc-900'
                  : `max-h-[92vh] w-full overflow-y-auto rounded-2xl bg-white p-6 shadow-xl dark:bg-zinc-900 ${size === 'xl' ? 'max-w-[58rem]' : size === 'lg' ? 'max-w-lg' : 'max-w-md'}`
            }`}
          >
            <div
              className={`flex items-center justify-between gap-3 ${framed ? 'shrink-0 border-b border-gray-100 px-6 py-4 dark:border-zinc-800' : ''}`}
            >
              <Dialog.Title className="text-lg font-bold text-gray-600 dark:text-zinc-50">
                {title}
              </Dialog.Title>
              {headerAction}
            </div>
            {error ? (
              <p
                role="alert"
                className={`text-sm text-danger ${framed ? 'shrink-0 px-6 py-2' : 'mt-2'}`}
              >
                {error}
              </p>
            ) : null}
            <div
              className={
                pane
                  ? 'flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 py-4 lg:overflow-hidden'
                  : size === 'full'
                    ? 'min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-4'
                    : 'mt-4 space-y-3'
              }
            >
              {children}
            </div>
            <div
              className={`flex shrink-0 items-center justify-end gap-2 ${framed ? 'border-t border-gray-100 px-6 py-4 dark:border-zinc-800' : 'pt-5'}`}
            >
              {hasFooterAction ? <div className="mr-auto">{footerAction}</div> : null}
              <Button
                ref={cancel}
                type="button"
                variant="secondary"
                disabled={cancelWaits && busy}
                onClick={onClose}
              >
                {onSubmit ? 'Cancel' : 'Close'}
              </Button>
              {onSubmit && submitDisabled && submitReason !== undefined && !busy ? (
                <ActionButton
                  action={{
                    key: 'submit',
                    label: submitLabel ?? '',
                    primary: submitVariant === 'success',
                    onClick: () => undefined,
                    disabled: submitReason,
                  }}
                />
              ) : onSubmit ? (
                <Button
                  type="submit"
                  variant={submitVariant}
                  isLoading={busy}
                  disabled={busy || submitDisabled}
                >
                  {submitLabel}
                </Button>
              ) : null}
            </div>
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  )

  if (!pane) {
    return dialog
  }
  // A pane waits for the element it is drawn into before it draws.
  return (
    <div ref={setPaneHost} className="absolute inset-0 z-50">
      {paneHost ? dialog : null}
    </div>
  )
}
