import {
  CalendarBlankIcon,
  DotsThreeVerticalIcon,
  EnvelopeSimpleIcon,
  FlagIcon,
  PlusIcon,
} from '@phosphor-icons/react'
import { Button, Card, Dialog, EmptyState, IconButton, Menu, Toast, Tooltip } from '@toolpath/ui'
import { useCallback, useEffect, useMemo, useRef, useState, type FC } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { deleteQuote, fetchQuotes, type QuoteListPage, type QuoteSummary } from '../api'
import { Avatar } from '../common/avatar'
import { formatDate, formatDue } from '../common/dates'
import { Paginated } from '../common/paginated'
import { failed, reason } from '../common/toast-message'
import { SearchInput } from '../common/search-input'
import { LIST_ROW, onListKeyDown } from '../common/list-nav'
import { formatDuration } from '../estimate/duration'
import { TotalFigure } from './part-figure-cells'
import { formatCostTotal } from './part-figures'
import { usePartFigures, type FiguresState } from './use-part-figures'
import { usePartEvents } from './use-quote-part-events'
import { DeleteQuoteDialog } from './delete-quote-dialog'
import { partMade, quotedParts } from '@toolpath/quoting'
import { markedParts, nothingUploaded, quoteCounts } from './assembly-rows'
import { signOffProgress } from './quote-route'
import { QuoteStatusSelect } from './quote-status-select'
import { NewQuoteModal } from './new-quote-modal'
import { uploaded } from './uploaded-toast'
import { UploadPartModal } from './upload-part-modal'
import { Loading } from '../common/loading'
import { QuoteFilterBar } from './quote-filter-bar'
import { hasFilters, NO_FILTERS, readQuoteFilters, withQuoteFilters } from './quote-filters'
import { QuoteRowTags } from './quote-tags'
import { tourAnchor, useOfferTour, type PageTourStep } from '../common/tours'

/**
 * The dashboard's tour: what the filters and the search take, what a row's Quote ID gives, and
 * what moving a status does.
 */
const DASHBOARD_TOUR: ReadonlyArray<PageTourStep> = [
  {
    id: 'filters',
    anchor: tourAnchor('quote-filters'),
    title: 'Filters',
    body: 'Narrow the list by tag, status or customer; the Tags menu’s Manage tags… edits your tags. Filters stay in the address, so a filtered list can be bookmarked.',
    align: 'start',
    docs: 'quotes#find',
  },
  {
    id: 'quote-id',
    anchor: tourAnchor('quote-id'),
    title: 'Quote ID',
    body: 'Hover a row for + to add a tag; a tag’s × removes it. A quote with no parts shows + under Parts to upload them.',
    docs: 'quotes#tags',
  },
  {
    id: 'status',
    anchor: tourAnchor('quote-status'),
    title: 'Status',
    body: 'Moving a quote off New approves every part not approved yet. Mark Sent only records that it went out; it sends nothing.',
    align: 'end',
    docs: 'quotes',
  },
]

/**
 * The columns the header and every row share, so they line up without a table element.
 *
 * Only from `sm` up. Narrower than that an eight-column table has about thirty pixels a column, so
 * the row stacks instead: the customer and the menu on the first line, everything else beneath —
 * which is why the header is hidden there too, having nothing left to label. Ported from the
 * Portal, whose lists do the same.
 */
const COLUMNS =
  'sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,0.6fr)_minmax(0,1fr)_minmax(0,1.1fr)_minmax(0,1.2fr)_minmax(0,1fr)_1.5rem] items-center gap-x-4 gap-y-2'

/** Where a cell sits once stacked: its own line, under the customer rather than beside it. */
const STACKED = 'col-start-1 pl-12 sm:pl-0'

/** The parts a quote's totals add up: those on it, made — not set to No quote, nor counted 0. */
const madeParts = (parts: QuoteSummary['parts']) => quotedParts(parts).filter(partMade)

/**
 * What the quote offers, counted by assembly (`quoteCounts`), and beneath, only when there are any,
 * how many of its parts are flagged and how many assemblies are left off it.
 */
const QuotedCount: FC<{ parts: QuoteSummary['parts'] }> = ({ parts }) => {
  const { quoted, left, flagged, word } = quoteCounts(parts)
  return (
    <span className="tabular-nums">
      <span className="block text-gray-600 dark:text-zinc-100">
        {quoted}
        <span className="sm:sr-only">{` ${word}${quoted === 1 ? '' : 's'}`}</span>
      </span>
      {flagged > 0 ? (
        <span className="flex items-center gap-1 text-xs font-medium text-orange-600 dark:text-orange-400">
          <FlagIcon weight="fill" className="size-3 shrink-0" aria-hidden />
          {`${flagged} flagged`}
        </span>
      ) : null}
      {left > 0 ? (
        <span className="block text-xs text-gray-300 dark:text-zinc-400">{`${left} no quote`}</span>
      ) : null}
    </span>
  )
}

