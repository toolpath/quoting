import { documentName, documentParts, partsByAssembly } from '@toolpath/quoting'
import { notReadyToSend } from './quote-route'
import { itemWord } from './assembly-rows'
import {
  ArrowCounterClockwiseIcon,
  CaretDownIcon,
  CheckCircleIcon,
  CheckIcon,
  CreditCardIcon,
  DownloadSimpleIcon,
  EnvelopeSimpleIcon,
  ExportIcon,
  EyeIcon,
  FilePdfIcon,
  LockSimpleIcon,
  PackageIcon,
  PencilSimpleIcon,
} from '@phosphor-icons/react'
import { Button, Menu, TextArea, Tooltip } from '@toolpath/ui'
import { useEffect, useMemo, useState, type FC } from 'react'
import {
  saveQuoteDocument,
  setQuoteStage,
  type QuoteDetail as Quote,
  type QuoteFileSummary,
} from '../api'
import { loadPartEstimate, type LoadedEstimate } from '../estimate/load-estimate'
import { formatDate } from '../common/dates'
import { money } from '../common/currencies'
import { useAccountCurrency } from '../account/currency-context'
import { ActionButton } from '../common/actions-bar'
import { Loading } from '../common/loading'
import { CustomerModal } from './customer-modal'
import { QuoteExpiry } from './quote-expiry'
import { downloadCsv } from '../estimate/csv'
import { quoteCsvFilename, toQuoteCsv } from './quote-csv'
import { BusinessModal } from '../account/business'
import { lockReason } from './quote-view'
import { CustomerLink } from './customer-link'
import { customerLines } from './offer'
import { AdditionalCharges } from './options/additional-charges'
import { CustomerPreview } from './options/customer-preview'
import { noQuoteAssemblies, quotedAssemblies } from './options/load-options'
import { customerAssembliesOf, type OptionsAssembly } from './options/options-view'
import { OptionsTable } from './options/options-table'
import { usePartOffers } from './options/use-part-offers'
import {
  optionLinesOf,
  pricedPartOf,
  quoteGrandTotal,
  type PricedAssembly,
} from './quote-presentation'
import { lineItemTotal } from './quote-line-items'
import { useQuoteLineItems } from './use-quote-line-items'
import { ExportEmailModal, ExportPdfModal, PackingSlipModal } from './quote-export-dialogs'
import { useOpenExport } from './quote-export-param'
import { tourAnchor, useOfferTour, type PageTourStep } from '../common/tours'

/** Why Export's items wait while a save is on its way, and while nothing is priced. */
const WAIT_TO_SAVE = 'Wait for the current save to finish'
const NO_PRICED_PARTS = 'No priced parts to export'

/**
 * The Quote page's tour, as the work goes: what each line offers — its quantities, its deliveries
 * and, on a part opened, its options' figures — then the order's own charges, the expiry and the
 * addresses, and the ways the quote reaches the customer. What edits is left out on a locked
 * revision, and an option's figures until a part is opened.
 */
const QUOTE_DOCUMENT_TOUR: ReadonlyArray<PageTourStep> = [
  {
    id: 'line',
    anchor: tourAnchor('quote-line'),
    title: 'Parts',
    body: 'Click a name to open the part’s options. The PDF and email mark a line with more than one option “· choose one”, and with one the PDF, email and CSV have no grand total.',
    docs: 'quote-document#options',
  },
  {
    id: 'qty',
    anchor: tourAnchor('quote-qty'),
    title: 'Qty',
    body: 'Click to type the quantities to offer, separated by commas. Delivery ticks the lead times; each quantity is offered at each one.',
    docs: 'quote-document#quantities-and-deliveries',
  },
  {
    id: 'options',
    anchor: tourAnchor('quote-options'),
    title: 'Options',
    body: 'Type over a discount, markup, lead time or total; typed ones turn blue, and clearing one resets it. Each option takes a note to the customer.',
    side: 'top',
    align: 'start',
    docs: 'quote-document#price-an-option',
  },
  {
    id: 'charges',
    anchor: tourAnchor('quote-charges'),
    title: 'Additional charges',
    body: 'Shipping, fees or tooling, charged once for the order.',
    side: 'top',
    align: 'start',
    docs: 'quote-document#additional-charges',
  },
  {
    id: 'heading',
    anchor: tourAnchor('quote-heading'),
    title: 'Expires',
    body: 'Hover Expires, From or Bill to for its pencil. Past the expiry date, the customer link takes no orders.',
    docs: 'quote-document#expiry-and-addresses',
  },
  {
    id: 'send',
    anchor: tourAnchor('quote-send'),
    title: 'Customer link',
    body: 'Card, Purchase order or both: how the customer may order. Mark as Sent only records that the quote went out; it sends nothing.',
    align: 'end',
    docs: 'quote-document',
  },
]

