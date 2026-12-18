import type { FC, ReactNode } from 'react'
import type { PaymentReceipt } from '../api'
import { money } from '../common/currencies'
import { formatDate, formatDueDate } from '../common/dates'
import { expediteLabel, type ChosenExpedite } from '../quotes/lead-time'
import {
  namesOptions,
  orderedDelivery,
  orderedLineKey,
  orderedNotes,
  orderedPartRows,
} from './ordered-lines'
import type { PayFooter } from './pay-page-view'
import type { ChosenLine, PayCharge } from './pay-total'

/**
 * The quote as its customer reads it, in pieces the payment page and the shop's invoice share:
 * the title block, the two parties, and the table of what was ordered.
 */

const MUTED = 'text-gray-300 dark:text-zinc-400'
const ROW_RULE = 'border-b border-gray-100 last:border-0 dark:border-zinc-800'

/** An order kept before quote options: item, price each, quantity and total. */
const LEGACY_GRID = 'grid grid-cols-[minmax(0,2fr)_7rem_5rem_7rem] gap-4 px-3'

/** An order of options (E-8): item, delivery, quantity and total. Never a price per piece. */
const OPTION_GRID = 'grid grid-cols-[minmax(0,1.4fr)_minmax(0,1.2fr)_5rem_7rem] gap-4 px-3'

const Heading: FC<{
  /** What the document is: a quote to pay, or the invoice for one that was paid. */
  title?: string | undefined
  reference: string | null
  createdAt: string
  /** The last day the offer stands. Only an offer has one: an invoice or a purchase order does not. */
  expiresAt?: string | null | undefined
  revisionNumber: number
}> = ({ title = 'Quote', reference, createdAt, expiresAt, revisionNumber }) => (
  <div>
    <div className="text-2xl font-bold uppercase text-gray-600 dark:text-zinc-50">{title}</div>
    <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-sm">
      {reference ? (
        <>
          <dt className="text-gray-300 dark:text-zinc-400">ID</dt>
          <dd className="text-gray-600 dark:text-zinc-100">{reference}</dd>
        </>
      ) : null}
      <dt className="text-gray-300 dark:text-zinc-400">Date</dt>
      <dd className="text-gray-600 dark:text-zinc-100">{formatDate(createdAt)}</dd>
      {expiresAt ? (
        <>
          <dt className="text-gray-300 dark:text-zinc-400">Expires</dt>
          <dd className="text-gray-600 dark:text-zinc-100">{formatDueDate(expiresAt)}</dd>
        </>
      ) : null}
      {revisionNumber > 1 ? (
        <>
          <dt className="text-gray-300 dark:text-zinc-400">Revision</dt>
          <dd className="text-gray-600 dark:text-zinc-100">{revisionNumber}</dd>
        </>
      ) : null}
    </dl>
  </div>
)

const Party: FC<{ label: string; children: ReactNode }> = ({ label, children }) => (
  <div>
    <div className="mb-1 text-sm text-gray-300 dark:text-zinc-400">{label}</div>
    <div className="text-sm text-gray-600 dark:text-zinc-100">{children}</div>
  </div>
)

/** The document's title block beside who it is from and who it is billed to. */
export const DocumentHeader: FC<{
  title?: string
  reference: string | null
  createdAt: string
  expiresAt?: string | null
  revisionNumber: number
  from: { name: string | null; address: string | null }
  billTo: { name: string; contact: string | null; address: string | null }
}> = ({ title, reference, createdAt, expiresAt, revisionNumber, from, billTo }) => (
  <div className="grid grid-cols-1 gap-6 sm:grid-cols-3">
    <Heading
      title={title}
      reference={reference}
      createdAt={createdAt}
      expiresAt={expiresAt}
      revisionNumber={revisionNumber}
    />
    <Party label="From">
      <div className="font-semibold">{from.name}</div>
      <div className="mt-1 whitespace-pre-line">{from.address}</div>
    </Party>
    <Party label="Bill to">
      <strong className="font-semibold">{billTo.name}</strong>
      {billTo.contact && billTo.contact !== billTo.name ? (
        <div>
          <span className="text-xs">ATTN:</span> {billTo.contact}
        </div>
      ) : null}
      <div className="mt-1 whitespace-pre-line">{billTo.address}</div>
    </Party>
  </div>
)