const Row: FC<{
  quote: QuoteSummary
  figures: ReadonlyMap<string, FiguresState>
  onChanged: () => void
  onAddParts: (quoteId: string) => void
}> = ({ quote, figures, onChanged, onAddParts }) => {
  const due = formatDue(quote.dueAt)
  /** The row's tag search, opened from its + or from Tags… in its menu. */
  const [tagging, setTagging] = useState(false)

  return (
    <div className="border-b border-gray-100 last:border-0 dark:border-zinc-800">
      <div className="group/row relative hover:bg-gray-50 dark:hover:bg-zinc-800/50">
        {/*
          The link covers the line rather than wrapping it: the line also holds a menu, and a
          button inside an anchor is invalid markup that browsers and screen readers disagree
          about. The overlay sits under the menu's own stacking context, so the menu still takes
          its clicks.
        */}
        <Link
          {...LIST_ROW}
          to={`/quotes/${quote.id}`}
          className="absolute inset-0 z-0 rounded-none focus-visible:ring-2 focus-visible:ring-info/75 focus-visible:outline-none"
          aria-label={`Quote ${quote.reference ?? 'with no ID'} for ${quote.customer.name}`}
        />
        <div className={`grid grid-cols-[1fr_auto] ${COLUMNS} pointer-events-none py-3 pl-4 pr-1`}>
          <div className="col-start-1 row-start-1 flex min-w-0 items-center gap-3 sm:row-start-auto">
            <Avatar id={quote.customer.id} name={quote.customer.name} />
            <div className="min-w-0">
              <div className="truncate font-medium text-gray-600 dark:text-zinc-100">
                {quote.customer.name}
              </div>
              {quote.customer.email ? (
                <div className="flex min-w-0 items-center gap-1 text-xs text-gray-300 dark:text-zinc-400">
                  <EnvelopeSimpleIcon className="size-3 shrink-0" aria-hidden />
                  <span className="truncate">{quote.customer.email}</span>
                </div>
              ) : null}
            </div>
          </div>

          {/* A quote the shop has not numbered shows a dash, rather than an invented number. */}
          <div
            data-tour="quote-id"
            className={`${STACKED} sm:col-start-2 text-sm text-gray dark:text-zinc-300`}
          >
            <QuoteRowTags
              quoteId={quote.id}
              name={quote.reference ?? quote.customer.name}
              tags={quote.tags}
              onChanged={onChanged}
              open={tagging}
              onOpenChange={setTagging}
            >
              {quote.reference ?? (
                <span className="text-gray-200 dark:text-zinc-600">
                  <span aria-hidden>&mdash;</span>
                  <span className="sr-only">No quote ID</span>
                </span>
              )}
            </QuoteRowTags>
          </div>

          <div className={`${STACKED} sm:col-start-3 flex items-center gap-2 text-sm`}>
            {/*
              An empty quote offers the thing it is missing rather than reporting that it is
              missing. An ordinary pill button, in the column where its count would be.
            */}
            {nothingUploaded(quote.parts) ? (
              <Tooltip tip="Upload parts">
                <Button
                  shape="pill"
                  onClick={() => onAddParts(quote.id)}
                  aria-label={`Add parts to ${quote.reference ?? quote.customer.name}`}
                  // Re-enables pointer events the row-wide link overlay turned off beneath it.
                  className="pointer-events-auto relative z-10 py-2 px-2"
                >
                  <PlusIcon className="size-4 text-white" weight="bold" aria-hidden />
                </Button>
              </Tooltip>
            ) : (
              <QuotedCount parts={quote.parts} />
            )}
          </div>

          <div className={`${STACKED} sm:col-start-4`}>
            <div className="text-sm">
              <TotalFigure parts={madeParts(quote.parts)} figures={figures}>
                {(total) => formatDuration(total.secondsTotal, { maxUnit: 'h', minUnit: 'm' })}
              </TotalFigure>
            </div>
          </div>

          <div className={`${STACKED} sm:col-start-5`}>
            <div className="text-sm">
              <TotalFigure parts={madeParts(quote.parts)} figures={figures}>
                {(total) => formatCostTotal(total.costTotal)}
              </TotalFigure>
            </div>
          </div>

          <div className={`${STACKED} sm:col-start-6 text-sm`}>
            <div className="text-gray-600 dark:text-zinc-100">{formatDate(quote.createdAt)}</div>
            {due ? (
              <div className="flex items-center gap-1 text-xs text-gray-300 dark:text-zinc-400">
                <CalendarBlankIcon className="size-3 shrink-0" aria-hidden />
                {due}
              </div>
            ) : null}
          </div>

          <div className={`${STACKED} sm:col-start-7`}>
            <QuoteStatusSelect
              quoteId={quote.id}
              status={quote.status}
              // The parts being quoted: a quote whose every part is No quote, or not marked, has
              // nothing to send.
              partCount={markedParts(quotedParts(quote.parts)).length}
              unapproved={{
                count: signOffProgress(quote.parts).outstanding,
                word: quoteCounts(quote.parts).word,
              }}
              // The list holds the open revision without its id; the change reads it when made.
              revision={null}
              onChanged={onChanged}
            />
          </div>

          {/* Re-enables pointer events the row-wide overlay turned off for everything under it.
              Stacked, it stays on the first line beside the customer rather than dropping to the
              bottom of the card. */}
          <div className="pointer-events-auto relative z-10 col-start-2 row-start-1 sm:col-start-8 sm:row-start-auto">
            <QuoteMenu
              quote={quote}
              onChanged={onChanged}
              onAddParts={onAddParts}
              onTags={() => setTagging(true)}
            />
          </div>
        </div>
      </div>
    </div>
  )
}

