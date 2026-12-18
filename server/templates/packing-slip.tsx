import { Document, Image, Page, StyleSheet, Text, View, renderToBuffer } from '@react-pdf/renderer'
import {
  namesOptions,
  orderedDelivery,
  orderedLineKey,
  orderedNotes,
  orderedPartRows,
} from '../../src/pay/ordered-lines'
import { fileStem } from '../../src/quote-templates/model'
import { businessDaysText } from '../../src/quotes/offer'
import type { PackingSlipLayout } from '../../src/quotes/packing-slip-layout'
import { shortDate } from '../../src/quote-templates/server'
import type { PaidLine } from '../data/entities/quote-payment'
import type { PackingSlip } from '../lib/packing-slip'

/** A part of an assembly's line, beneath it: its name and how many pieces of it ship. */
export interface PackingSlipPartRow {
  key: string
  name: string
  pieces: string
}

/** One line of the slip: what ships, at which delivery, and how many. Never a price. */
export interface PackingSlipRow {
  key: string
  name: string
  delivery: string
  quantity: string
  parts: Array<PackingSlipPartRow>
  notes: Array<string>
}

/**
 * An order's lines as the slip's rows. An order kept before quote options names no delivery, and
 * reads each assembly at its quantity, as its receipt does: `optioned` says which the whole order
 * is, for rows drawn a shipment at a time.
 */
export const packingSlipRows = (
  lines: ReadonlyArray<PaidLine>,
  optioned = namesOptions(lines),
): Array<PackingSlipRow> =>
  lines.map((line) => ({
    key: orderedLineKey(line),
    name: line.name,
    delivery: orderedDelivery(line),
    quantity: String(line.quantity),
    parts: orderedPartRows(line, optioned).map(({ key, name, pieces }) => ({ key, name, pieces })),
    notes: orderedNotes(line),
  }))

/** What ships together, on a page of its own: the lines ordered at one lead time, or every line. */
export interface PackingSlipShipment {
  key: string
  /**
   * "7 business days", or "Unspecified" for lines ordered at no lead time; null on a slip of every
   * line together, whose rows each say their delivery.
   */
  leadTime: string | null
  rows: Array<PackingSlipRow>
}

/** The days a line was ordered at, read off its first part as its delivery is; null for none. */
const lineBusinessDays = (line: PaidLine): number | null =>
  line.parts[0]?.delivery?.businessDays ?? null

/** Soonest first; lines at no lead time last. */
const byBusinessDays = (a: number | null, b: number | null): number =>
  (a ?? Number.POSITIVE_INFINITY) - (b ?? Number.POSITIVE_INFINITY)

/**
 * An order as its shipments: one for each number of business days ordered at, soonest first,
 * whatever the deliveries are called, and one last for the lines at no lead time. Each keeps its
 * lines in the order's order.
 */
export const packingSlipShipments = (
  lines: ReadonlyArray<PaidLine>,
): Array<PackingSlipShipment> => {
  const optioned = namesOptions(lines)
  const days = [...new Set(lines.map(lineBusinessDays))].sort(byBusinessDays)
  return days.map((businessDays) => ({
    key: String(businessDays),
    leadTime: businessDays === null ? 'Unspecified' : businessDaysText(businessDays),
    rows: packingSlipRows(
      lines.filter((line) => lineBusinessDays(line) === businessDays),
      optioned,
    ),
  }))
}

/** The slip's pages: one for each shipment, or one of every line, as the shop chose. */
export const packingSlipPages = (
  lines: ReadonlyArray<PaidLine>,
  layout: PackingSlipLayout,
): Array<PackingSlipShipment> =>
  layout === 'together'
    ? [{ key: 'together', leadTime: null, rows: packingSlipRows(lines) }]
    : packingSlipShipments(lines)

// The quote PDF's page and options table measures, so the two documents read as one family.
const styles = StyleSheet.create({
  page: { padding: 42, fontFamily: 'Helvetica', color: '#3c4051', fontSize: 9 },
  logo: { width: 150, height: 55, objectFit: 'contain', marginBottom: 10 },
  header: { flexDirection: 'row', marginBottom: 28 },
  headerColumn: { flex: 1, paddingRight: 12 },
  title: { fontSize: 22, fontFamily: 'Helvetica-Bold', color: '#111827', marginBottom: 6 },
  detail: { flexDirection: 'row', marginBottom: 2 },
  detailLabel: { width: 62, color: '#71768d' },
  partyLabel: { color: '#71768d', marginBottom: 3 },
  strong: { fontFamily: 'Helvetica-Bold' },
  address: { marginTop: 2 },
  head: {
    flexDirection: 'row',
    paddingVertical: 3.75,
    color: '#71768d',
    fontFamily: 'Helvetica-Bold',
    borderBottomWidth: 0.75,
    borderBottomColor: '#959bb1',
  },
  row: { paddingVertical: 3.75, borderBottomWidth: 0.75, borderBottomColor: '#eceef2' },
  cells: { flexDirection: 'row', alignItems: 'flex-start' },
  item: { flex: 1.4, paddingRight: 9 },
  delivery: { flex: 1.1, paddingRight: 9 },
  quantity: { width: 82, textAlign: 'right' },
  part: { flexDirection: 'row', paddingTop: 1.5, paddingLeft: 12, color: '#71768d' },
  note: { fontSize: 8.25, color: '#71768d', marginTop: 1 },
})

