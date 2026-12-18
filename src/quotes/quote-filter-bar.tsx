import { Popover } from '@base-ui/react/popover'
import { CaretDownIcon, CheckIcon, PencilSimpleIcon, XIcon } from '@phosphor-icons/react'
import { Button, cn, Combobox, DateRangePicker, IconButton, Menu } from '@toolpath/ui'
import { useCallback, useEffect, useRef, useState, type FC, type ReactNode, type Ref } from 'react'
import { useSearchParams } from 'react-router'
import { fetchTags, type Customer } from '../api'
import { dropdownProps } from '../common/modal'
import { useProfiles } from '../profiles/use-profiles'
import { ManageTags } from './manage-tags'
import {
  CREATED_PRESETS,
  hasFilters,
  LIST_STATUSES,
  NO_FILTERS,
  readQuoteFilters,
  withQuoteFilters,
  type CreatedPreset,
  type ListStatus,
  type QuoteFilters,
} from './quote-filters'
import { QUOTE_STATUS_LABELS } from './quote-status'
import { TAG_SWATCH } from './quote-tags'
import { useCustomers } from './use-customers'

const LIST_STATUS_LABELS: Record<ListStatus, string> = {
  'not-sent': 'Not sent',
  sent: QUOTE_STATUS_LABELS.sent,
  won: QUOTE_STATUS_LABELS.won,
  lost: QUOTE_STATUS_LABELS.lost,
}

const CREATED_LABELS: Record<CreatedPreset, string> = {
  today: 'Today',
  last_7_days: 'Last 7 days',
  last_30_days: 'Last 30 days',
  last_12_months: 'Last 12 months',
}

/** A filter's dropdown button, the height of the search box, lit while it filters. */
const FilterButton: FC<{
  label: string
  active: boolean
  children: ReactNode
  ref?: Ref<HTMLButtonElement>
}> = ({ label, active, children, ref, ...props }) => (
  <button
    ref={ref}
    type="button"
    aria-label={label}
    {...props}
    className={cn(
      'flex h-6 min-w-0 max-w-48 items-center gap-1 rounded border px-2 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-info/75',
      active
        ? 'border-info bg-info/10 text-info dark:bg-info/20'
        : 'border-gray-200 bg-white text-gray-400 hover:border-gray-300 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300',
    )}
  >
    <span className="truncate">{children}</span>
    <CaretDownIcon aria-hidden className="size-3 shrink-0" />
  </button>
)

/** A menu row's leading mark, one width for every row so their words line up. */
const MenuMark: FC<{ children: ReactNode }> = ({ children }) => (
  <span aria-hidden className="flex size-3.5 shrink-0 items-center justify-center">
    {children}
  </span>
)

// The calendar's month names are English, so a range's summary is too, as the kit's own picker says it.
const rangeFormat = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
})

/** "Oct 1 – 31, 2026": days on the calendar, read as the calendar's own. */
const formatRange = (from: string, to: string): string =>
  rangeFormat.formatRange(new Date(`${from}T00:00:00Z`), new Date(`${to}T00:00:00Z`))

const CreatedChoice: FC<{ checked: boolean; onClick: () => void; children: ReactNode }> = ({
  checked,
  onClick,
  children,
}) => (
  <button
    type="button"
    role="radio"
    aria-checked={checked}
    onClick={onClick}
    className="flex w-full items-center gap-2 px-2 py-1 text-left font-body text-xs font-medium text-gray-500 outline-none hover:bg-gray-50 focus-visible:bg-gray-50 dark:text-zinc-100 dark:hover:bg-zinc-800 dark:focus-visible:bg-zinc-800"
  >
    <CheckIcon
      weight="bold"
      aria-hidden
      className={cn('size-3.5 shrink-0 text-info', !checked && 'invisible')}
    />
    {children}
  </button>
)

