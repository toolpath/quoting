import { Fragment } from 'react'
import { Text } from 'react-email'
import {
  namesOptions,
  orderedDelivery,
  orderedLineKey,
  orderedNotes,
  orderedPartRows,
} from '../../src/pay/ordered-lines'
import { money } from '../../src/quote-templates/server'
import type { PaidLine } from '../data/entities/quote-payment'

export const textStyle = {
  margin: '0 0 4px',
  color: '#374151',
  fontSize: '14px',
  lineHeight: '20px',
}

const partStyle = { ...textStyle, margin: '0 0 4px 16px', fontSize: '13px', color: '#6b7280' }

type Lines = ReadonlyArray<PaidLine>

/**
 * An order kept before quote options: each assembly at its quantity, `10 × Bracket — $234.10`,
 * and under an assembly of several parts or of more than one of a part, each part's share, `Pin —
 * 10 assy × 4 = 40 — $120.00`.
 */
const LegacyLineTexts = ({ lines, currency }: { lines: Lines; currency: string }) =>
  lines.map((line) => (
    <Fragment key={line.assemblyId}>
      <Text style={textStyle}>
        {line.quantity} × {line.name} — {money(line.total, currency)}
      </Text>
      {orderedPartRows(line, false).map(({ key, name, pieces, part }) => (
        <Text key={key} style={partStyle}>
          {name} — {pieces} — {money(part.total, currency)}
        </Text>
      ))}
    </Fragment>
  ))

/** `Bracket — Rush · 10 business days — 50 — $234.10`: item, delivery, quantity and total (E-8). */
const optionText = (line: PaidLine, currency: string): string =>
  [line.name, orderedDelivery(line), String(line.quantity), money(line.total, currency)]
    .filter((cell) => cell !== '')
    .join(' — ')

/** An order of options: each line, an assembly's parts beneath it (pieces, amount), its notes. */
const OptionLineTexts = ({ lines, currency }: { lines: Lines; currency: string }) =>
  lines.map((line) => (
    <Fragment key={orderedLineKey(line)}>
      <Text style={textStyle}>{optionText(line, currency)}</Text>
      {orderedPartRows(line, true).map(({ key, name, pieces, part }) => (
        <Text key={key} style={partStyle}>
          {name} — {pieces} — {money(part.total, currency)}
        </Text>
      ))}
      {orderedNotes(line).map((note) => (
        <Text key={note} style={partStyle}>
          {note}
        </Text>
      ))}
    </Fragment>
  ))

/**
 * What a customer ordered, as the business is told of it: the options chosen, or for an order
 * kept before quote options, each assembly at its quantity as it read then.
 */
export const OrderedLineTexts = ({ lines, currency }: { lines: Lines; currency: string }) =>
  namesOptions(lines) ? (
    <OptionLineTexts lines={lines} currency={currency} />
  ) : (
    <LegacyLineTexts lines={lines} currency={currency} />
  )
