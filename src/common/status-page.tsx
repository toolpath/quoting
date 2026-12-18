import { CheckCircleIcon, WarningIcon } from '@phosphor-icons/react'
import { cn } from '@toolpath/ui'
import {
  Children,
  isValidElement,
  type ComponentType,
  type FC,
  type ReactElement,
  type ReactNode,
} from 'react'

export type StatusPageVariant = 'success' | 'warning'

interface Props {
  variant?: StatusPageVariant
  fullPage?: boolean
  className?: string
  icon?: ComponentType<{ className?: string }>
  children: ReactNode
}

interface SlotProps {
  children?: ReactNode
}

const variantConfig = {
  success: {
    Icon: CheckCircleIcon,
    iconClassName: 'text-success dark:text-success',
  },
  warning: {
    Icon: WarningIcon,
    iconClassName: 'text-warning dark:text-warning',
  },
} as const

/*
  The slots render nothing themselves. They are markers the root reads its children for, which is
  what lets the caller write the parts in any order and lets the root lay them out — a slot that
  rendered its own children would put them wherever it was written instead.
*/
const Title: FC<SlotProps> = () => null
Title.displayName = 'StatusPage.Title'

const Message: FC<SlotProps> = () => null
Message.displayName = 'StatusPage.Message'

const Buttons: FC<SlotProps> = () => null
Buttons.displayName = 'StatusPage.Buttons'

const getSlotChildren = (children: ReactNode, slot: FC<SlotProps>): ReactNode | undefined => {
  const match = Children.toArray(children).find(
    (child): child is ReactElement<SlotProps> => isValidElement(child) && child.type === slot,
  )
  return match ? match.props.children : undefined
}

/**
 * A page that is only a message: something went wrong, or something finished.
 *
 * Ported from the Portal so the two apps say so the same way — a large icon beside a heading, the
 * detail under it, and whatever there is to do about it beneath that. A message like this is the
 * whole screen rather than a line above a form, because there is nothing else on the page to do.
 */
const StatusPageRoot: FC<Props> = ({
  variant = 'warning',
  fullPage = true,
  className,
  icon,
  children,
}) => {
  const variantIconConfig = variantConfig[variant]
  const Icon = icon ?? variantIconConfig.Icon
  const title = getSlotChildren(children, Title)
  const message = getSlotChildren(children, Message)
  const buttons = getSlotChildren(children, Buttons)

  return (
    <div
      className={cn(
        'mx-auto flex w-full flex-1 flex-row items-center justify-center text-left sm:flex-col',
        className,
        { 'min-h-screen bg-gray-50 dark:bg-zinc-950': fullPage },
      )}
    >
      <section className="w-full max-w-3xl p-4 md:p-8">
        <div className="mx-auto flex max-w-full items-start gap-4 tracking-normal">
          <Icon
            weight="fill"
            className={cn('size-10 shrink-0 md:size-12', variantIconConfig.iconClassName)}
          />
          <div className="flex min-w-0 max-w-xl flex-1 flex-col gap-2 text-gray-400 dark:text-zinc-100">
            <div className="flex flex-col">
              {title != null && title !== '' && (
                <h1 className="text-3xl font-bold text-gray-600 dark:text-zinc-50">{title}</h1>
              )}
              {message != null && message !== '' && <div>{message}</div>}
            </div>
            {buttons != null && buttons !== '' && (
              <div className="flex flex-wrap gap-2">{buttons}</div>
            )}
          </div>
        </div>
      </section>
    </div>
  )
}

export const StatusPage = Object.assign(StatusPageRoot, {
  Title,
  Message,
  Buttons,
})
