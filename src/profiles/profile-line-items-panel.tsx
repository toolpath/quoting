import { PlusIcon, XIcon } from '@phosphor-icons/react'
import { Button, Combobox, HelpPopover, IconButton, Input, Tooltip, cn } from '@toolpath/ui'
import { useId, useRef, useState, type FC, type ReactNode } from 'react'
import { useAccountCurrency } from '../account/currency-context'
import { currencyFor } from '../common/currencies'
import { Note } from '../common/note'
import { DocsLink } from '../docs/docs-link'
import {
  MAX_PROFILE_LINE_ITEM_AMOUNT,
  MAX_PROFILE_LINE_ITEM_NAME,
  MAX_PROFILE_LINE_ITEMS,
  parseProfileLineItems,
  type ProfileLineItem,
} from '../estimate/profile-line-items'

export type ProfileLineItemDraft = Omit<ProfileLineItem, 'amount'> & { amount: string }

const SCOPE_OPTIONS = {
  perPart: { id: 'perPart', name: 'Each part' },
  quote: { id: 'quote', name: 'Entire job' },
} as const
const SCOPES = Object.values(SCOPE_OPTIONS)

/** What Apply to chooses, as the help beside Default line items says it. */
export const LINE_ITEM_SCOPES_HELP =
  'Each part adds the item to every part’s estimate. Entire job adds it once, as an additional charge on the quote.'

const COLUMNS = 'grid gap-x-3 sm:grid-cols-[minmax(0,1fr)_8rem_8rem_1.75rem]'
const LABEL = 'text-xs font-semibold text-gray-500 dark:text-zinc-300'

export const asProfileLineItemDrafts = (
  items: ReadonlyArray<ProfileLineItem>,
): Array<ProfileLineItemDraft> =>
  items.map(({ id, name, amount, scope }) => ({ id, name, amount: amount.toFixed(2), scope }))

export const parseProfileLineItemDrafts = (draft: ReadonlyArray<ProfileLineItemDraft>) =>
  parseProfileLineItems(draft.map((item) => ({ ...item, amount: Number(item.amount) })))