/** An address a line to a row, so the renderer sets each at the text's own height. */
const addressLines = (address: string | null): Array<string> =>
  (address ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')

const Detail = ({ label, value }: { label: string; value: string }) => (
  <View style={styles.detail}>
    <Text style={styles.detailLabel}>{label}</Text>
    <Text>{value}</Text>
  </View>
)

const Party = ({
  label,
  name,
  contact,
  address,
}: {
  label: string
  name: string | null
  contact?: string | null
  address: string | null
}) => (
  <View style={styles.headerColumn}>
    <Text style={styles.partyLabel}>{label}</Text>
    {name ? <Text style={styles.strong}>{name}</Text> : null}
    {contact && contact !== name ? <Text>ATTN: {contact}</Text> : null}
    <View style={styles.address}>
      {addressLines(address).map((line, at) => (
        <Text key={at}>{line}</Text>
      ))}
    </View>
  </View>
)

const RowView = ({ row }: { row: PackingSlipRow }) => (
  <View style={styles.row} wrap={false}>
    <View style={styles.cells}>
      <Text style={[styles.item, styles.strong]}>{row.name}</Text>
      <View style={styles.delivery}>
        <Text>{row.delivery}</Text>
        {row.notes.map((note) => (
          <Text key={note} style={styles.note}>
            {note}
          </Text>
        ))}
      </View>
      <Text style={[styles.quantity, styles.strong]}>{row.quantity}</Text>
    </View>
    {row.parts.map((part) => (
      <View key={part.key} style={styles.part}>
        <Text style={styles.item}>{part.name}</Text>
        <Text style={styles.delivery} />
        <Text style={styles.quantity}>{part.pieces}</Text>
      </View>
    ))}
  </View>
)

/**
 * One shipment's page: the slip's heading again, its lead time, and the lines that ship in it.
 * The heading and the column names are fixed, so a shipment too long for one sheet says on every
 * sheet which order and which shipment it is.
 */
const ShipmentPage = ({
  slip,
  shipment,
  position,
  logoDataUrl,
}: {
  slip: PackingSlip
  shipment: PackingSlipShipment
  /** "1 of 2", or null where the order ships at once. */
  position: string | null
  logoDataUrl?: string | undefined
}) => (
  <Page size="LETTER" style={styles.page}>
    {logoDataUrl ? <Image src={logoDataUrl} style={styles.logo} fixed /> : null}
    <View style={styles.header} fixed>
      <View style={styles.headerColumn}>
        <Text style={styles.title}>PACKING SLIP</Text>
        {slip.reference ? <Detail label="ID" value={slip.reference} /> : null}
        {slip.orderedAt ? <Detail label="Order date" value={shortDate(slip.orderedAt)} /> : null}
        {slip.revisionNumber > 1 ? (
          <Detail label="Revision" value={String(slip.revisionNumber)} />
        ) : null}
        {position ? <Detail label="Shipment" value={position} /> : null}
        {shipment.leadTime ? <Detail label="Lead time" value={shipment.leadTime} /> : null}
      </View>
      <Party label="From" name={slip.from.name} address={slip.from.address} />
      <Party
        label="Ship to"
        name={slip.shipTo.name}
        contact={slip.shipTo.contact}
        address={slip.shipTo.address}
      />
    </View>
    <View style={styles.head} wrap={false} fixed>
      <Text style={styles.item}>Item</Text>
      <Text style={styles.delivery}>Delivery</Text>
      <Text style={styles.quantity}>Quantity</Text>
    </View>
    {shipment.rows.map((row) => (
      <RowView key={row.key} row={row} />
    ))}
  </Page>
)

/**
 * A page for each shipment, where the lines ordered at one lead time ship, and are packed,
 * together; or every line on one slip.
 */
const PackingSlipPdf = ({
  slip,
  layout,
  logoDataUrl,
}: {
  slip: PackingSlip
  layout: PackingSlipLayout
  logoDataUrl?: string
}) => {
  const shipments = packingSlipPages(slip.lines, layout)
  return (
    <Document
      title={`Packing slip ${slip.reference ?? ''}`.trim()}
      {...(slip.from.name === null ? {} : { author: slip.from.name })}
    >
      {shipments.map((shipment, at) => (
        <ShipmentPage
          key={shipment.key}
          slip={slip}
          shipment={shipment}
          position={shipments.length > 1 ? `${at + 1} of ${shipments.length}` : null}
          logoDataUrl={logoDataUrl}
        />
      ))}
    </Document>
  )
}

/** The name a packing slip is saved under: its quote's reference, made safe for a file. */
export const packingSlipFilename = (reference: string | null): string =>
  `${fileStem(reference)}-packing-slip.pdf`

export const renderPackingSlipPdf = async (input: {
  slip: PackingSlip
  layout: PackingSlipLayout
  logoDataUrl?: string
}): Promise<Buffer> => Buffer.from(await renderToBuffer(<PackingSlipPdf {...input} />))
