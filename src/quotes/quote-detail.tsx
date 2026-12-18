import {
  CaretLeftIcon,
  EnvelopeSimpleIcon,
  FileTextIcon,
  PhoneIcon,
  LockSimpleIcon,
  PencilSimpleIcon,
  UploadSimpleIcon,
} from '@phosphor-icons/react'
import { Button, Card, Dialog, EmptyState, Panels, Tooltip } from '@toolpath/ui'
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type FC } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router'
import { ApiError, fetchQuote, type PartSummary, type QuoteDetail as Quote } from '../api'
import { preloadable } from '../common/preloadable'
import { Avatar } from '../common/avatar'
import { formatDate } from '../common/dates'
import { Loading } from '../common/loading'
import { MessageSlot, ORDER } from '../common/message-slot'
import { LoadErrorPage, NotFoundPage } from '../common/page-error'
import { SearchInput } from '../common/search-input'
import { onListKeyDown } from '../common/list-nav'
import { useStoredLayout } from '../common/use-stored-layout'
import { CustomerModal } from './customer-modal'
import { DueDateField } from './due-date-field'
import { EstimateSettingsModal } from './estimate-settings-modal'
import { ReferenceField } from './reference-field'
import { PartEstimate } from './part-estimate'
import { AssemblyEstimatePage } from './assembly-estimate-page'
import { PurchaseOrderReview } from './purchase-order-review'
import { QuoteDocument } from './quote-document'
import { usePartEvents } from './use-quote-part-events'
import { RevisionCombobox } from './revision-combobox'
import { useRevisionParam, withRevision } from './revision-link'
import { LANES_TOUR, Timeline } from './timeline'
import { tourAnchor, useOfferTour, type PageTourStep } from '../common/tours'
import { useFlash } from './use-flash'
import { UploadPartModal } from './upload-part-modal'
import { PartDropZone } from './part-drop-zone'
import { PartFilters, PartList, PartListHeader, PartsSummary } from './part-list'
import { usePartFlags } from './part-flags'
import {
  matchesSearch,
  standingCounts,
  visibleParts,
  type PartFilter,
  type PartSort,
} from './part-sort'
import { usePartFigures } from './use-part-figures'
import { Invoice } from './invoice'
import { lockReason, type QuoteView } from './quote-view'
import {
  assemblyPath,
  canBuildQuote,
  isPartTab,
  invoicePath,
  itemStagePath,
  purchaseOrderReviewPath,
  partOpens,
  partPath,
  partStagePath,
  resolvePartRoute,
  tabFor,
  type PartTab,
  quoteDocumentPath,
  quotePath,
  signOffProgress,
} from './quote-route'
import { partMade, quotedParts } from '@toolpath/quoting'
import {
  assemblyItems,
  assemblySplit,
  itemCount,
  itemWord,
  type AssemblyItem,
} from './assembly-rows'
import { PartBar } from './part-bar'
import { GenerateQuoteDialog } from './generate-quote-dialog'
import { PlanPageBridge } from '../plan/plan-page-bridge'
import { PlanShell } from '../plan/plan-shell'
import { QuoteStatusSelect } from './quote-status-select'
import { QuoteTagsField } from './quote-tags'
import { QuoteFiles, useQuoteFiles } from './quote-files'
import { stageOf } from './quote-status'

/**
 * The part's Plan page, in a chunk of its own: it brings the plan's own panels, and nothing on the
 * quote's other pages needs them. Fetched as the quote opens (`preloadPlans`), so opening a plan,
 * or moving between a part and its assembly, never waits on it with a blank page.
 */
const { Component: PartPlan, preload: preloadPartPlan } = preloadable(
  async () => (await import('../plan/part-plan')).PartPlan,
)
/** A split assembly's Plan page with no part chosen, fetched as the part's is. */
const { Component: AssemblyPlan, preload: preloadAssemblyPlan } = preloadable(
  async () => (await import('../plan/assembly-plan')).AssemblyPlan,
)
const preloadPlans = () => {
  void preloadPartPlan().catch(() => undefined)
  void preloadAssemblyPlan().catch(() => undefined)
}

/** A stable empty list, so the hook below is not handed a new array on every render. */
const EMPTY_PARTS: Array<PartSummary> = []

/**
 * The quote summary's tour, as the eye travels: the side panel — the revision, the stages and
 * moving parts through them (`LANES_TOUR`) — then the summary's action and a part's row.
 */
const QUOTE_SUMMARY_TOUR: ReadonlyArray<PageTourStep> = [
  {
    id: 'revisions',
    anchor: tourAnchor('revisions'),
    title: 'Revisions',
    body: 'Create new revision copies the parts and their estimates forward, and the older one becomes read-only. A revision with a payment or a confirmed purchase order stays read-only.',
    side: 'right',
    docs: 'quote#revisions',
  },
  ...LANES_TOUR,
  {
    id: 'actions',
    anchor: tourAnchor('quote-actions'),
    title: 'Generate Quote',
    body: 'Opens the quote document, asking first if parts are not approved; n/m counts the approved. Drop CAD files anywhere on the parts list to add parts.',
    align: 'end',
    docs: 'quote#upload',
  },
  {
    id: 'part',
    anchor: tourAnchor('part-row'),
    title: 'Status',
    body: 'A part’s menu moves it to another stage, flags it or sets No quote, which leaves it off the quote and its documents. A flagged part can’t move on until its flag is cleared.',
    docs: 'quote',
  },
]

/**
 * What this page uses of the handle `Panels.Panel` hands back: what expands it. Written out rather
 * than derived: `@toolpath/ui`'s declarations re-export the panel types under their own names
 * inside `Panels`, which resolves each to itself and so to nothing.
 */