/** One dropdown, the calendar inside it for Custom range, so the header keeps one Created button. */
const CreatedFilter: FC<{
  filters: QuoteFilters
  apply: (change: Partial<QuoteFilters>) => void
}> = ({ filters, apply }) => {
  const [open, setOpen] = useState(false)
  /** Custom range chosen, its days still to pick: nothing changes until they are. */
  const [picking, setPicking] = useState(false)
  const range = filters.from && filters.to ? { from: filters.from, to: filters.to } : null
  const custom = picking || range !== null
  const label = filters.created
    ? CREATED_LABELS[filters.created]
    : range
      ? formatRange(range.from, range.to)
      : 'All time'
  const choose = (change: Partial<QuoteFilters>) => {
    apply(change)
    setPicking(false)
    setOpen(false)
  }
  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) {
          setPicking(false)
        }
      }}
    >
      <Popover.Trigger
        nativeButton
        render={
          <FilterButton
            label={`Filter by created: ${label}`}
            active={filters.created !== null || range !== null}
          >
            {`Created: ${label}`}
          </FilterButton>
        }
      />
      <Popover.Portal>
        <Popover.Positioner
          className="z-50 outline-none"
          side="bottom"
          align="start"
          sideOffset={4}
        >
          <Popover.Popup
            {...dropdownProps}
            aria-label="Created"
            className="w-60 rounded border border-gray-100 bg-white py-1 shadow-lg outline-none dark:border-zinc-800 dark:bg-zinc-900"
          >
            <div role="radiogroup" aria-label="Created">
              {[null, ...CREATED_PRESETS].map((preset) => (
                <CreatedChoice
                  key={preset ?? 'all'}
                  checked={!custom && filters.created === preset}
                  onClick={() => choose({ created: preset, from: null, to: null })}
                >
                  {preset ? CREATED_LABELS[preset] : 'All time'}
                </CreatedChoice>
              ))}
              <CreatedChoice checked={custom} onClick={() => setPicking(true)}>
                Custom range
              </CreatedChoice>
            </div>
            {custom ? (
              <div className="mx-2 mt-1 border-t border-gray-100 pt-2 pb-1 dark:border-zinc-800">
                <DateRangePicker
                  label="Created between"
                  placeholder="Pick the days"
                  size="md"
                  variant="secondary"
                  value={range}
                  onValueChange={({ from, to }) => choose({ created: null, from, to })}
                />
              </div>
            ) : null}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}