const QuoteMenu: FC<{
  quote: QuoteSummary
  onChanged: () => void
  onAddParts: (quoteId: string) => void
  /** Opens the row's tag search: the way to tag a quote that needs no hover. */
  onTags: () => void
}> = ({ quote, onChanged, onAddParts, onTags }) => {
  const { confirm } = Dialog.useDialog()
  const toasts = Toast.useToastManager()
  /** Tags… hands focus to the row's search, so the menu must not take it back as it closes. */
  const toTags = useRef(false)

  const remove = async () => {
    const confirmed = await confirm(
      <DeleteQuoteDialog reference={quote.reference} customer={quote.customer.name} />,
    )
    if (!confirmed) {
      return
    }
    try {
      await deleteQuote(quote.id)
      onChanged()
    } catch (err) {
      toasts.add(failed('Quote not deleted', reason(err, 'Could not delete the quote.')))
    }
  }

  return (
    <Menu
      onOpenChange={(open) => {
        if (open) {
          toTags.current = false
        }
      }}
    >
      <Menu.Trigger>
        <IconButton
          aria-label={`Actions for ${quote.reference ?? quote.customer.name}`}
          variant="muted"
          size="lg"
        >
          <DotsThreeVerticalIcon weight="bold" />
        </IconButton>
      </Menu.Trigger>
      <Menu.Popover className="min-w-44" finalFocus={() => !toTags.current}>
        {/*
          Also reachable from the (+) in the Parts column, but only while a quote has none — this
          is the way in once it has some, without opening the quote to get there.
        */}
        <Menu.Item onClick={() => onAddParts(quote.id)}>Upload parts</Menu.Item>
        <Menu.Item
          onClick={() => {
            toTags.current = true
            onTags()
          }}
        >
          Tags…
        </Menu.Item>
        <Menu.Divider />
        {/*
          Confirmed in a dialog rather than done from the menu, because this is the one item here
          that cannot be undone by picking another one.
        */}
        <Menu.Item onClick={() => void remove()}>
          <span className="text-danger">Delete</span>
        </Menu.Item>
      </Menu.Popover>
    </Menu>
  )
}

/**
 * Every quote this organization has, newest first.
 *
 * The page, the search and the filters live in the URL rather than in state, so a listing can be
 * linked to, reloaded, and walked back through with the Back button. `reload` is a counter rather
 * than a refetch call: bumping it re-runs the same effect the URL drives, so there is one path that
 * loads this page instead of two that have to agree.
 */