interface PanelHandle {
  expand: () => void
}

/** What this page reads of the size `Panels.Panel` reports, for the same reason. */
interface PanelSize {
  inPixels: number
}

/** Where the side panel opens, and how far it can be dragged before it stops being usable. */
const PANEL = {
  defaultSize: '260px',
  minSize: '200px',
  maxSize: '420px',
  /** A grip's width: the collapsed panel is a handle to pull, not a control to press. */
  collapsedSize: '20px',
}

/** {@link PANEL.collapsedSize} as a number, to compare a measured width against. */
const COLLAPSED_PIXELS = 20

/**
 * Tailwind's `sm`. Below it the side panel opens collapsed.
 *
 * On a phone the panel is two thirds of the screen, which leaves the parts list a column too
 * narrow to read — so the quote arrives showing its parts, with the panel a grip away. Read once
 * at mount rather than watched: this decides how the panel *opens*, and resizing the window is
 * not a reason to shut a panel somebody has since opened.
 */
const STACK_BELOW = 640

/**
 * One quote: who it is for and where it has got to on the left, its parts on the right.
 *
 * The two panels are resizable and the left one is the design's fixed-looking column — fixed is
 * how it opens, not what it is, so a long customer address or a narrow laptop can be dealt with
 * by dragging rather than by scrolling a clipped column.
 *
 * `?q=` filters the parts and is applied by the server, for the same reason the dashboard's is:
 * the page holds what the server sent, so filtering here would filter the wrong set once a quote
 * grows past one screen of parts. The quote's own status is always computed from all its parts,
 * so narrowing the view never changes what the quote says it is.
 */