export const ProfileLineItemFields: FC<{
  draft: ReadonlyArray<ProfileLineItemDraft>
  disabled?: boolean
  actions?: ReactNode
  onChange: (next: Array<ProfileLineItemDraft>) => void
}> = ({ draft, disabled = false, actions, onChange }) => {
  const [, symbol, , prefixed] = currencyFor(useAccountCurrency().currency)
  const fieldId = useId()
  const focusName = useRef<string | null>(null)
  const edit = (id: string, patch: Partial<ProfileLineItemDraft>) =>
    onChange(draft.map((item) => (item.id === id ? { ...item, ...patch } : item)))

  const add = () => {
    const id = crypto.randomUUID()
    focusName.current = id
    onChange([...draft, { id, name: '', amount: '0.00', scope: 'perPart' }])
  }

  return (
    <>
      {draft.length > 0 ? (
        <>
          <div
            aria-hidden
            className={cn(
              COLUMNS,
              LABEL,
              'hidden border-b border-gray-200 pb-1 sm:grid dark:border-zinc-700',
            )}
          >
            <span>Item</span>
            <span>Amount</span>
            <span>Apply to</span>
          </div>
          <ul>
            {draft.map((item, index) => (
              <li
                key={item.id}
                className={cn(
                  COLUMNS,
                  'relative grid-cols-2 items-end gap-y-2 border-b border-gray-100 py-2 sm:min-h-10 sm:items-center sm:py-1 dark:border-zinc-700',
                )}
              >
                <label
                  htmlFor={`${fieldId}-name-${item.id}`}
                  className="col-span-2 grid min-w-0 gap-1 pr-8 sm:col-span-1 sm:pr-0"
                >
                  <span className={cn(LABEL, 'sm:sr-only')}>Item</span>
                  <Input
                    id={`${fieldId}-name-${item.id}`}
                    name={`${fieldId}-name-${item.id}`}
                    aria-label={`Name for item ${index + 1}`}
                    placeholder="Item name"
                    variant="secondary"
                    size="md"
                    maxLength={MAX_PROFILE_LINE_ITEM_NAME}
                    disabled={disabled}
                    value={item.name}
                    onValueChange={(name) => edit(item.id, { name: name ?? '' })}
                    ref={(input) => {
                      if (input && focusName.current === item.id) {
                        focusName.current = null
                        input.focus()
                      }
                    }}
                  />
                </label>
                <label htmlFor={`${fieldId}-amount-${item.id}`} className="grid min-w-0 gap-1">
                  <span className={cn(LABEL, 'sm:sr-only')}>Amount</span>
                  <Input
                    id={`${fieldId}-amount-${item.id}`}
                    name={`${fieldId}-amount-${item.id}`}
                    aria-label={`Amount for item ${index + 1}`}
                    className="profile-line-item-amount"
                    variant="secondary"
                    size="md"
                    type="number"
                    inputMode="decimal"
                    min={0}
                    max={MAX_PROFILE_LINE_ITEM_AMOUNT}
                    step="0.01"
                    prefix={prefixed ? symbol : undefined}
                    suffix={prefixed ? undefined : symbol}
                    textEnd
                    disabled={disabled}
                    value={item.amount}
                    onValueChange={(amount) => edit(item.id, { amount: amount ?? '' })}
                  />
                </label>
                <div
                  role="group"
                  aria-label={`Apply to for item ${index + 1}`}
                  className="grid min-w-0 gap-1"
                >
                  <span aria-hidden className={cn(LABEL, 'sm:hidden')}>
                    Apply to
                  </span>
                  <Combobox
                    items={SCOPES}
                    value={SCOPE_OPTIONS[item.scope]}
                    itemToStringLabel={(scope) => scope.name}
                    itemToStringValue={(scope) => scope.id}
                    disabled={disabled}
                    size="md"
                    variant="secondary"
                    onValueChange={(scope) => {
                      if (scope) {
                        edit(item.id, { scope: scope.id })
                      }
                    }}
                  >
                    <Combobox.Button />
                    <Combobox.Popover>
                      <Combobox.List>
                        {SCOPES.map((scope) => (
                          <Combobox.Item key={scope.id} value={scope}>
                            {scope.name}
                          </Combobox.Item>
                        ))}
                      </Combobox.List>
                    </Combobox.Popover>
                  </Combobox>
                </div>
                <div className="absolute right-0 top-7 sm:static">
                  <Tooltip tip="Remove line item">
                    <IconButton
                      type="button"
                      variant="muted"
                      size="md"
                      disabled={disabled}
                      aria-label={`Remove item ${index + 1}`}
                      onClick={() => onChange(draft.filter((row) => row.id !== item.id))}
                    >
                      <XIcon weight="bold" aria-hidden />
                    </IconButton>
                  </Tooltip>
                </div>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={disabled || draft.length >= MAX_PROFILE_LINE_ITEMS}
          onClick={add}
        >
          <span className="flex items-center gap-1 whitespace-nowrap">
            <PlusIcon className="size-3 shrink-0" aria-hidden />
            Add line item
          </span>
        </Button>
        {actions}
      </div>
    </>
  )
}

export const ProfileLineItemsPanel: FC<{
  profileName: string
  items: ReadonlyArray<ProfileLineItem>
  onSave: (next: Array<ProfileLineItem>) => void
}> = ({ profileName, items, onSave }) => {
  const [draft, setDraft] = useState(() => asProfileLineItemDrafts(items))
  const [error, setError] = useState<string | null>(null)
  const changed = JSON.stringify(draft) !== JSON.stringify(asProfileLineItemDrafts(items))

  const save = () => {
    const next = parseProfileLineItemDrafts(draft)
    if (!next) {
      setError('Enter a name and a valid amount for every line item.')
      return
    }
    setDraft(asProfileLineItemDrafts(next))
    setError(null)
    onSave(next)
  }

  return (
    <section
      aria-label={`Default line items for ${profileName}`}
      className="mx-3 my-2 rounded-lg border border-gray-100 bg-gray-50 px-4 py-3 text-sm text-gray-600 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
    >
      <div className="mb-2 flex items-center gap-1">
        <h3 className="font-semibold">Default line items</h3>
        <HelpPopover label="About default line items" size="sm">
          {LINE_ITEM_SCOPES_HELP} <DocsLink place="settings/estimates#default-line-items" />
        </HelpPopover>
      </div>
      <ProfileLineItemFields
        draft={draft}
        onChange={(next) => {
          setDraft(next)
          setError(null)
        }}
        actions={
          changed ? (
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => {
                  setDraft(asProfileLineItemDrafts(items))
                  setError(null)
                }}
              >
                Cancel
              </Button>
              <Button type="button" size="sm" variant="success" onClick={save}>
                Save line items
              </Button>
            </div>
          ) : null
        }
      />
      {error ? (
        <Note kind="attention" role="alert" className="mt-2">
          {error}
        </Note>
      ) : null}
    </section>
  )
}
