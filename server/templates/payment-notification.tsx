import { Body, Container, Head, Hr, Html, Link, Text, render, toPlainText } from 'react-email'
import { expediteLabel } from '../../src/quotes/lead-time'
import type { PaidCharge, PaidExpedite, PaidLine } from '../data/entities/quote-payment'
import { money, shortDate } from '../../src/quote-templates/server'
import { OrderedLineTexts, textStyle } from './ordered-lines'

/** A customer's payment, as the business is told of it. */
export interface PaymentNotice {
  reference: string | null
  customer: string
  amount: number
  currency: string
  paidAt: string
  lines: Array<PaidLine>
  charges: Array<PaidCharge>
  /** The faster lead time ordered, or null for the standard one. */
  expedite: PaidExpedite | null
  /** Where the invoice opens in the app, or null when `APP_URL` is unset. */
  invoiceUrl: string | null
}

const headingStyle = { margin: '0 0 16px', color: '#111827', fontSize: '20px', fontWeight: 700 }

/** `Acme paid $457.52 for quote Q-42` — who, how much, and for what, before it is opened. */
export const paymentNoticeSubject = (notice: PaymentNotice): string =>
  `${notice.customer} paid ${money(notice.amount, notice.currency)}` +
  (notice.reference ? ` for quote ${notice.reference}` : '')

const PaymentNotification = ({ notice }: { notice: PaymentNotice }) => (
  <Html>
    <Head />
    <Body
      style={{ backgroundColor: '#f3f4f6', fontFamily: 'Arial, sans-serif', padding: '24px 0' }}
    >
      <Container style={{ backgroundColor: '#ffffff', maxWidth: '680px', padding: '32px' }}>
        <Text style={headingStyle}>{paymentNoticeSubject(notice)}</Text>
        <Text style={textStyle}>Paid {shortDate(notice.paidAt)}.</Text>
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
          Total {money(notice.amount, notice.currency)}
        </Text>
        {notice.invoiceUrl ? (
          <Text style={textStyle}>
            <Link href={notice.invoiceUrl} style={{ color: '#2563eb' }}>
              Open the invoice
            </Link>
          </Text>
        ) : null}
      </Container>
    </Body>
  </Html>
)

/**
 * The email that tells a business a customer has paid: who, how much, and the quantities they
 * chose — which the business needs to make the parts, and which is recorded nowhere else they see.
 */
export const renderPaymentNotification = async (
  notice: PaymentNotice,
): Promise<{ subject: string; html: string; text: string }> => {
  const html = await render(<PaymentNotification notice={notice} />)
  return { subject: paymentNoticeSubject(notice), html, text: toPlainText(html) }
}