export const QuoteDetail: FC = () => {
  const { id = '', assemblyId, partId, tab } = useParams()
  const partTab: PartTab = isPartTab(tab) ? tab : 'estimate'
  /*
    Bumped by a sign-off from the part's bar, and part of the part page's key, so the page is shown
    afresh and its own Approve Estimate reads what was just signed. Not bumped by
    anything the page does itself, which would throw away where somebody had turned the model.
  */
  const [signOffs, setSignOffs] = useState(0)
  const { pathname } = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()
  const search = searchParams.get('q') ?? ''
  // The part chosen in an assembly's page, as `partPath` names it.
  const selected = searchParams.get('part')
  // Absent means the open revision. Keeping it in the URL means a superseded revision can be
  // linked to and walked back from, the same as a page of the dashboard.
  const revision = useRevisionParam()

  const [quote, setQuote] = useState<Quote | null>(null)
  /** Why there is no quote on screen: nothing at this address, or a read that did not finish. */
  const [error, setError] = useState<{ missing: boolean; message: string } | null>(null)
  const [reload, setReload] = useState(0)
  /**
   * Bumped when the quote's estimate settings are saved here: what an assembly's Estimate page
   * re-prices every part for. Any other re-read re-reads only the parts it changed.
   */
  const [pricings, setPricings] = useState(0)
  const [editingCustomer, setEditingCustomer] = useState(false)
  const [editingEstimate, setEditingEstimate] = useState(false)
  /** The upload dialog: closed, open, or open on files dropped on the page. */
  const [uploadingPart, setUploadingPart] = useState<false | true | Array<File>>(false)
  /** The side panel, so the buttons that hide and show it can drive it directly. */
  const sidePanel = useRef<PanelHandle | null>(null)
  const holdSidePanel = useCallback((handle: PanelHandle | null) => {
    sidePanel.current = handle
  }, [])
  /** Whether the screen was too narrow for the panel when this page opened. */
  const [narrowScreen] = useState(() => window.innerWidth < STACK_BELOW)
  const [panelCollapsed, setPanelCollapsed] = useState(narrowScreen)
  /*
    Where the side panel's edge was left. Not remembered on a phone: the panel opens collapsed
    there because two thirds of the screen is not a choice anybody made, and restoring a width
    from a desktop would undo that on the one screen that cannot afford it.
  */
  const sideSplit = useStoredLayout(narrowScreen ? 'quote-side-narrow' : 'quote-side')

  useEffect(preloadPlans, [])

  useEffect(() => {
    let cancelled = false
    fetchQuote(id, revision)
      .then((next) => {
        if (!cancelled) {
          setQuote(next)
          setError(null)
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          // A quote that is not there is not a failure to read one: an id naming nothing, one
          // belonging to another organization and one that was deleted all answer 404, and all
          // three mean the same thing to the person looking — this address has no quote at it.
          setError({
            missing: err instanceof ApiError && err.status === 404,
            message: err instanceof Error ? err.message : 'Could not load the quote.',
          })
        }
      })
    return () => {
      cancelled = true
    }
  }, [id, revision, reload])

  const refresh = useCallback(() => setReload((count) => count + 1), [])
  /**
   * Show the open part afresh as well as re-reading the quote: after a sign-off, or once an update
   * has started — its page was keyed to what it showed, and that is out of date now.
   */
  const showAfresh = useCallback(() => {
    setSignOffs((count) => count + 1)
    refresh()
  }, [refresh])

  const quoteFiles = useQuoteFiles(id, quote?.revision.id ?? null)

  // Every part as the server moves it on: the quote is read again whenever one's state changes.
  const updatesStopped = usePartEvents(
    quote ? [quote.revision.id] : [],
    quote?.parts ?? EMPTY_PARTS,
    refresh,
  )

  /*
    The parts the document prices, kept as the same array while they are the same parts. The
    document reads every part's estimate whenever it is handed a new one, and the quote is read
    again on every change — each of which would otherwise read every estimate afresh. A part whose
    state changes is read again.
  */
  const documentKey = quotedParts(quote?.parts ?? EMPTY_PARTS)
    .map((part) => `${part.id}:${part.name}:${JSON.stringify(part.state)}`)
    .join('\n')
  const documentParts = useMemo(
    () => quotedParts(quote?.parts ?? EMPTY_PARTS),
    // `quote.parts` is read through `documentKey`, which is everything the document takes from it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [documentKey],
  )

  /** Move to a revision. Page-level state, so it goes in the URL rather than in `useState`. */
  const showRevision = useCallback(
    (number: number | null) => {
      setSearchParams((previous) => {
        const params = new URLSearchParams(previous)
        // The parts search belonged to the revision being left; carrying it over would open the
        // new one already filtered by something nobody typed for it.
        params.delete('q')
        if (number === null) {
          params.delete('revision')
        } else {
          params.set('revision', String(number))
        }
        return params
      })
    },
    [setSearchParams],
  )

  /*
    A part opens on the page its stage works on (`tabFor`): the plan in Plan Part and Review
    Plan, the estimate in Estimate — and in Quote the quote itself, which has it. A link to another
    page — an old bookmark, a part that has just moved on, approved into Quote while its estimate
    was open — is taken there, as is an old `/parts/:partId` link, to its assembly's page
    (`resolvePartRoute`).
  */
  const navigate = useNavigate()
  const partRoute = quote
    ? resolvePartRoute(quote.id, quote.parts, { assemblyId, partId, selected, tab: partTab })
    : null
  const redirect =
    partRoute?.kind === 'redirect' || partRoute?.kind === 'assembly'
      ? partRoute.to
      : partTab === 'program' && partRoute?.kind === 'none'
        ? quotePath(id)
        : null
  useEffect(() => {
    if (redirect) {
      void navigate(withRevision(redirect, revision), { replace: true })
    }
  }, [redirect, navigate, revision])

  // The part being estimated, if the URL names one — shown while an address on its way to its
  // page is replaced. A part id from another revision simply is not in this list, so a stale
  // link falls back to the parts list rather than to an error.
  //
  // A part still waiting on its times opens all the same: it was tessellated long before it was
  // timed, so the page has a model to show and holds the table's place with a skeleton while
  // the times are calculated. Waiting with the part in front of you beats waiting in a list.
  const selectedPart =
    partRoute?.kind === 'part' || partRoute?.kind === 'redirect' ? partRoute.part : null
  // Between an assembly's modes: each a page of its own in history, so Back returns.
  const openPart = useCallback(
    (part: PartSummary) => void navigate(withRevision(partPath(id, part, 'plan'), revision)),
    [navigate, id, revision],
  )
  // From one of its parts to another: the same page, its place in history taken, not added to.
  const switchPart = useCallback(
    (part: PartSummary) =>
      void navigate(withRevision(partPath(id, part, 'plan'), revision), { replace: true }),
    [navigate, id, revision],
  )
  /*
    The assembly open where it is split: the chosen part's (part mode), its other parts ghosted
    round it, or the assembly's own page (assembly mode), every part's page mounted beneath it.
    Kept as the same object while its parts read the same, as the document's parts are: the quote
    is read again on every change, and a new assembly each time would draw the Plan page's viewer
    and tree again for nothing.
  */
  const selectedAssemblyId =
    selectedPart?.assemblyId ?? (partRoute?.kind === 'assembly' ? partRoute.assemblyId : null)
  const members = (quote?.parts ?? EMPTY_PARTS).filter(
    (part) => part.assemblyId === selectedAssemblyId,
  )
  const membersKey = JSON.stringify(members)
  // The same function while the assembly is: a part's page, memoized, is not drawn again for it.
  const openAssembly = useCallback(() => {
    if (selectedAssemblyId !== null) {
      void navigate(withRevision(assemblyPath(id, selectedAssemblyId), revision))
    }
  }, [navigate, id, revision, selectedAssemblyId])
  const partAssembly = useMemo(
    () =>
      selectedAssemblyId !== null && assemblySplit(members)
        ? { parts: members, onOpenAssembly: openAssembly, onOpenPart: switchPart }
        : undefined,
    // `members` is read through `membersKey`, which is everything the assembly takes from it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [membersKey, selectedAssemblyId, openAssembly, switchPart],
  )

  if (error) {
    return error.missing ? (
      <NotFoundPage title="Quote not found" />
    ) : (
      /* Worth pressing, unlike a wrong address: this is a read that failed, and the next one
         may not. Retrying re-runs the fetch rather than reloading the window. */
      <LoadErrorPage title="Could not open this quote" message={error.message} onRetry={refresh} />
    )
  }

  if (!quote) {
    return <Loading extent="panel" />
  }

  // Every revision but the newest is closed to editing, so the actions that would change one
  // are not rendered at all rather than rendered and refused.
  const locked = quote.revision.locked
  // A split assembly's page with no part chosen: its parts together, on its Plan or Estimate page.
  const assemblyMode = partRoute?.kind === 'assembly' ? partRoute : null
  /**
   * The part whose stage the bar shows: the part chosen, or the assembly's first. Where no assembly
   * page is shown it is the part chosen, whose page this is.
   */
  const barPart = selectedPart ?? assemblyMode?.parts[0]
  // A part's own estimate, linked from its assembly's pages.
  const estimateHref = (part: PartSummary) =>
    withRevision(partPath(quote.id, part, 'estimate'), revision)
  // An assembly's Plan page, where its file's bodies are: linked from its estimates.
  const planHref = (assemblyId: string) =>
    withRevision(assemblyPath(quote.id, assemblyId, 'plan'), revision)
  // The quote document, once every part has been signed off. A stale link to it before then falls
  // back to the parts list rather than showing a total nobody has stood behind.
  const showingQuote =
    pathname.replace(/\/$/, '') === quoteDocumentPath(quote.id) && canBuildQuote(quote)
  // The invoice, once the revision is paid; a stale link to it before then falls back the same way.
  const showingInvoice =
    pathname.replace(/\/$/, '') === invoicePath(quote.id) && quote.payment !== null
  // The customer's purchase order, once there is one and no payment; a stale link falls back too.
  const showingPurchaseOrder =
    pathname.replace(/\/$/, '') === purchaseOrderReviewPath(quote.id) &&
    quote.purchaseOrder !== null &&
    quote.payment === null
  /*
    Where in the quote this is: its parts (the quote's own page), one part, the document, the
    invoice or the purchase order. Each has the one above it to go back to — a part, the document,
    the invoice and the purchase order the quote, the quote the dashboard — which is what the side
    panel's back button says.
  */
  const view: QuoteView = showingInvoice
    ? 'invoice'
    : showingPurchaseOrder
      ? 'purchase-order'
      : showingQuote
        ? 'quote'
        : selectedPart || assemblyMode
          ? 'part'
          : 'parts'
  const upTo =
    view === 'parts'
      ? { to: '/', label: 'Back to Dashboard' }
      : {
          to: withRevision(quotePath(quote.id), revision),
          label: 'Back to Quote Summary',
        }

  return (
    <PlanPageBridge>
      {editingEstimate ? (
        <EstimateSettingsModal
          quoteId={quote.id}
          revisionId={quote.revision.id}
          estimateProfileId={quote.estimateProfile?.id ?? null}
          sent={quote.sentAt !== null}
          onClose={() => setEditingEstimate(false)}
          onSaved={() => {
            setEditingEstimate(false)
            setPricings((count) => count + 1)
            refresh()
          }}
        />
      ) : null}
      {editingCustomer ? (
        <CustomerModal
          quoteId={quote.id}
          current={quote.customer}
          onClose={() => setEditingCustomer(false)}
          onSaved={() => {
            setEditingCustomer(false)
            refresh()
          }}
        />
      ) : null}
      {uploadingPart !== false ? (
        <UploadPartModal
          quoteId={quote.id}
          files={uploadingPart === true ? undefined : uploadingPart}
          onClose={() => setUploadingPart(false)}
          onAdded={(count) => {
            // The dialog closes itself when everything went up; a partial upload stays open on
            // the file that failed. Either way the parts that did land should show, in the list.
            if (count > 0) {
              refresh()
            }
          }}
        />
      ) : null}

      <Panels.Group
        orientation="horizontal"
        className="h-full print:block print:h-auto"
        {...sideSplit}
      >
        <Panels.Panel
          /* Named, because a stored layout is keyed by panel id — and the id React would
             generate depends on where the panel sits in the tree, which is not a promise. */
          id="side"
          panelRef={holdSidePanel}
          minSize={PANEL.minSize}
          maxSize={PANEL.maxSize}
          /*
            Collapses to a rail rather than to nothing. The estimate table and the model are what
            this screen is for, and on a laptop the side panel is a quarter of the width they
            have — but a panel that vanishes has to be reopened from somewhere, and the somewhere
            should be where it was, not a button floating over the content that replaced it.
          */
          collapsible
          collapsedSize={PANEL.collapsedSize}
          defaultSize={narrowScreen ? PANEL.collapsedSize : PANEL.defaultSize}
          /*
            Measured rather than taken from `onCollapse`, which does not fire once `collapsedSize`
            is anything but zero — the panel is never technically "collapsed", it is just narrow.
            The frontend's own panels watch the size for the same reason.
          */
          onResize={(size: PanelSize) => setPanelCollapsed(size.inPixels <= COLLAPSED_PIXELS)}
          className="flex h-full flex-col bg-white print:hidden dark:bg-zinc-900"
        >
          {/*
            Collapsed, the panel is a rail holding the one control that brings it back. The same
            button in the same place as when it is open, which is the whole reason for keeping the
            panel in the layout rather than removing it.
          */}
          {panelCollapsed ? (
            /*
              The package's own collapsed handle: a full-height grip with the six-dot icon and a
              resize cursor, which is what the rest of Toolpath shows for a shut panel. Better
              than a button of our own, which said "control" where this says "edge you can pull".
            */
            <Panels.Collapsed onExpand={() => sidePanel.current?.expand()} />
          ) : (
            <>
              <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
                <RevisionCombobox
                  quoteId={quote.id}
                  revisions={quote.revisions}
                  current={quote.revision}
                  onSelect={(number) => showRevision(number)}
                  // A new revision is the open one, so it is reached by clearing the parameter rather
                  // than pinning its number — the URL then keeps meaning "whatever is being worked on".
                  onCreated={() => {
                    showRevision(null)
                    refresh()
                  }}
                />

                {/*
                Who the quote is for, and the number the shop knows it by. The customer is edited
                from Contact below; the ID is edited here, because it is the only thing in this
                block that belongs to the quote rather than to the customer.
              */}
                <div className="group relative px-4 py-4">
                  <div className="flex items-center gap-3">
                    <Avatar id={quote.customer.id} name={quote.customer.name} className="size-9" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm text-gray dark:text-zinc-300">
                        {quote.customer.name}
                      </div>
                      <ReferenceField
                        quoteId={quote.id}
                        reference={quote.reference}
                        onSaved={refresh}
                      />
                    </div>
                  </div>
                </div>

                {/*
                The contact: who to ring, with how to reach them under their name rather than in
                sections of their own. An email is not a fact about the quote worth its own heading
                — it is part of knowing who the contact is, which is why the icons carry the label
                and the rows do not.

                The address is deliberately absent. It belongs on the document, where it is billed
                to, and this panel is for what somebody working the quote needs to hand.

                The pencil appears on hover or keyboard focus — `focus-within` rather than hover
                alone, or the control would be invisible to anyone tabbing to it — and always on
                a device with no hover.
              */}
                <div className="group relative border-t border-gray-100 px-4 py-3 focus-within:bg-gray-50 hover:bg-gray-50 dark:border-zinc-800 dark:focus-within:bg-zinc-800/50 dark:hover:bg-zinc-800/50">
                  <div className="text-xs text-gray-300 dark:text-zinc-400">Contact</div>
                  <div className="mt-0.5 truncate text-sm font-semibold text-gray-600 dark:text-zinc-100">
                    {/* The customer is the shop's, not the revision's: a closed revision's
                        customer can be given a contact too. */}
                    {quote.customer.contact ?? (
                      <Button variant="muted" size="sm" onClick={() => setEditingCustomer(true)}>
                        Add contact
                      </Button>
                    )}
                  </div>
                  {quote.customer.email ? (
                    <div className="mt-0.5 flex items-center gap-1 text-xs text-gray-300 dark:text-zinc-400">
                      <EnvelopeSimpleIcon className="size-3 shrink-0" aria-hidden />
                      <span className="truncate">{quote.customer.email}</span>
                    </div>
                  ) : null}
                  {quote.customer.phone ? (
                    <div className="mt-0.5 flex items-center gap-1 text-xs text-gray-300 dark:text-zinc-400">
                      <PhoneIcon className="size-3 shrink-0" aria-hidden />
                      <span className="truncate">{quote.customer.phone}</span>
                    </div>
                  ) : null}
                  {/* "Add contact" is the control while there is none. */}
                  {quote.customer.contact !== null ? (
                    <span className="absolute right-3 top-3 flex">
                      <Tooltip tip="Edit Contact">
                        <button
                          type="button"
                          onClick={() => setEditingCustomer(true)}
                          aria-label="Edit Contact"
                          className="rounded p-1 text-gray-300 dark:text-zinc-400 opacity-0 transition group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100 hover:bg-gray-100 hover:text-gray focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 dark:hover:bg-zinc-700 dark:hover:text-zinc-100"
                        >
                          <PencilSimpleIcon className="size-4" aria-hidden />
                        </button>
                      </Tooltip>
                    </span>
                  ) : null}
                </div>
                {/* The quote's tags: how the shop files it, whichever revision is shown. */}
                <div className="border-t border-gray-100 px-4 py-3 dark:border-zinc-800">
                  <QuoteTagsField
                    quoteId={quote.id}
                    name={quote.reference ?? quote.customer.name}
                    tags={quote.tags}
                  />
                </div>
                {/* The shop's files on the quote, whichever revision is shown, locked or not. */}
                <QuoteFiles quoteId={quote.id} parts={quote.parts} files={quoteFiles} />
                {/* The quote's two dates, in one section: when it was raised and when it is wanted. */}
                <div className="border-t border-gray-100 px-4 py-3 dark:border-zinc-800">
                  <div className="text-xs text-gray-300 dark:text-zinc-400">Created</div>
                  <div className="mt-0.5 text-sm text-gray-600 dark:text-zinc-100">
                    {formatDate(quote.createdAt)}
                  </div>
                  <DueDateField quoteId={quote.id} dueAt={quote.dueAt} onSaved={refresh} />
                </div>

                <div className="border-t border-gray-100 px-4 py-4 dark:border-zinc-800">
                  <Timeline
                    quote={quote}
                    parts={quote.parts}
                    // A split assembly's own page too: its card is the one open.
                    selectedPartId={selectedPart?.id ?? assemblyMode?.parts[0]?.id ?? null}
                    view={view}
                    locked={locked}
                    // A locked revision keeps the rates it was priced at.
                    onEstimateSettings={locked ? undefined : () => setEditingEstimate(true)}
                    onChanged={showAfresh}
                  />
                </div>
              </div>

              {/*
                No collapse control while the panel is open: dragging the separator shut is how it
                closes, and a button for it would be a second way to do something the edge of the
                panel already does.
              */}
              <div className="border-t border-gray-100 p-3 dark:border-zinc-800">
                {/* One level up from wherever this is: see `upTo`. */}
                <Link
                  to={upTo.to}
                  className="flex items-center justify-center gap-1 rounded-lg border border-gray-100 px-3 py-2 text-sm text-gray hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-800"
                >
                  <CaretLeftIcon className="size-3.5 shrink-0" aria-hidden />
                  <span className="truncate">{upTo.label}</span>
                </Link>
              </div>
            </>
          )}
        </Panels.Panel>

        <Panels.Separator />

        {/*
          `overflow-hidden`, not `overflow-y-auto`: the part page splits this space vertically and
          each of its halves scrolls on its own, which it can only do against a parent with a
          definite height. Scrolling here would let the split grow instead and neither half would
          ever have a scrollbar of its own. The parts list brings its own scroll container.
        */}
        <Panels.Panel
          id="main"
          className="relative h-full overflow-hidden bg-gray-50 print:h-auto print:overflow-visible print:bg-white dark:bg-zinc-950"
        >
          {/*
            The side panel is the quote and does not change; the right pane is either the list of
            parts or the one being estimated. Same page, same URL prefix, so the revision picker
            and the timeline stay put while a person works through the parts.
          */}
          {view === 'invoice' && quote.payment ? (
            <Invoice quote={quote} payment={quote.payment} onChanged={refresh} />
          ) : view === 'purchase-order' && quote.purchaseOrder ? (
            <PurchaseOrderReview
              quote={quote}
              purchaseOrder={quote.purchaseOrder}
              onChanged={refresh}
            />
          ) : showingQuote ? (
            /*
              Only the parts being quoted: one set to No quote is on the revision, not the quote.
              The document itself shows those moved into Quote, and names the rest.
            */
            <div className="flex h-full flex-col print:block print:h-auto">
              <div className="min-h-0 flex-1 print:h-auto">
                <QuoteDocument
                  /*
                    Keyed by the revision and the note: the document holds its own copy of both
                    from when it opened, so another revision must open afresh, and a line written
                    to it from the notice above has to be the one it shows and saves.
                  */
                  key={`${quote.revision.id}:${quote.customerNote ?? ''}`}
                  quote={{ ...quote, parts: documentParts }}
                  locked={locked}
                  files={quoteFiles.files ?? undefined}
                  onChanged={refresh}
                />
              </div>
            </div>
          ) : barPart ? (
            /*
              An assembly's pages: a split one with no part chosen, its stage across the top and its
              parts beneath — together on the plan (assembly mode), or their counts and roll-up on
              the estimate — or a part, its bar across the top and its page beneath, taking what is
              left. One branch for both, so the Plan page's shell, and its viewer, is the same
              element in either mode.
            */
            <div className="flex h-full flex-col">
              <PartBar
                quoteId={quote.id}
                parts={quote.parts}
                part={selectedPart}
                stage={barPart.stage}
                revision={revision}
                files={quoteFiles.files ?? []}
                lock={locked ? { number: quote.revision.number, reason: lockReason(quote) } : null}
              />
              <div className="relative min-h-0 flex-1">
                {/*
                  The page its stage works on, and only that: the plan while the assembly is in
                  Plan Part or Review Plan — the one page, its view the stage — the estimate in
                  Estimate. A part in Quote has no page: it is on its way to the quote
                  (`partRedirect`), and the estimate is never mounted for it. The estimate is keyed
                  by the stage, so a part that moves is shown afresh on its new page; the plan is
                  not, so a move between its two stages keeps the model and what is held on the
                  page.

                  The plan is the assembly's shell (`PlanShell`), keyed by the assembly alone: its
                  one viewer and tree stay through moves between its modes and its parts, each of
                  which only hands them new props. It mounts every part's page, each keyed by its
                  part, for as long as the assembly is shown: a part switch makes another active,
                  never mounting one afresh. A sign-off from the bar shows them afresh.
                */}
                {(assemblyMode ? assemblyMode.tab : tabFor(barPart)) === 'plan' ? (
                  <PlanShell
                    key={assemblyMode?.assemblyId ?? barPart.assemblyId}
                    parts={assemblyMode?.parts ?? partAssembly?.parts ?? [barPart]}
                    assembly={Boolean(assemblyMode ?? partAssembly)}
                    activeId={selectedPart?.id ?? null}
                    onPickPart={openPart}
                    onSwitchPart={switchPart}
                    {...(partAssembly === undefined
                      ? {}
                      : { onOpenAssembly: partAssembly.onOpenAssembly })}
                    locked={locked}
                    onChanged={refresh}
                    page={(part, active) => (
                      <Suspense fallback={null}>
                        <PartPlan
                          key={signOffs}
                          part={part}
                          active={active}
                          locked={locked}
                          onChanged={refresh}
                          {...(partAssembly === undefined ? {} : { assembly: partAssembly })}
                        />
                      </Suspense>
                    )}
                  >
                    {assemblyMode ? (
                      <Suspense fallback={null}>
                        <AssemblyPlan
                          parts={assemblyMode.parts}
                          onPickPart={openPart}
                          locked={locked}
                          onChanged={refresh}
                        />
                      </Suspense>
                    ) : null}
                  </PlanShell>
                ) : assemblyMode ? (
                  <AssemblyEstimatePage
                    key={assemblyMode.assemblyId}
                    parts={assemblyMode.parts}
                    partHref={estimateHref}
                    planHref={planHref(assemblyMode.assemblyId)}
                    locked={locked}
                    pricingVersion={pricings}
                    onChanged={refresh}
                  />
                ) : tabFor(barPart) === 'estimate' ? (
                  <PartEstimate
                    key={`${barPart.id}:${stageOf(barPart)}:${signOffs}`}
                    part={barPart}
                    locked={locked}
                    pricingVersion={reload}
                    quoteEstimateProfile={quote.estimateProfile}
                    program={partTab === 'program' && partRoute?.kind === 'part'}
                    estimateHref={estimateHref(barPart)}
                    programHref={withRevision(partPath(quote.id, barPart, 'program'), revision)}
                    onChanged={refresh}
                    assembly={
                      partAssembly && {
                        parts: partAssembly.parts,
                        href: withRevision(
                          assemblyPath(quote.id, barPart.assemblyId, 'estimate'),
                          revision,
                        ),
                        partHref: estimateHref,
                      }
                    }
                    planHref={planHref(barPart.assemblyId)}
                  />
                ) : (
                  <Loading extent="panel" />
                )}
              </div>
            </div>
          ) : (
            <PartsView
              quote={quote}
              locked={locked}
              search={search}
              title="Quote Summary"
              // Opens on the page its stage works on — or the tab named — carrying the revision it
              // was read on.
              hrefFor={(part, tab) =>
                withRevision(
                  tab ? partPath(quote.id, part, tab) : partStagePath(quote.id, part),
                  revision,
                )
              }
              assemblyHref={(item, tab) =>
                withRevision(
                  tab ? assemblyPath(quote.id, item.id, tab) : itemStagePath(quote.id, item),
                  revision,
                )
              }
              quoteDocumentHref={withRevision(quoteDocumentPath(quote.id), revision)}
              onUpload={() => setUploadingPart(true)}
              onDropFiles={setUploadingPart}
              onChanged={refresh}
              reload={reload}
              updatesStopped={updatesStopped}
              onReloadPage={() => window.location.reload()}
            />
          )}
        </Panels.Panel>
      </Panels.Group>
    </PlanPageBridge>
  )
}