/**
 * The quote as the customer will see it.
 *
 * The prices are the estimates, resolved by the same `resolveEstimate` the part page uses — read
 * per part in the browser rather than totalled again on the server, so there is exactly one
 * implementation of what a part costs and no chance of the quote disagreeing with the table a
 * person just signed off.
 *
 * A line per assembly, its parts made priced at their pieces and rolled up as the server's documents
 * roll them (`customerLines`), so the page, its CSV and the PDF agree. Only assemblies moved
 * into Quote — every part of them made signed off — are on it; the rest wait to be moved there, and
 * the exports name them as left out. Sending, and marking it sent, wait until every one is in Quote.
 */
const NO_FILES: ReadonlyArray<QuoteFileSummary> = []

export const QuoteDocument: FC<{
  quote: Quote
  locked: boolean
  /** The quote's files: those linked to a part are offered on its bar. */
  files?: ReadonlyArray<QuoteFileSummary> | undefined
  onChanged: () => void
}> = ({ quote, locked, files = NO_FILES, onChanged }) => {
  const [assemblies, setAssemblies] = useState<Array<PricedAssembly> | null>(null)
  /** Every assembly in Quote with its parts' options, priced or not, then the No quote ones. */
  const [loadedOptions, setLoadedOptions] = useState<Array<OptionsAssembly> | null>(null)
  const [previewing, setPreviewing] = useState(false)
  const [unpricedPartNames, setUnpricedPartNames] = useState<Array<string>>([])
  /** The parts made of the assemblies in Quote, which are the quote's; the rest wait for theirs. */
  const { inQuote, waiting } = useMemo(() => documentParts(quote.parts), [quote.parts])
  /** Every assembly the document leaves out: not in Quote yet, or (rarely) without its times. */
  const leftOutNames = useMemo(
    () => [...waiting, ...unpricedPartNames],
    [waiting, unpricedPartNames],
  )
  /*
    The account's currency, which every price on the quote is in: read from the account rather than
    from a priced part, so a quote with nothing in Quote yet still totals its charges in it.
  */
  const { currency } = useAccountCurrency()
  const [customerNote, setCustomerNote] = useState(quote.customerNote ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [editingCustomer, setEditingCustomer] = useState(false)
  const [editingBusiness, setEditingBusiness] = useState(false)
  const openExport = useOpenExport()
  useEffect(() => {
    let cancelled = false
    Promise.all(inQuote.map(async (part) => [part.id, await loadPartEstimate(part.id)] as const))
      .then((loaded) => {
        const estimates = new Map<string, LoadedEstimate>(loaded)
        /** One part made, priced at its pieces; null without its times. */
        const priceMade = (part: (typeof inQuote)[number]) => {
          const estimate = estimates.get(part.id)
          // The part's own pricing, so the document totals what its estimate page shows.
          return estimate ? pricedPartOf(part, estimate) : null
        }
        const priced = partsByAssembly(inQuote).map((made) => ({
          made,
          lines: made.map(priceMade),
        }))
        if (!cancelled) {
          setLoadedOptions([
            ...quotedAssemblies(inQuote, estimates),
            ...noQuoteAssemblies(quote.parts),
          ])
          // An assembly is on the quote whole, as the server's documents put it, or left out named.
          setAssemblies(
            priced.flatMap(({ made, lines }) => {
              const parts = lines.flatMap((line) => (line ? [line] : []))
              return parts.length === made.length
                ? [
                    {
                      // `partsByAssembly` makes no empty group.
                      id: made[0]!.assemblyId,
                      name: made[0]!.assemblyName,
                      quantity: made[0]!.assemblyQuantity,
                      parts,
                    },
                  ]
                : []
            }),
          )
          setUnpricedPartNames(
            priced.flatMap(({ made, lines }) => (lines.includes(null) ? [documentName(made)] : [])),
          )
          setError(null)
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setAssemblies(null)
          setLoadedOptions(null)
          setUnpricedPartNames([])
          setError(err instanceof Error ? err.message : 'Could not price this quote.')
        }
      })
    return () => {
      cancelled = true
    }
  }, [inQuote, quote.parts])

  // The page's tour, once its lines are priced: before then there is nothing on it to point at.
  useOfferTour('quote-document', QUOTE_DOCUMENT_TOUR, assemblies !== null)
  const offers = usePartOffers(loadedOptions, locked)
  /** What the customer is offered: the priced assemblies' options, as the customer link lists them. */
  const offeredLines = useMemo(
    () => customerLines(customerAssembliesOf(offers.assemblies)),
    [offers.assemblies],
  )

  /* The charges this quote carries that no part does: shipping, fees, a one-off tooling charge. */
  const {
    items,
    error: itemsError,
    addItem,
    removeItem,
    patchItem,
    flush: flushItems,
  } = useQuoteLineItems(
    quote.id,
    quote.revision.id,
    quote.lineItems,
    locked,
    quote.estimateProfile?.id ?? null,
    quote.jobDefaultsVersion ?? 0,
  )

  /** Why the quote cannot go to the customer yet, said on the disabled buttons; null when it can. */
  const notReady = notReadyToSend(
    assemblies !== null ? 'priced' : error ? 'failed' : 'pricing',
    leftOutNames,
    itemWord(quote.parts),
  )

  const save = async () => {
    await saveQuoteDocument(
      quote.id,
      { customerNote: customerNote.trim() || null },
      // The revision this page is showing, so an edit typed into a tab left open while somebody
      // created the next revision is refused rather than written onto that one.
      quote.revision.id,
    )
  }

  /**
   * Record that this quote went to the customer, without sending it.
   *
   * The manual stamp, for a shop that delivers the quote its own way — exports the PDF and sends it
   * over their own email or a portal, then says so here. Emailing it from the app is available
   * in the email dialog; this records delivery that happened elsewhere.
   */
  const markSent = async () => {
    setBusy(true)
    setError(null)
    try {
      // Saving first, so what is marked sent is what is on screen rather than what was last typed
      // and never committed.
      await flushItems()
      await save()
      await setQuoteStage(quote.id, 'sent', quote.revision.id)
      onChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not mark the quote as sent.')
    } finally {
      setBusy(false)
    }
  }

  const prepareCustomerOutput = async () => {
    if (locked) {
      return
    }
    await flushItems()
    await save()
  }

  /** The quote as a spreadsheet: every option offered, then the charges, as the PDF lists them. */
  const exportCsv = () => {
    const lines = optionLinesOf(offeredLines)
    const charges = items.map((item) => ({
      name: item.name,
      quantity: item.quantity,
      total: lineItemTotal(item),
    }))
    downloadCsv(
      quoteCsvFilename(quote),
      toQuoteCsv(quote, lines, charges, quoteGrandTotal(lines, charges), currency, leftOutNames),
    )
  }

  return (
    <div className="h-full overflow-y-auto print:h-auto print:overflow-visible">
      <div className="mx-auto w-full max-w-6xl px-6 py-8">
        {/* Screen furniture: the exports and the sign-off are not part of the document. */}
        <div className="mb-4 flex items-center justify-between gap-4 print:hidden">
          <h1 className="text-lg font-bold text-gray-600 dark:text-zinc-50">Quote</h1>
          <div
            // The ways the quote leaves, while it can still be sent.
            data-tour={locked ? undefined : 'quote-send'}
            className="flex items-center gap-2"
          >
            {/* The same padlock the parts list shows, for the same reason: every field on this
                document is text rather than a box, and a person who came here to change a price
                should be told why instead of left hunting for the control. Not once the payment
                is shown beside it, which says as much. */}
            {locked && !quote.payment ? (
              <span className="mr-1 flex items-center gap-1.5 text-sm text-gray-300 dark:text-zinc-400">
                <LockSimpleIcon weight="fill" className="size-3.5" aria-hidden />
                Revision {quote.revision.number} is {lockReason(quote)}
              </span>
            ) : null}
            {/*
              The payment, once there is one. Beside the lock rather than in the document: it is
              a fact about this revision's standing, like being sent, and the customer's copy of
              the quote is not where the shop reads it. The sum is the receipt's own — the lines
              can be re-priced after a payment, and the money that arrived cannot.
            */}
            {quote.payment ? (
              <span className="mr-1 flex items-center gap-1.5 text-sm text-gray dark:text-zinc-300">
                {quote.payment.refundedAt ? (
                  <ArrowCounterClockwiseIcon className="size-4" aria-hidden />
                ) : (
                  <CheckCircleIcon weight="fill" className="size-4 text-success" aria-hidden />
                )}
                {quote.payment.refundedAt ? 'Refunded' : 'Paid'}{' '}
                {money(quote.payment.amount, quote.payment.currency)}
              </span>
            ) : null}
            {/*
              One link to send a customer, whatever the business can do with it: a business that
              takes payment gets a page that pays, and one that does not gets the same page taking
              a purchase order — which is why the button is named for what the link will do.
            */}
            {!locked && !quote.payment ? (
              <CustomerLink
                quoteId={quote.id}
                revisionId={quote.revisionId}
                paymentsReady={quote.paymentsReady}
                payBy={quote.payBy}
                customerName={quote.customer.name}
                itemWord={itemWord(quote.parts)}
                notReady={notReady}
              />
            ) : null}
            {/* Hosted, and the business has not finished with Stripe: until it has, the link takes
                purchase orders, and this says how to take payment instead. */}
            {quote.paymentsEnabled && !quote.paymentsReady && !locked && !quote.payment ? (
              <Button variant="secondary" onClick={() => setEditingBusiness(true)}>
                <span className="flex items-center gap-1">
                  <CreditCardIcon className="size-3.5" aria-hidden />
                  Set up payments
                </span>
              </Button>
            ) : null}
            {/* The words say what a press does next, so the way back from the preview is plain.
                Until the quote is priced it says why it waits, as every disabled action does. */}
            <ActionButton
              action={{
                key: 'preview',
                label: previewing ? 'Back to editing' : 'Preview as customer',
                icon: previewing ? (
                  <PencilSimpleIcon className="size-3.5" aria-hidden />
                ) : (
                  <EyeIcon className="size-3.5" aria-hidden />
                ),
                onClick: () => setPreviewing((current) => !current),
                disabled: assemblies === null ? notReady : null,
              }}
            />
            {/*
              Every way the quote leaves the app, behind one button. Each item keeps the rule it had
              as a button of its own and says why it is off; the button itself waits for the quote
              to be priced, when none of them has anything to export.
            */}
            {assemblies === null ? (
              <ActionButton
                action={{
                  key: 'export',
                  label: 'Export',
                  icon: <ExportIcon className="size-3.5" aria-hidden />,
                  onClick: () => undefined,
                  disabled: notReady,
                }}
              />
            ) : (
              <Menu>
                <Menu.Trigger
                  nativeButton
                  render={
                    <Button variant="secondary">
                      <span className="flex items-center gap-1">
                        <ExportIcon className="size-3.5" aria-hidden />
                        Export
                        <CaretDownIcon weight="bold" className="size-3" aria-hidden />
                      </span>
                    </Button>
                  }
                />
                {/* A little air under the button, which the kit's menus otherwise sit flush against. */}
                <Menu.Popover className="min-w-44 max-w-60" sideOffset={4}>
                  <Menu.Item
                    onClick={() => openExport.show('pdf')}
                    disabled={busy || assemblies.length === 0}
                    icon={<FilePdfIcon className="size-3.5" aria-hidden />}
                    description={
                      busy ? WAIT_TO_SAVE : assemblies.length === 0 ? NO_PRICED_PARTS : undefined
                    }
                  >
                    Export PDF
                  </Menu.Item>
                  <Menu.Item
                    onClick={() => openExport.show('email')}
                    disabled={busy || assemblies.length === 0 || quote.payment !== null}
                    icon={<EnvelopeSimpleIcon className="size-3.5" aria-hidden />}
                    description={
                      busy
                        ? WAIT_TO_SAVE
                        : assemblies.length === 0
                          ? NO_PRICED_PARTS
                          : quote.payment !== null
                            ? 'A payment is recorded for this revision'
                            : undefined
                    }
                  >
                    Email quote
                  </Menu.Item>
                  <Menu.Item
                    onClick={exportCsv}
                    icon={<DownloadSimpleIcon className="size-3.5" aria-hidden />}
                  >
                    Export CSV
                  </Menu.Item>
                  {/* Only a won quote ships: until then there is no order to pack. */}
                  <Menu.Item
                    onClick={() => openExport.show('packing-slip')}
                    disabled={busy || quote.status !== 'won'}
                    icon={<PackageIcon className="size-3.5" aria-hidden />}
                    description={
                      busy
                        ? WAIT_TO_SAVE
                        : quote.status !== 'won'
                          ? 'Only a Won quote has a packing slip'
                          : undefined
                    }
                  >
                    Packing slip
                  </Menu.Item>
                </Menu.Popover>
              </Menu>
            )}
            {/*
              Still shown on a locked revision, and still saying whether that version went out —
              a superseded revision that was sent is exactly where somebody looks to find that
              out. Disabled, because the stamp belongs to the version it was made about.
            */}
            <Tooltip tip={locked ? null : notReady}>
              <span className="inline-flex">
                <Button
                  variant={quote.sentAt ? 'success' : 'secondary'}
                  onClick={() => void markSent()}
                  disabled={busy || locked || notReady !== null}
                >
                  <span className="flex items-center gap-1">
                    <CheckIcon className="size-3.5" aria-hidden />
                    {quote.sentAt ? 'Sent' : 'Mark as Sent'}
                  </span>
                </Button>
              </span>
            </Tooltip>
          </div>
        </div>

        {(error ?? itemsError) ? (
          <p role="alert" className="mb-3 text-sm text-danger">
            {error ?? itemsError}
          </p>
        ) : null}

        {/* The card is screen furniture: on paper the page edge is the edge, and a rounded border
            round it reads as a screenshot of the app rather than as the quote. */}
        <div className="rounded-xl border border-gray-100 bg-white p-8 print:rounded-none print:border-0 print:p-0 dark:border-zinc-800 dark:bg-zinc-900">
          {/* The document's own header. Its title block sits left and the two addresses right,
              which is where a printed quote puts them — and on paper this is the only place the
              word Quote appears at all, the one above being screen furniture. */}
          <div
            // The expiry and the two addresses, each with its pencil while the revision is open.
            data-tour={locked ? undefined : 'quote-heading'}
            className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)] gap-6"
          >
            <QuoteHeading
              quoteId={quote.id}
              reference={quote.reference}
              createdAt={quote.createdAt}
              expiresAt={quote.expiresAt}
              readOnly={locked}
              sent={quote.sentAt !== null}
              onChanged={onChanged}
            />
            <From
              name={quote.fromName}
              address={quote.fromAddress}
              readOnly={locked}
              onEdit={() => setEditingBusiness(true)}
            />
            <BillTo
              customer={quote.customer}
              readOnly={locked}
              onEdit={() => setEditingCustomer(true)}
            />
          </div>

          {assemblies === null ? (
            // A failure is said once, above, in the alert; only a wait shows here.
            error ? null : (
              <Loading className="mt-10" />
            )
          ) : (
            <div className="mt-10">
              {previewing ? (
                <CustomerPreview
                  lines={offeredLines}
                  currency={currency}
                  customerName={quote.customer.name}
                  charges={items}
                  onBack={() => setPreviewing(false)}
                />
              ) : null}
              <OptionsTable
                assemblies={offers.assemblies}
                currency={currency}
                locked={locked}
                hidden={previewing}
                notice={offers.notice}
                quoteId={quote.id}
                files={files}
                actions={offers.actions}
              />
              {/* The shop's own charges, under the parts: quoted once for the order. No grand
                  total here: what the order comes to depends on the options the customer picks. */}
              {previewing ? null : (
                <AdditionalCharges
                  items={items}
                  locked={locked}
                  currency={currency}
                  onAdd={addItem}
                  onRemove={removeItem}
                  onPatch={patchItem}
                />
              )}
            </div>
          )}

          {/*
            An empty note is a prompt to the person writing the quote, not part of the quote. On
            paper it would print as a labelled empty box with placeholder text inside it, so when
            there is nothing to say it does not print at all.
          */}
          {locked && !customerNote.trim() ? null : (
            <label
              className={`mt-10 block text-sm text-gray-300 dark:text-zinc-400 ${
                customerNote.trim() ? '' : 'print:hidden'
              }`}
            >
              Customer note
              {/* A locked revision reads on screen the way it prints: the note that went out with
                  that version, as text. */}
              {locked ? null : (
                <div className="mt-1 max-w-md print:hidden">
                  <TextArea
                    variant="secondary"
                    id="customerNote"
                    name="customerNote"
                    rows={3}
                    placeholder="Add a short note for the customer…"
                    value={customerNote}
                    onValueChange={setCustomerNote}
                    onBlur={() => void save()}
                  />
                </div>
              )}
              <div
                className={`mt-1 max-w-md whitespace-pre-line text-sm text-gray-600 dark:text-zinc-100 ${
                  locked ? '' : 'hidden print:block'
                }`}
              >
                {customerNote}
              </div>
            </label>
          )}
        </div>
      </div>
      {editingBusiness ? (
        <BusinessModal
          onClose={() => {
            setEditingBusiness(false)
            // Stripe's answer, and the letterhead, both reach this page through the quote.
            onChanged()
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
            // The document is addressed to this customer, so the change has to reach the copy of
            // them this page is rendering from.
            onChanged()
          }}
        />
      ) : null}
      {openExport.open === 'pdf' ? (
        <ExportPdfModal
          quote={quote}
          beforeExport={prepareCustomerOutput}
          onClose={openExport.close}
        />
      ) : null}
      {openExport.open === 'packing-slip' ? (
        <PackingSlipModal quote={quote} onClose={openExport.close} />
      ) : null}
      {openExport.open === 'email' ? (
        <ExportEmailModal
          quote={quote}
          onPreviewPdf={() => openExport.show('pdf')}
          canSend={leftOutNames.length === 0}
          beforeExport={prepareCustomerOutput}
          onSent={() => {
            openExport.close()
            onChanged()
          }}
          onClose={openExport.close}
        />
      ) : null}
    </div>
  )
}