/** The total that closes the document, as it does on the emailed quote. */
export const TotalLine: FC<{ amount: string }> = ({ amount }) => (
  <div className="mt-4 flex items-center justify-end gap-8 px-3 text-sm">
    <span className="font-semibold text-gray-600 dark:text-zinc-50">Total</span>
    <span className="w-32 text-right font-semibold text-gray-600 dark:text-zinc-50">{amount}</span>
  </div>
)

export interface PricedRow {
  key: string
  name: string
  /** Absent on a line kept since quote options, which carries no price per piece (D-19). */
  priceEach?: number | undefined
  quantity: number
  total: number
  /**
   * An assembly's parts, drawn beneath it as the documents draw them: only for an assembly of
   * several parts or of more than one of a part.
   */
  parts?: Array<PricedPartRow>
}

/** A part beneath its assembly's row: "Bracket", "3 assy × 4 = 12", a piece's price, its total. */
export interface PricedPartRow {
  key: string
  name: string
  pieces: string
  priceEach?: number | undefined
  total: number
}

/**
 * An assembly kept before quote options as one row of the table, at the quantity it was chosen
 * at, with its parts beneath when it is split (more than one part, or a count above 1).
 */
export const assemblyRow = (line: ChosenLine): PricedRow => {
  const parts = orderedPartRows(line, false)
  return {
    key: line.assemblyId,
    name: line.name,
    priceEach: line.priceEach,
    quantity: line.quantity,
    total: line.total,
    ...(parts.length === 0
      ? {}
      : {
          parts: parts.map(({ key, name, pieces, part }) => ({
            key,
            name,
            pieces,
            priceEach: part.priceEach,
            total: part.total,
          })),
        }),
  }
}

/** An order charge as a row of the same table: another line of the same order. */
export const chargeRow = (charge: PayCharge): PricedRow => ({
  key: `charge:${charge.name}`,
  name: charge.name,
  priceEach: charge.unitPrice,
  quantity: charge.quantity,
  total: charge.total,
})

/** A faster lead time ordered, as one more row of the order: what it is, and what it added. */
export const expediteRow = (expedite: ChosenExpedite): PricedRow => ({
  key: 'expedite',
  name: expediteLabel(expedite),
  priceEach: expedite.amount,
  quantity: 1,
  total: expedite.amount,
})

const TableHeader: FC<{ grid: string; columns: ReadonlyArray<string> }> = ({ grid, columns }) => (
  <div className={`${grid} border-b border-gray-100 pb-2 text-sm dark:border-zinc-800 ${MUTED}`}>
    {columns.map((column, at) => (
      <div key={column} className={at === columns.length - 1 ? 'text-right' : undefined}>
        {column}
      </div>
    ))}
  </div>
)

/** A price per piece where the order kept one; nothing otherwise. */
const eachText = (priceEach: number | undefined, currency: string): string =>
  priceEach === undefined ? '' : money(priceEach, currency)

const PricedPartRows: FC<{ parts: Array<PricedPartRow>; currency: string }> = ({
  parts,
  currency,
}) =>
  parts.map((part) => (
    <div key={part.key} className={`${LEGACY_GRID} pb-2 text-sm text-gray dark:text-zinc-300`}>
      <div className="min-w-0 pl-4">
        <span className="block truncate">{part.name}</span>
        <span className={`block truncate text-xs ${MUTED}`}>{part.pieces}</span>
      </div>
      <div>{eachText(part.priceEach, currency)}</div>
      <div />
      <div className="text-right">{money(part.total, currency)}</div>
    </div>
  ))

const PricedRowView: FC<{ row: PricedRow; currency: string }> = ({ row, currency }) => (
  <div className={ROW_RULE}>
    <div className={`${LEGACY_GRID} py-3 text-sm`}>
      <div className="truncate font-semibold text-gray-600 dark:text-zinc-100">{row.name}</div>
      <div className="text-gray dark:text-zinc-300">{eachText(row.priceEach, currency)}</div>
      <div className="text-gray dark:text-zinc-300">{row.quantity}</div>
      <div className="text-right text-gray-600 dark:text-zinc-100">
        {money(row.total, currency)}
      </div>
    </div>
    {row.parts ? <PricedPartRows parts={row.parts} currency={currency} /> : null}
  </div>
)

