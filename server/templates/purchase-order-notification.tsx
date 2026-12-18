import { Body, Container, Head, Hr, Html, Link, Text, render, toPlainText } from 'react-email'
import { expediteLabel } from '../../src/quotes/lead-time'
import type { PaidCharge, PaidExpedite, PaidLine } from '../data/entities/quote-payment'
import { money, shortDate } from '../../src/quote-templates/server'
import { OrderedLineTexts, textStyle } from './ordered-lines'

/** A customer's purchase order, as the business is told of it. */
export interface PurchaseOrderNotice {
  reference: string | null
  customer: string
  filename: string
  uploadedAt: string
  /** What the customer chose with the file, priced when it arrived. */
  currency: string
  lines: Array<PaidLine>
  charges: Array<PaidCharge>
  /** The faster lead time ordered, or null for the standard one. */
  expedite: PaidExpedite | null
  total: number
  /** Where the quote opens in the app, or null when `APP_URL` is unset. */
  quoteUrl: string | null
}

const headingStyle = { margin: '0 0 16px', color: '#111827', fontSize: '20px', fontWeight: 700 }

/** `Acme sent a purchase order for quote Q-42` — who, and for what, before it is opened. */
export const purchaseOrderNoticeSubject = (notice: PurchaseOrderNotice): string =>
  `${notice.customer} sent a purchase order` +
  (notice.reference ? ` for quote ${notice.reference}` : '')

const PurchaseOrderNotification = ({ notice }: { notice: PurchaseOrderNotice }) => (
  <Html>
    <Head />
    <Body
      style={{ backgroundColor: '#f3f4f6', fontFamily: 'Arial, sans-serif', padding: '24px 0' }}
    >
      <Container style={{ backgroundColor: '#ffffff', maxWidth: '680px', padding: '32px' }}>
        <Text style={headingStyle}>{purchaseOrderNoticeSubject(notice)}</Text>
        <Text style={textStyle}>
          {notice.filename}, uploaded {shortDate(notice.uploadedAt)}.
        </Text>
        <Hr />
        <OrderedLineTexts lines={notice.lines} currency={notice.currency} />
        {notice.charges.map((charge, at) => (
          <Text key={at} style={textStyle}>
            {charge.name} — {money(charge.total, notice.currency)}
          </Text>
        ))}
        {notice.expedite ? (
          <Text style={textStyle}>
            {expediteLabel(notice.expedite)} — {money(notice.expedite.amount, notice.currency)}
          </Text>
        ) : null}
        <Hr />
        <Text style={{ ...textStyle, fontWeight: 700 }}>
          Total {money(notice.total, notice.currency)}
        </Text>
        <Text style={textStyle}>
          Review it on the quote, and confirm the order there once you have accepted it.
        </Text>
        {notice.quoteUrl ? (
          <Text style={textStyle}>
            <Link href={notice.quoteUrl} style={{ color: '#2563eb' }}>
              Open the quote
            </Link>
          </Text>
        ) : null}
      </Container>
    </Body>
  </Html>
)

/**
 * The email that tells a business a customer has uploaded a purchase order. It names the file, the
 * quantities the customer chose and what they came to, and links to the quote; it does not carry the file, which came from a link with no sign-in behind it
 * and is for the business to open from the app.
 */
export const renderPurchaseOrderNotification = async (
  notice: PurchaseOrderNotice,
): Promise<{ subject: string; html: string; text: string }> => {
  const html = await render(<PurchaseOrderNotification notice={notice} />)
  return { subject: purchaseOrderNoticeSubject(notice), html, text: toPlainText(html) }
}
