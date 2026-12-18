import { PlusIcon, XIcon } from '@phosphor-icons/react'
import { Checkbox, HelpPopover, IconButton, Input, Switch, Tooltip, cn } from '@toolpath/ui'
import { memo, useCallback, useId, useLayoutEffect, useRef, useState, type FC } from 'react'
import { DocsLink } from '../docs/docs-link'
import { UNSPECIFIED, type ProfileDeliveries, type ProfileDelivery } from '../quotes/offer'
import {
  TOO_MANY_TICKED,
  canAddOption,
  canTickAnother,
  markupText,
  withDays,
  withMarkup,
  withName,
  withNewOption,
  withSwitch,
  withTick,
  withoutOption,
} from './profile-deliveries'

/**
 * A profile's delivery options, under its row in Settings › Estimates (board 1c). Ticked ones start
 * every new part quoted with the profile; the rest wait in the quote's delivery checklist.
 */

/** A field saved on Enter or when it is left; Escape, or typing that can't be read, restores it. */
/** The kit's switch has one size; this panel's sits beside small text, so it is drawn smaller. */
const SMALL_SWITCH =
  'h-5 w-9 [&_[data-thumb]]:size-3.5 [&_[data-thumb][data-checked]]:translate-x-[18px]'

const CommitField: FC<{
  label: string
  value: string
  numeric?: boolean
  suffix?: string
  /** False where the typing reverts. */
  onCommit: (raw: string) => boolean
}> = ({ label, value, numeric = false, suffix, onCommit }) => {
  const id = useId()
  const [draft, setDraft] = useState<string | null>(null)
  const cancelled = useRef(false)

  const commit = () => {
    const typed = cancelled.current ? null : draft
    cancelled.current = false
    setDraft(null)
    if (typed !== null && typed !== value) {
      onCommit(typed)
    }
  }

  return (
    <Input
      id={id}
      name={id}
      size="md"
      variant="secondary"
      aria-label={label}
      inputMode={numeric ? 'decimal' : undefined}
      textEnd={numeric}
      suffix={suffix}
      className={numeric ? 'w-36' : 'w-full'}
      value={draft ?? value}
      onFocus={() => setDraft(value)}
      onValueChange={(next) => setDraft(next ?? '')}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.currentTarget.blur()
        } else if (event.key === 'Escape') {
          cancelled.current = true
          event.currentTarget.blur()
        }
      }}
    />
  )
}

const ROW =
  'grid grid-cols-[2rem_minmax(8rem,1.2fr)_minmax(9rem,1fr)_minmax(9rem,0.8fr)_1.75rem] items-center gap-x-3'
const MUTED = 'text-xs text-gray-300 dark:text-zinc-400'

type Edit = (
  change: (deliveries: ProfileDeliveries, id: string) => ProfileDeliveries | null,
  id: string,
) => boolean

/** One delivery option: its tick, name, default lead time, default markup and ✕. */
const DeliveryOptionRow = memo(
  ({
    option,
    tickRefused,
    onEdit,
  }: {
    option: ProfileDelivery
    /** Six are ticked already, so this one can't be. */
    tickRefused: boolean
    onEdit: Edit
  }) => {
    const { id, name } = option
    const tick = (
      <Checkbox
        name={`on-new-quotes-${id}`}
        aria-label={`On new quotes: ${name}`}
        checked={option.onNewQuotes}
        disabled={tickRefused}
        onChange={(onNewQuotes) => onEdit((all) => withTick(all, id, onNewQuotes), id)}
      />
    )
    return (
      <li
        className={cn(
          ROW,
          'min-h-10 border-b border-gray-100 py-1 dark:border-zinc-700',
          option.onNewQuotes ? null : 'opacity-60',
        )}
      >
        {tickRefused ? (
          <Tooltip tip={TOO_MANY_TICKED}>
            <span className="w-fit">{tick}</span>
          </Tooltip>
        ) : (
          tick
        )}
        <CommitField
          label={`Name of ${name}`}
          value={name}
          onCommit={(raw) => onEdit((all) => withName(all, id, raw), id)}
        />
        <CommitField
          numeric
          label={`Default lead time of ${name}, in business days`}
          suffix="business days"
          value={String(option.businessDays)}
          onCommit={(raw) => onEdit((all) => withDays(all, id, raw), id)}
        />
        <CommitField
          numeric
          label={`Default markup of ${name}, in percent`}
          suffix="%"
          value={markupText(option.markupPercent)}
          onCommit={(raw) => onEdit((all) => withMarkup(all, id, raw), id)}
        />
        <IconButton
          aria-label={`Delete ${name}`}
          variant="muted"
          size="md"
          onClick={() => onEdit(withoutOption, id)}
        >
          <XIcon weight="bold" />
        </IconButton>
      </li>
    )
  },
)
DeliveryOptionRow.displayName = 'DeliveryOptionRow'