export const QuoteFilterBar: FC<{
  /** The workspace's tags changed: the quotes showing them are read again. */
  onTagsChanged: () => void
}> = ({ onTagsChanged }) => {
  const [searchParams, setSearchParams] = useSearchParams()
  const filters = readQuoteFilters(searchParams)
  const tags = useProfiles(fetchTags)
  const tagButton = useRef<HTMLButtonElement | null>(null)
  const [managing, setManaging] = useState(false)
  const { customers, loading: customersLoading } = useCustomers()

  const apply = useCallback(
    (change: Partial<QuoteFilters>, options?: { replace: boolean }) =>
      setSearchParams(
        (previous) => withQuoteFilters(previous, { ...readQuoteFilters(previous), ...change }),
        options,
      ),
    [setSearchParams],
  )

  // A tag deleted since it was ticked, or named by an old link, would filter the list to nothing
  // with no way to untick it, so once the tags are in, only theirs stay in the address.
  useEffect(() => {
    const { tagIds } = readQuoteFilters(searchParams)
    const known = tagIds.filter((id) => tags.profiles.some((tag) => tag.id === id))
    if (!tags.loading && !tags.error && known.length < tagIds.length) {
      apply({ tagIds: known }, { replace: true })
    }
  }, [tags.loading, tags.error, tags.profiles, searchParams, apply])

  const chosenTags = tags.profiles.filter((tag) => filters.tagIds.includes(tag.id))
  const tagLabel =
    filters.tagIds.length === 0
      ? 'Tags'
      : chosenTags.length === 1 && filters.tagIds.length === 1
        ? chosenTags[0]!.name
        : `${filters.tagIds.length} ${filters.tagIds.length === 1 ? 'tag' : 'tags'}`
  const customer = customers.find((each) => each.id === filters.customerId) ?? null

  return (
    <div
      role="group"
      aria-label="Filters"
      data-tour="quote-filters"
      className="mb-4 flex flex-wrap items-center gap-2"
    >
      {/*
        Read again as it opens: a tag may have been made from a row since. Managing the tags starts
        here too, at the top, so there is one Tags control rather than two.
      */}
      <Menu onOpenChange={(open) => (open ? tags.reload() : undefined)}>
        <Menu.Trigger
          nativeButton
          render={
            <FilterButton
              ref={tagButton}
              label={`Filter by tag: ${tagLabel}`}
              active={filters.tagIds.length > 0}
            >
              {tagLabel}
            </FilterButton>
          }
        />
        <Menu.Popover align="start" className="min-w-44">
          <Menu.Item onClick={() => setManaging(true)}>
            <span className="flex items-center gap-2">
              <MenuMark>
                <PencilSimpleIcon className="size-3.5" />
              </MenuMark>
              Manage tags…
            </span>
          </Menu.Item>
          <Menu.Divider />
          {tags.profiles.length === 0 ? (
            <Menu.Item disabled>
              {tags.loading ? 'Loading…' : (tags.error ?? 'No tags yet')}
            </Menu.Item>
          ) : (
            tags.profiles.map((tag) => {
              const ticked = filters.tagIds.includes(tag.id)
              return (
                <Menu.Item
                  key={tag.id}
                  closeOnClick={false}
                  role="menuitemcheckbox"
                  aria-checked={ticked}
                  onClick={() =>
                    apply({
                      tagIds: ticked
                        ? filters.tagIds.filter((id) => id !== tag.id)
                        : [...filters.tagIds, tag.id],
                    })
                  }
                >
                  <span className="flex min-w-0 flex-1 items-center gap-2">
                    <MenuMark>
                      <span className={cn('size-2.5 rounded-full', TAG_SWATCH[tag.color])} />
                    </MenuMark>
                    <span className="truncate">{tag.name}</span>
                    <CheckIcon
                      weight="bold"
                      aria-hidden
                      className={cn('ml-auto size-3.5 shrink-0 text-info', !ticked && 'invisible')}
                    />
                  </span>
                </Menu.Item>
              )
            })
          )}
        </Menu.Popover>
      </Menu>
      <ManageTags
        open={managing}
        onOpenChange={setManaging}
        anchor={tagButton}
        onChanged={() => {
          tags.reload()
          onTagsChanged()
        }}
      />

      <Menu>
        <Menu.Trigger
          nativeButton
          render={
            <FilterButton
              label={`Filter by status: ${filters.status ? LIST_STATUS_LABELS[filters.status] : 'All statuses'}`}
              active={filters.status !== null}
            >
              {filters.status ? LIST_STATUS_LABELS[filters.status] : 'Status'}
            </FilterButton>
          }
        />
        <Menu.Popover className="min-w-40">
          {[null, ...LIST_STATUSES].map((status) => (
            <Menu.Item
              key={status ?? 'all'}
              role="menuitemradio"
              aria-checked={filters.status === status}
              onClick={() => apply({ status })}
            >
              <span className="flex items-center gap-2">
                <CheckIcon
                  weight="bold"
                  aria-hidden
                  className={cn('size-3.5 text-info', filters.status !== status && 'invisible')}
                />
                {status ? LIST_STATUS_LABELS[status] : 'All statuses'}
              </span>
            </Menu.Item>
          ))}
        </Menu.Popover>
      </Menu>

      <div className="flex items-center gap-0.5">
        <div className="w-44">
          <Combobox<Customer>
            items={customers}
            value={customer}
            onValueChange={(next) => apply({ customerId: next?.id ?? null })}
            itemToStringLabel={(each) => each.name}
            itemToStringValue={(each) => each.id}
            isItemEqualToValue={(a, b) => a.id === b.id}
            disabled={customersLoading}
            size="md"
            variant="secondary"
          >
            <Combobox.Button placeholder="Customer" />
            <Combobox.Input placeholder="Search customers…" />
            <Combobox.Popover>
              <Combobox.List>
                {(each: Customer) => (
                  <Combobox.Item key={each.id} value={each}>
                    <span className="truncate">{each.name}</span>
                  </Combobox.Item>
                )}
              </Combobox.List>
              <Combobox.Empty>No customers found.</Combobox.Empty>
            </Combobox.Popover>
          </Combobox>
        </div>
        {filters.customerId ? (
          <IconButton
            aria-label="Clear customer filter"
            variant="muted"
            size="md"
            onClick={() => apply({ customerId: null })}
          >
            <XIcon aria-hidden />
          </IconButton>
        ) : null}
      </div>

      <CreatedFilter filters={filters} apply={apply} />

      {hasFilters(filters) ? (
        <Button variant="muted" size="sm" onClick={() => apply(NO_FILTERS)}>
          Clear filters
        </Button>
      ) : null}
    </div>
  )
}