/**
 * What the document is, which number it is, when it was made, and when its offer runs out.
 *
 * On screen the toolbar above already says Quote, but that toolbar is `print:hidden` — so without
 * this the printed copy arrived with no title and no number on it, which is the first thing
 * anybody looks for on a quote and the thing they have to quote back at you.
 *
 * The ID is read-only here. It is edited from the side panel, beside the rest of the quote's own
 * details; two places to change one number is how the two come to disagree. The expiry is edited
 * here and only here, where it is printed.
 */
const QuoteHeading: FC<{
  quoteId: string
  reference: string | null
  createdAt: string
  expiresAt: string | null
  readOnly: boolean
  sent: boolean
  onChanged: () => void
}> = ({ quoteId, reference, createdAt, expiresAt, readOnly, sent, onChanged }) => (
  <div>
    <div className="text-2xl font-bold uppercase text-gray-600 dark:text-zinc-50">Quote</div>
    <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-sm">
      <dt className="text-gray-300 dark:text-zinc-400">ID</dt>
      <dd className="text-gray-600 dark:text-zinc-100">
        {reference ?? (
          <span className="text-gray-200 dark:text-zinc-600">
            <span aria-hidden>&mdash;</span>
            <span className="sr-only">No quote ID</span>
          </span>
        )}
      </dd>
      <dt className="text-gray-300 dark:text-zinc-400">Date</dt>
      <dd className="text-gray-600 dark:text-zinc-100">{formatDate(createdAt)}</dd>
      <QuoteExpiry
        quoteId={quoteId}
        expiresAt={expiresAt}
        readOnly={readOnly}
        sent={sent}
        onChanged={onChanged}
      />
    </dl>
  </div>
)