/** Rows of item, price, quantity and total: an order kept before quote options. */
export const PricedTable: FC<{ rows: Array<PricedRow>; currency: string }> = ({
  rows,
  currency,
}) => (
  <div>
    <TableHeader grid={LEGACY_GRID} columns={['Item', 'Price ea.', 'Qty', 'Total']} />
    {rows.map((row) => (
      <PricedRowView key={row.key} row={row} currency={currency} />
    ))}
  </div>
)

const OptionRow: FC<{ name: ReactNode; delivery: string; quantity: number; total: string }> = ({
  name,
  delivery,
  quantity,
  total,
}) => (
  <div className={`${OPTION_GRID} py-3 text-sm`}>
    <div className="truncate font-semibold text-gray-600 dark:text-zinc-100">{name}</div>
    <div className="text-gray dark:text-zinc-300">{delivery}</div>
    <div className="text-gray dark:text-zinc-300">{quantity}</div>
    <div className="text-right text-gray-600 dark:text-zinc-100">{total}</div>
  </div>
)

/** An ordered option: its line, its parts beneath where it is an assembly's, and its notes. */
const OrderedOption: FC<{ line: ChosenLine; currency: string }> = ({ line, currency }) => (
  <div className={ROW_RULE}>
    <OptionRow
      name={line.name}
      delivery={orderedDelivery(line)}
      quantity={line.quantity}
      total={money(line.total, currency)}
    />
    {orderedPartRows(line, true).map(({ key, name, pieces, part }) => (
      <div key={key} className={`${OPTION_GRID} pb-2 text-sm text-gray dark:text-zinc-300`}>
        <div className="truncate pl-4">{name}</div>
        <div />
        <div>{pieces}</div>
        <div className="text-right">{money(part.total, currency)}</div>
      </div>
    ))}
    {orderedNotes(line).map((note) => (
      <p key={note} className={`whitespace-pre-line px-3 pb-2 text-xs ${MUTED}`}>
        {note}
      </p>
    ))}
  </div>
)

/** The options ordered (E-8): Item · Delivery · Qty · Total, then the charges. */
const OptionsTable: FC<{ order: Pick<PaymentReceipt, 'currency' | 'lines' | 'charges'> }> = ({
  order,
}) => (
  <div>
    <TableHeader grid={OPTION_GRID} columns={['Item', 'Delivery', 'Qty', 'Total']} />
    {order.lines.map((line) => (
      <OrderedOption key={orderedLineKey(line)} line={line} currency={order.currency} />
    ))}
    {order.charges.map((charge) => (
      <div key={`charge:${charge.name}`} className={ROW_RULE}>
        <OptionRow
          name={charge.name}
          delivery=""
          quantity={charge.quantity}
          total={money(charge.total, order.currency)}
        />
      </div>
    ))}
  </div>
)

/**
 * What was ordered, as it was ordered — paid for, or sent with a purchase order. An order of
 * options reads Item · Delivery · Qty · Total, an assembly's parts beneath it and a note as text
 * under its line; one kept before quote options reads as it did then, with its price each and the
 * faster lead time if one was taken. The amount sits beneath, beside the date.
 */
export const OrderedLines: FC<{
  order: Pick<PaymentReceipt, 'currency' | 'lines' | 'charges' | 'expedite'>
}> = ({ order }) =>
  namesOptions(order.lines) ? (
    <OptionsTable order={order} />
  ) : (
    <PricedTable
      rows={[
        ...order.lines.map(assemblyRow),
        ...order.charges.map(chargeRow),
        ...(order.expedite ? [expediteRow(order.expedite)] : []),
      ]}
      currency={order.currency}
    />
  )

/**
 * What became of an order, under its lines: paid, refunded, or a purchase order received or
 * confirmed. Null where nothing is ordered yet. A purchase order is not a payment, so it never
 * reads "Paid" (E-8).
 */
export const orderStatusText = (footer: PayFooter): string | null => {
  switch (footer.kind) {
    case 'refunded':
      return 'Refunded'
    case 'paid':
      return `Paid ${formatDate(footer.paidAt)}`
    case 'order-confirmed':
      return `Order confirmed ${formatDate(footer.confirmedAt)}`
    case 'order-received':
      return `Purchase order received ${formatDate(footer.uploadedAt)}`
    case 'none':
    case 'order':
      return null
  }
}