const UnspecifiedRow: FC = () => (
  <li className={cn(ROW, 'min-h-10 border-b border-gray-100 py-1 dark:border-zinc-700')}>
    <span />
    <span>{UNSPECIFIED.name}</span>
    <span className={MUTED}>No days shown to the customer</span>
    <span className={MUTED}>0%</span>
    <span />
    <span className={cn(MUTED, 'col-start-2 col-end-[-1]')}>
      Used when nothing above is ticked; always in the delivery checklist
    </span>
  </li>
)

export const DeliveryPanel: FC<{
  profileName: string
  deliveries: ProfileDeliveries
  onChange: (next: ProfileDeliveries) => void
}> = ({ profileName, deliveries, onChange }) => {
  const switchLabelId = useId()
  // Read through a ref, so a row's handlers stay the same while the options around it change.
  const latest = useRef({ deliveries, onChange })
  useLayoutEffect(() => {
    latest.current = { deliveries, onChange }
  })

  const edit = useCallback<Edit>((change, id) => {
    const next = change(latest.current.deliveries, id)
    if (next) {
      latest.current.onChange(next)
    }
    return next !== null
  }, [])

  const ticksLeft = canTickAnother(deliveries)

  return (
    <section
      aria-label={`Delivery options for ${profileName}`}
      className="mx-3 my-2 rounded-lg border border-gray-100 bg-gray-50 px-4 py-3 text-sm text-gray-600 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-1">
          <h3 className="font-semibold">Delivery options</h3>
          <HelpPopover label="About Delivery options" size="sm">
            Ticked deliveries are on every new quote that uses this profile; unticked ones are
            offered in the quote’s delivery checklist. A quote copies the lead time and markup, and
            either can be changed per option. Off, quotes start at Unspecified lead time.{' '}
            <DocsLink place="settings/estimates#delivery-options" />
          </HelpPopover>
        </div>
        <div className="flex items-center gap-2">
          <Switch
            className={SMALL_SWITCH}
            aria-labelledby={switchLabelId}
            checked={deliveries.useDefaults}
            onCheckedChange={(useDefaults: boolean) =>
              onChange(withSwitch(deliveries, useDefaults))
            }
          />
          <span id={switchLabelId}>Use default delivery options</span>
        </div>
      </div>
      {deliveries.useDefaults ? (
        <>
          <div
            className={cn(
              ROW,
              'mt-2 border-b border-gray-200 pb-1 text-xs font-semibold text-gray-500 dark:border-zinc-700 dark:text-zinc-300',
            )}
          >
            <span>On</span>
            <span>Name</span>
            <span>Default lead time</span>
            <span>Default markup</span>
            <span />
          </div>
          <ul>
            {deliveries.options.map((option) => (
              <DeliveryOptionRow
                key={option.id}
                option={option}
                tickRefused={!option.onNewQuotes && !ticksLeft}
                onEdit={edit}
              />
            ))}
            <UnspecifiedRow />
          </ul>
          {canAddOption(deliveries) ? (
            <button
              type="button"
              className="-ml-1.5 mt-1.5 flex items-center gap-1 rounded px-1.5 py-1 text-xs text-gray-500 hover:bg-gray-100 hover:text-gray-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 dark:text-zinc-300 dark:hover:bg-zinc-700"
              onClick={() => edit(withNewOption, crypto.randomUUID())}
            >
              <PlusIcon className="size-3" aria-hidden />
              Delivery option
            </button>
          ) : null}
        </>
      ) : null}
    </section>
  )
}
