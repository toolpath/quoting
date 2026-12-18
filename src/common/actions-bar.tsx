import { Button, Tooltip } from '@toolpath/ui'
import { Fragment, type FC, type ReactNode } from 'react'

/** One thing a part's page offers at the viewer's upper right. */
export interface Action {
  key: string
  label: string
  icon?: ReactNode
  onClick: () => void
  /** The page's one way on: drawn as such. */
  primary?: boolean
  /** Why it does not apply now, said on its tooltip; null or absent while it does. */
  disabled?: string | null
  /** On its way — "Applying…" — and not offered again meanwhile. */
  pending?: boolean
  /** What it does, on its tooltip while it applies. */
  tip?: string
  /** The id of what the page says about it — its last attempt's error in the page's messages. */
  describedBy?: string
  /** The anchor a tour points at it by. */
  tour?: string
  /** A thin divider is drawn after it, setting it apart from the actions that follow. */
  divided?: boolean
}

/**
 * One action. One that does not apply stays focusable, so its reason can be reached from the
 * keyboard and by touch as well as on hover: the kit `Button` takes it as `disabledReason`. A
 * pending one is busy and does nothing.
 */
export const ActionButton: FC<{ action: Action }> = ({
  action: {
    label,
    icon,
    onClick,
    primary,
    disabled = null,
    pending = false,
    tip,
    describedBy,
    tour,
  },
}) => {
  const hasIcon = Boolean(icon)
  // A reason is the button's own tooltip; `tip` says what the action does while it applies.
  return (
    <Tooltip tip={disabled === null ? (tip ?? null) : null}>
      <span data-tour={tour} className="inline-flex">
        <Button
          variant={primary ? 'success' : 'secondary'}
          {...(disabled === null ? {} : { disabledReason: disabled })}
          disabled={pending}
          aria-busy={pending || undefined}
          aria-describedby={describedBy}
          onClick={onClick}
        >
          {hasIcon ? (
            <span className="flex items-center gap-1">
              {icon}
              {label}
            </span>
          ) : (
            label
          )}
        </Button>
      </span>
    </Tooltip>
  )
}

/**
 * The row of actions at the viewer's upper right, the same on every part page. An action that does
 * not apply is never hidden: it is greyed, its tooltip saying why. `children` is a custom item —
 * a menu — drawn after the actions.
 */
export const ActionsBar: FC<{ actions: ReadonlyArray<Action>; children?: ReactNode }> = ({
  actions,
  children,
}) => (
  <div role="toolbar" aria-label="Actions" className="pointer-events-auto flex items-center gap-2">
    {actions.map((action) => (
      <Fragment key={action.key}>
        <ActionButton action={action} />
        {action.divided ? (
          <span
            role="separator"
            aria-orientation="vertical"
            className="h-5 w-px bg-gray-200 dark:bg-zinc-700"
          />
        ) : null}
      </Fragment>
    ))}
    {children}
  </div>
)