/**
 * A quote's parts — the quote's own page: what they add up to, and the list every part is opened
 * from, at its Estimate.
 *
 * Its own component so the figures are read when it is shown, not once for the life of the quote
 * page: coming back from a part's page, the totals and rows price what was just changed there.
 */
export const PartsView: FC<{
  quote: Quote
  locked: boolean
  search: string
  title: string
  /** Where a part opens: on the page its stage works on, or on `tab`. */
  hrefFor: (part: PartSummary, tab?: PartTab) => string
  /** Where a split assembly opens: its own page by its stage, or on `tab`. */
  assemblyHref: (item: AssemblyItem, tab?: PartTab) => string
  /** The quote document, which opens once every part is signed off. */
  quoteDocumentHref: string
  onUpload: () => void
  /** CAD files dropped on the empty list: the upload dialog opens on them. */
  onDropFiles: (files: Array<File>) => void
  onChanged: () => void
  /** The page's reload counter, so flags are read again with the rest of the quote. */
  reload: number
  /** Whether the stream that moves parts on has stopped: they may look stuck until reloaded. */
  updatesStopped: boolean
  /** Reload the page, which opens the stream afresh. */
  onReloadPage: () => void
}> = ({
  quote,
  locked,
  search: typed,
  title,
  hrefFor,
  assemblyHref,
  quoteDocumentHref,
  onUpload,
  onDropFiles,
  onChanged,
  reload,
  updatesStopped,
  onReloadPage,
}) => {
  const { chip: flash, say } = useFlash()
  // Only here, on the summary: a part's page and the quote page offer their own.
  useOfferTour('quote-summary', QUOTE_SUMMARY_TOUR, true)
  const { figures, update } = usePartFigures(quote.parts)
  const { flags, set: setFlag } = usePartFlags(quote.id, quote.revision.id, reload)
  /*
    Which rows show and in what order. Held here rather than in the address: a sort is how somebody
    is looking at the list right now, not a place in the quote worth linking to.
  */
  const [filter, setFilter] = useState<PartFilter>('all')
  const [sort, setSort] = useState<PartSort | null>(null)
  const flagged = (partId: string) => flags.has(partId)
  // Trimmed once, here: a search of spaces is no search.
  const search = typed.trim()
  /*
    The server sends every part of the revision; the search narrows the list here. A list keeps an
    assembly whole (`all` below), so a search matching one of its parts shows all of them.
  */
  const matching = quote.parts.filter((part) => matchesSearch(part, search))
  const rows = visibleParts(quote.parts, { search, filter, sort, figures, flagged })
  /** Every part of the assemblies the list shows: what it adds up to, each assembly whole. */
  const shown = assemblyItems(rows, quote.parts).flatMap((item) => item.parts)
  const narrowed = search !== '' || filter !== 'all'
  /** Why the list's groups are held open: each shows a part the search or filter kept. */
  const heldOpen = !narrowed
    ? undefined
    : search !== '' && filter !== 'all'
      ? 'Clear the search and filter to fold'
      : search !== ''
        ? 'Clear the search to fold'
        : 'Clear the filter to fold'
  // The chips count what the search left.
  const counts = standingCounts(matching, flagged)
  const navigate = useNavigate()
  /*
    Read off every part, not the list: under a search the list is only the parts that match, and
    every part has to be signed off, matched or not.
  */
  const ready = canBuildQuote(quote)
  const progress = signOffProgress(quote.parts)
  const outstanding = progress.outstanding
  const quotedCount = progress.quoted
  const { confirm } = Dialog.useDialog()
  // Counted by assembly: said as parts while every one is a part alone ×1, as items otherwise.
  const word = itemWord(quote.parts)
  /** Open the quote, warning first when it is being built ahead of the last sign-off. */
  const generate = async () => {
    if (
      outstanding > 0 &&
      !(await confirm(<GenerateQuoteDialog count={outstanding} word={word} />))
    ) {
      return
    }
    void navigate(quoteDocumentHref)
  }
  return (
    <div className="mx-auto w-full max-w-7xl px-6 py-10">
      {/*
        Three columns rather than a flex row, so the search sits in the middle of the header and
        not in the middle of whatever space the button happens to leave.
      */}
      <div className="mb-4 grid grid-cols-[1fr_auto] items-center gap-3 sm:grid-cols-[1fr_auto_1fr] sm:gap-4">
        <h1 className="text-lg font-bold text-gray-600 dark:text-zinc-50">{title}</h1>
        <div className="order-last col-span-2 sm:order-none sm:col-span-1 sm:w-72 sm:max-w-full">
          <SearchInput placeholder="Search" />
        </div>
        <div
          // Generate Quote and Upload Part, while both are there.
          data-tour={!locked && quote.parts.length > 0 ? 'quote-actions' : undefined}
          className="flex items-center justify-end gap-2"
        >
          {/*
            Beside the list it is the end of, rather than up the side panel. Live as soon as there
            is a part to quote: signing every part off first is not required, and a quote built
            ahead of the last sign-off asks first. The count says how far the sign-off has got.
          */}
          {quote.parts.length > 0 ? (
            <Tooltip
              tip={
                !ready
                  ? `Every ${word} is set to No quote`
                  : outstanding !== 0
                    ? `${outstanding === 1 ? `One ${word} is` : `${itemCount(outstanding, word)} are`} not approved yet`
                    : 'Open the quote document'
              }
            >
              <Button
                variant={ready && outstanding === 0 ? 'success' : 'secondary'}
                disabled={!ready}
                onClick={() => void generate()}
              >
                <span className="flex items-center gap-1">
                  <FileTextIcon className="size-3.5" aria-hidden />
                  {locked ? 'View Quote' : 'Generate Quote'}
                  {outstanding !== 0 ? (
                    <span className="ml-0.5 rounded-full bg-gray-100 px-1.5 text-2xs font-semibold tabular-nums text-gray dark:bg-zinc-700 dark:text-zinc-300">
                      {`${quotedCount - outstanding}/${quotedCount}`}
                    </span>
                  ) : null}
                </span>
              </Button>
            </Tooltip>
          ) : null}
          {locked ? (
            /*
              Nothing to press on a superseded revision, so there is no disabled button to press
              either — the padlock says why the actions are gone, and the picker above is where a
              new revision comes from.
            */
            <span className="flex items-center gap-1.5 text-sm text-gray-300 dark:text-zinc-400">
              <LockSimpleIcon weight="fill" className="size-3.5" aria-hidden />
              Revision {quote.revision.number} is {lockReason(quote)}
            </span>
          ) : (
            <Button variant="secondary" onClick={onUpload}>
              <span className="flex items-center gap-1">
                <UploadSimpleIcon className="size-3.5" aria-hidden />
                Upload Part
              </span>
            </Button>
          )}
        </div>
      </div>

      <MessageSlot
        className="mb-4"
        items={
          updatesStopped
            ? [
                {
                  id: 'updates-stopped',
                  variant: 'warning',
                  order: ORDER.other,
                  role: 'status',
                  text: 'Live updates stopped, so parts may look stuck.',
                  docs: 'troubleshooting#part-stuck',
                  action: (
                    <Button variant="secondary" size="sm" onClick={onReloadPage}>
                      Reload
                    </Button>
                  ),
                },
              ]
            : []
        }
      />

      {matching.length > 0 ? (
        <PartsSummary
          // The parts made on the quote: one set to No quote, or counted 0, is listed but not counted.
          parts={quotedParts(shown).filter(partMade)}
          figures={figures}
          filtered={narrowed}
          status={
            <QuoteStatusSelect
              quoteId={quote.id}
              status={quote.status}
              // The parts being quoted, of the whole revision whatever the search.
              partCount={quotedCount}
              unapproved={{ count: outstanding, word }}
              revision={quote.revision}
              locked={locked}
              inline
              variant="button"
              onChanged={onChanged}
            />
          }
        />
      ) : null}

      {matching.length > 0 ? (
        <PartFilters counts={counts} filter={filter} onFilter={setFilter} />
      ) : null}

      <Card className="overflow-hidden">
        {/* CAD files dropped anywhere on the list — empty or not — open the upload dialog on them. */}
        <PartDropZone
          disabled={locked}
          onFiles={onDropFiles}
          onRejected={(at) => say('Only CAD files can be added', at)}
        >
          {flash}
          {matching.length === 0 ? (
            <EmptyState
              title={search ? 'No parts found' : 'No parts yet'}
              description={
                search
                  ? `Nothing matches “${search}”.`
                  : locked
                    ? undefined
                    : 'Drop CAD files here, or upload one, to start estimating.'
              }
              // Nothing to offer on a locked revision, or when the fix is to change the
              // search rather than to add a part.
              action={
                search || locked ? undefined : <Button onClick={onUpload}>Upload Part</Button>
              }
            />
          ) : null}

          {matching.length > 0 ? (
            /* Never scrolls sideways: the list sizes itself to its width — see `ROW_COLUMNS`. */
            <div className="@container">
              <div role="presentation" onKeyDown={onListKeyDown}>
                <PartListHeader sort={sort} onSort={setSort} />
                <PartList
                  parts={rows}
                  // A filter keeps an assembly whole: its row, and every part of it beneath.
                  all={quote.parts}
                  matched={search ? (part) => matchesSearch(part, search) : undefined}
                  heldOpen={heldOpen}
                  hrefFor={hrefFor}
                  assemblyHref={assemblyHref}
                  // A row opens the part at its Estimate — or, in Quote, the quote — as its link says.
                  opens={partOpens}
                  locked={locked}
                  onChanged={onChanged}
                  figures={figures}
                  update={update}
                  flags={flags}
                  onFlag={async (partId, note) => {
                    await setFlag(partId, note)
                    onChanged()
                  }}
                />
                {rows.length === 0 ? (
                  <p className="p-6 text-center text-sm text-gray-300 dark:text-zinc-400">
                    No parts match:{' '}
                    <button
                      type="button"
                      onClick={() => setFilter('all')}
                      className="underline hover:text-gray dark:hover:text-zinc-200"
                    >
                      Show all
                    </button>
                  </p>
                ) : null}
              </div>
            </div>
          ) : null}
        </PartDropZone>
      </Card>
    </div>
  )
}