/**
 * Who the quote is from: the business's name and address, read from the business record.
 *
 * Text, not fields. It was typed here once, but a letterhead is one fact about the business — the
 * same one its Stripe account is opened with, in hosted mode — and it is edited in the business
 * dialog, reached by the same pencil-on-hover the customer block has. Empty, it says so rather than
 * printing a blank corner: a quote with no sender is a mistake worth noticing on screen.
 */
const From: FC<{
  name: string | null
  address: string | null
  /** A superseded revision is a record of what was sent, and shows no way to edit its letterhead. */
  readOnly: boolean
  onEdit: () => void
}> = ({ name, address, readOnly, onEdit }) => (
  <div className="group relative">
    <div className="mb-1 text-sm text-gray-300 dark:text-zinc-400">From</div>
    {readOnly ? null : (
      <button
        type="button"
        onClick={onEdit}
        aria-label="Edit business"
        className="absolute right-0 top-0 rounded p-1 text-gray-300 dark:text-zinc-400 opacity-0 transition group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100 hover:bg-gray-100 hover:text-gray focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 dark:hover:bg-zinc-700 dark:hover:text-zinc-100"
      >
        <PencilSimpleIcon className="size-3.5" aria-hidden />
      </button>
    )}
    <div className="text-sm text-gray-600 dark:text-zinc-100">
      {name ? (
        <div className="font-semibold">{name}</div>
      ) : (
        <span className="text-gray-200 print:hidden dark:text-zinc-600">No business name</span>
      )}
      {address ? <div className="mt-1 whitespace-pre-line">{address}</div> : null}
    </div>
  </div>
)