export const Dashboard: FC = () => {
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()
  const page = Number(searchParams.get('page') ?? '1')
  const search = searchParams.get('q') ?? ''
  const filters = useMemo(() => readQuoteFilters(searchParams), [searchParams])
  const filtered = hasFilters(filters)

  const [data, setData] = useState<QuoteListPage | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let cancelled = false
    fetchQuotes(Number.isInteger(page) && page >= 1 ? page : 1, search, filters)
      .then((next) => {
        if (!cancelled) {
          setData(next)
          setError(null)
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Could not load quotes.')
        }
      })
    return () => {
      cancelled = true
    }
  }, [page, search, filters, reload])

  const onChanged = useCallback(() => setReload((count) => count + 1), [])
  /*
    Every part on the page, priced — what each row totals. Taken as stored rather
    than refreshed from Toolpath: a page of quotes is a couple of hundred parts, and a part nobody
    has opened reads as not priced yet rather than sending a request to Toolpath for each.
  */
  const allParts = useMemo(() => data?.quotes.flatMap((quote) => quote.parts) ?? [], [data])
  const { figures } = usePartFigures(allParts)
  // The quotes on the page as their parts move on: the page is read again when one does.
  const revisionIds = useMemo(
    () => data?.quotes.flatMap((quote) => (quote.revisionId ? [quote.revisionId] : [])) ?? [],
    [data],
  )
  usePartEvents(revisionIds, allParts, onChanged)
  /** The quote an upload is for, or null. The dashboard can add parts without opening a quote. */
  const [uploadingTo, setUploadingTo] = useState<string | null>(null)
  const toasts = Toast.useToastManager()
  // Quotes or none: with none, the steps about a row are left out.
  useOfferTour('dashboard', DASHBOARD_TOUR, true)

  return (
    // The page owns its scrolling now that the window does not: the list is what grows here.
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-6xl px-6 py-10">
        {uploadingTo ? (
          <UploadPartModal
            quoteId={uploadingTo}
            onClose={() => setUploadingTo(null)}
            onAdded={(count) => {
              if (count > 0) {
                onChanged()
                toasts.add(uploaded(count))
              }
            }}
          />
        ) : null}
        {creating ? (
          <NewQuoteModal
            onClose={() => setCreating(false)}
            onCreated={(id) => {
              setCreating(false)
              void navigate(`/quotes/${id}`)
            }}
          />
        ) : null}

        {/*
          Three columns rather than a flex row, so the search sits in the middle of the header and
          not in the middle of whatever space the buttons happen to leave. The outer columns take
          equal shares, which is what centres the one between them.

          Too narrow for three, the search drops to a line of its own beneath the title and the
          actions — a centred 288px box does not fit beside anything on a phone.
        */}
        <div className="mb-4 grid grid-cols-[1fr_auto] items-center gap-3 sm:grid-cols-[1fr_auto_1fr] sm:gap-4">
          <h1 className=" text-lg font-bold text-gray-600 dark:text-zinc-50">Dashboard</h1>
          <div className="order-last col-span-2 sm:order-0 sm:col-span-1 sm:w-72 sm:max-w-full">
            <SearchInput placeholder="Search" />
          </div>
          <div className="flex items-center justify-end gap-2">
            <Button variant="secondary" onClick={() => setCreating(true)}>
              <span className="flex items-center gap-1">
                <PlusIcon className="size-3.5" aria-hidden />
                New Quote
              </span>
            </Button>
          </div>
        </div>

        <QuoteFilterBar onTagsChanged={onChanged} />

        <Card className="overflow-hidden">
          <div
            className={`hidden sm:grid ${COLUMNS} border-b border-gray-100 bg-gray-50 py-2.5 pl-4 pr-1 text-sm font-semibold text-gray dark:border-zinc-800 dark:bg-zinc-800/50 dark:text-zinc-300`}
          >
            <div>Customer</div>
            <div>Quote ID</div>
            <div>Parts</div>
            <div>Machining</div>
            <div>Total Cost</div>
            <div>Dates</div>
            <div>Status</div>
            {/* The menu's column, fixed in the track so this spacer cannot size it differently
                from the button in the rows. */}
            <div />
          </div>

          {error ? (
            <p role="alert" className="p-6 text-sm text-danger">
              {error}
            </p>
          ) : null}

          {!error && data === null ? <Loading /> : null}

          {data?.quotes.length === 0 ? (
            <EmptyState
              title={search || filtered ? 'No quotes found' : 'No quotes yet'}
              description={
                search
                  ? `Nothing matches “${search}”${filtered ? ' with these filters' : ''}.`
                  : filtered
                    ? 'No quotes match these filters.'
                    : 'Create your first quote to start estimating.'
              }
              // Only when there is one thing to do. A search that found nothing is fixed by
              // changing the search, not by starting a quote; filters, by clearing them.
              action={
                filtered ? (
                  <Button
                    onClick={() =>
                      setSearchParams((previous) => withQuoteFilters(previous, NO_FILTERS))
                    }
                  >
                    Clear filters
                  </Button>
                ) : search ? undefined : (
                  <Button onClick={() => setCreating(true)}>New Quote</Button>
                )
              }
            />
          ) : null}

          <div role="presentation" onKeyDown={onListKeyDown}>
            {data?.quotes.map((quote) => (
              <Row
                key={quote.id}
                quote={quote}
                figures={figures}
                onChanged={onChanged}
                onAddParts={setUploadingTo}
              />
            ))}
          </div>
        </Card>

        {data ? (
          <Paginated
            page={data.page}
            pageCount={data.pageCount}
            pageSize={data.pageSize}
            total={data.total}
          />
        ) : null}
      </div>
    </div>
  )
}