/**
 * Who the quote is for, read from the customer record rather than typed.
 *
 * The customer is a row in this app's own table, shared by every quote addressed to them, so the
 * document shows it rather than holding a second copy that could drift. Editing goes through the
 * same modal the quote's side panel uses, reached by the same pencil-on-hover — a person reading
 * the document is the one most likely to notice a wrong address, and making them go and find
 * another screen to fix it is how wrong addresses stay wrong.
 *
 * `cc` is shown only when it would say something new. With no company on the customer the person
 * *is* the customer, so their name is already the line above it.
 */
const BillTo: FC<{ customer: Quote['customer']; readOnly: boolean; onEdit: () => void }> = ({
  customer,
  readOnly,
  onEdit,
}) => (
  <div className="group relative">
    <div className="mb-1 text-sm text-gray-300 dark:text-zinc-400">Bill to</div>
    {/*
      The customer belongs to the quote rather than to this revision, so correcting an address is
      still allowed — but not from here. On a locked revision every other field is a record of what
      was sent, and a pencil in the middle of them reads as an offer to edit that record. The side
      panel keeps the same control, where it plainly means the quote's customer.
    */}
    {readOnly ? null : (
      <button
        type="button"
        onClick={onEdit}
        aria-label="Edit customer"
        className="absolute right-0 top-0 rounded p-1 text-gray-300 dark:text-zinc-400 opacity-0 transition group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100 hover:bg-gray-100 hover:text-gray focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 dark:hover:bg-zinc-700 dark:hover:text-zinc-100"
      >
        <PencilSimpleIcon className="size-3.5" aria-hidden />
      </button>
    )}
    <div className="text-sm text-gray-600 dark:text-zinc-100">
      <strong className="font-semibold">{customer.name}</strong>
      {customer.contact && customer.contact !== customer.name ? (
        <div>
          <span className="text-xs">ATTN:</span> {customer.contact}
        </div>
      ) : null}
    </div>
    <div className="min-h-16 whitespace-pre-line text-sm text-gray-600 dark:text-zinc-100">
      {customer.address ?? (
        <span className="text-gray-200 dark:text-zinc-600">No address on file</span>
      )}
    </div>
  </div>
)
