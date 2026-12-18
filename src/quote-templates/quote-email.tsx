import {
  Body,
  Container,
  Head,
  Heading,
  Hr,
  Html,
  Img,
  Link,
  Section,
  Text,
  render,
  toPlainText,
} from 'react-email'
import {
  TEMPLATE_COLOR_VALUES,
  type QuoteTemplateConfig,
  type TemplateAlign,
  type TemplateList,
  type TemplateParagraph,
  type TemplateParagraphStyle,
} from './model'
import type { QuotePresentationModel } from './presentation'
import { listItemRuns, paragraphContent, runStyle, textRuns, type TextRun } from './rendering'
import { quoteOutputSegments, type QuoteSection } from './sections'
import type { OptionsTable, OptionsTableRow, TextTable } from './tables'

const rowStyle = { margin: '0 0 4px', color: '#374151', fontSize: '14px', lineHeight: '20px' }
/** Paragraph text in its marked styles, with any run that carries an address drawn as a link. */
const Runs = ({ runs }: { runs: Array<TextRun> }) =>
  runs.map((run, at) => {
    const style = runStyle(run)
    if (run.href) {
      return (
        <Link key={at} href={run.href} style={{ color: '#2563eb', ...style }}>
          {run.text}
        </Link>
      )
    }
    return Object.keys(style).length > 0 ? (
      <span key={at} style={style}>
        {run.text}
      </span>
    ) : (
      run.text
    )
  })

const paragraphStyle = {
  ...rowStyle,
  whiteSpace: 'pre-line' as const,
  marginBottom: '22px',
}
const headingStyle = (fontSize: number, lineHeight: number) => ({
  ...rowStyle,
  color: '#111827',
  fontSize: `${fontSize}px`,
  lineHeight: `${lineHeight}px`,
  fontWeight: 700,
})
/** Each paragraph style's tag and look; the PDF's `styles` mirror these sizes. */
const headings: Record<
  TemplateParagraphStyle,
  { as: 'h1' | 'h2' | 'h3'; style: ReturnType<typeof headingStyle> }
> = {
  title: { as: 'h1', style: headingStyle(28, 34) },
  subtitle: {
    as: 'h2',
    style: { ...headingStyle(20, 26), color: TEMPLATE_COLOR_VALUES.gray, fontWeight: 400 },
  },
  heading1: { as: 'h1', style: headingStyle(22, 28) },
  heading2: { as: 'h2', style: headingStyle(18, 24) },
  heading3: { as: 'h3', style: headingStyle(16, 22) },
}
const headingMargin = { marginBottom: '12px' }
const listStyle = { ...rowStyle, marginBottom: '22px', paddingLeft: '24px' }
const listItemStyle = { margin: '0 0 4px', whiteSpace: 'pre-line' as const }
const sectionStyle = { marginBottom: '22px' }

const alignStyle = (align: TemplateAlign | undefined) => (align ? { textAlign: align } : {})

/** An image is a block; auto margins push it to the center or the right. */
const logoAlignStyle = (align: TemplateAlign | undefined) =>
  align === 'center'
    ? { marginLeft: 'auto', marginRight: 'auto' }
    : align === 'right'
      ? { marginLeft: 'auto' }
      : {}

const ParagraphView = ({
  segment,
  model,
  logoUrl,
}: {
  segment: TemplateParagraph
  model: QuotePresentationModel
  logoUrl?: string | undefined
}) => (
  <Section>
    {paragraphContent(segment.parts, model).map((part, index) => {
      if (part.kind === 'logo') {
        return logoUrl ? (
          <Img
            key={index}
            src={logoUrl}
            alt="Organization logo"
            style={{
              maxHeight: '64px',
              maxWidth: '220px',
              marginBottom: '22px',
              ...logoAlignStyle(segment.align),
            }}
          />
        ) : null
      }
      if (segment.style) {
        return (
          <Heading
            key={index}
            as={headings[segment.style].as}
            style={{
              ...headings[segment.style].style,
              ...headingMargin,
              ...alignStyle(segment.align),
            }}
          >
            <Runs runs={part.runs} />
          </Heading>
        )
      }
      return (
        <Text key={index} style={{ ...paragraphStyle, ...alignStyle(segment.align) }}>
          <Runs runs={part.runs} />
        </Text>
      )
    })}
  </Section>
)

const ListView = ({ segment, model }: { segment: TemplateList; model: QuotePresentationModel }) => {
  const items = listItemRuns(segment.items, model)
  if (items.length === 0) {
    return null
  }
  const ListTag = segment.ordered ? 'ol' : 'ul'
  // An aligned list keeps its markers beside the text they number.
  const aligned = segment.align ? { listStylePosition: 'inside' as const, paddingLeft: 0 } : {}
  return (
    <ListTag
      start={segment.ordered ? segment.start : undefined}
      style={{ ...listStyle, ...alignStyle(segment.align), ...aligned }}
    >
      {items.map((runs, at) => (
        <li key={at} style={listItemStyle}>
          <Runs runs={runs} />
        </li>
      ))}
    </ListTag>
  )
}
const sectionTitleStyle = {
  ...rowStyle,
  fontWeight: 700,
  marginBottom: '8px',
}

const TextTableView = ({ table }: { table: TextTable }) => (
  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
    <thead>
      <tr>
        {table.columns.map((column) => (
          <th
            key={column.id}
            style={{
              textAlign: column.numeric ? 'right' : 'left',
              padding: '8px',
              borderBottom: '1px solid #d1d5db',
            }}
          >
            {column.label}
          </th>
        ))}
      </tr>
    </thead>
    <tbody>
      {table.rows.map((row) => (
        <tr key={row.id}>
          {row.cells.map((cell, at) => (
            <td
              key={table.columns[at]!.id}
              style={{
                textAlign: table.columns[at]!.numeric ? 'right' : 'left',
                padding: '8px',
                borderBottom: '1px solid #e5e7eb',
              }}
            >
              {cell}
            </td>
          ))}
        </tr>
      ))}
    </tbody>
  </table>
)

const THUMBNAIL_SIZE = 48
/**
 * A heading's picture is small, so no gap opens between the heading and the options under it:
 * mail programs cannot hang a picture beside the rows below, as the PDF does.
 */
const HEADING_THUMBNAIL_SIZE = 24

const Thumbnail = ({ src, name, size }: { src: string; name: string; size: number }) => (
  <Img
    src={src}
    alt={`${name} thumbnail`}
    width={String(size)}
    height={String(size)}
    style={{ display: 'block', width: `${size}px`, height: `${size}px`, objectFit: 'contain' }}
  />
)

// The options table, to the design: text #3c4051 at 12px, muted #71768d, a rule under each line
// and a darker one under the headings.
const OPTION_TEXT = '#3c4051'
const OPTION_MUTED = '#71768d'
const optionHeadStyle = {
  padding: '5px 12px 5px 0',
  borderBottom: '1px solid #959bb1',
  color: OPTION_MUTED,
  fontWeight: 600,
  verticalAlign: 'bottom' as const,
}
const optionCellStyle = (row: OptionsTableRow) => ({
  padding:
    row.kind === 'heading'
      ? '6px 12px 2px 0'
      : row.name === ''
        ? '2px 12px 2px 0'
        : '5px 12px 5px 0',
  // A heading, and the options under it, read as one block: only a line of its own is ruled.
  borderBottom: row.kind === 'heading' || row.name === '' ? undefined : '1px solid #eceef2',
  verticalAlign: 'top' as const,
})
const optionNoteStyle = { display: 'block', fontSize: '11px', color: OPTION_MUTED }
const assemblyTagStyle = {
  display: 'inline-block',
  marginLeft: '4px',
  padding: '0 4px',
  borderRadius: '3px',
  backgroundColor: '#f0f1f4',
  color: OPTION_MUTED,
  fontSize: '11px',
  fontWeight: 400,
}

/** The name: a part's picture, the name, an assembly's tag, and "· choose one". */
const OptionName = ({
  row,
  thumbnailUrls,
}: {
  row: OptionsTableRow
  thumbnailUrls: Record<string, string>
}) => {
  const label = (
    <>
      <span style={{ fontWeight: 600 }}>{row.name}</span>
      {row.assembly ? <span style={assemblyTagStyle}>Assembly</span> : null}
      {row.chooseOne ? <span style={{ color: OPTION_MUTED }}> · choose one</span> : null}
    </>
  )
  const picture = row.partId ? thumbnailUrls[row.partId] : undefined
  if (!picture) {
    return label
  }
  return (
    <table role="presentation" style={{ borderCollapse: 'collapse' }}>
      <tbody>
        <tr>
          <td style={{ padding: '0 7px 0 0', verticalAlign: 'top' }}>
            <Thumbnail
              src={picture}
              name={row.name}
              size={row.kind === 'heading' ? HEADING_THUMBNAIL_SIZE : THUMBNAIL_SIZE}
            />
          </td>
          <td style={{ padding: 0, verticalAlign: row.kind === 'heading' ? 'middle' : 'top' }}>
            {label}
          </td>
        </tr>
      </tbody>
    </table>
  )
}

/** An assembly option's parts: each beside what its pieces come to. */
const OptionParts = ({ row }: { row: OptionsTableRow }) => (
  <table role="presentation" style={{ width: '100%', borderCollapse: 'collapse' }}>
    <tbody>
      {row.parts.map((part) => (
        <tr key={part.id}>
          <td style={{ padding: 0, overflowWrap: 'anywhere' }}>{part.label}</td>
          <td style={{ padding: '0 0 0 12px', textAlign: 'right', whiteSpace: 'nowrap' }}>
            {part.amount}
          </td>
        </tr>
      ))}
    </tbody>
  </table>
)

const OptionRowView = ({
  row,
  withParts,
  thumbnailUrls,
}: {
  row: OptionsTableRow
  withParts: boolean
  thumbnailUrls: Record<string, string>
}) => {
  const cell = optionCellStyle(row)
  const nameCell = {
    ...cell,
    overflowWrap: 'anywhere' as const,
    // A part priced on its own under its assembly: set in, behind a rule.
    ...(row.indented ? { paddingLeft: '14px', borderLeft: '1px solid #dcdee5' } : {}),
  }
  if (row.kind === 'heading') {
    // A heading runs the table's width: its name, then "· choose one".
    return (
      <tr>
        <td colSpan={withParts ? 5 : 4} style={{ ...nameCell, paddingRight: 0 }}>
          <OptionName row={row} thumbnailUrls={thumbnailUrls} />
        </td>
      </tr>
    )
  }
  return (
    <tr>
      <td style={nameCell}>
        <OptionName row={row} thumbnailUrls={thumbnailUrls} />
      </td>
      <td style={cell}>{row.quantity}</td>
      <td style={{ ...cell, overflowWrap: 'anywhere' }}>
        {row.delivery}
        {row.notes.map((note, at) => (
          <span key={at} style={optionNoteStyle}>
            {note}
          </span>
        ))}
      </td>
      {withParts ? (
        <td style={{ ...cell, color: OPTION_MUTED }}>
          {row.parts.length > 0 ? <OptionParts row={row} /> : null}
        </td>
      ) : null}
      <td style={{ ...cell, paddingRight: 0, textAlign: 'right', fontWeight: 600 }}>{row.total}</td>
    </tr>
  )
}

/** Every option a row, as the design lists them: Part, Quantity, Delivery, Parts, Total. */
const OptionsTableView = ({
  table,
  thumbnailUrls,
}: {
  table: OptionsTable
  thumbnailUrls: Record<string, string>
}) => {
  const { headings, withParts } = table
  // The design's columns: 1fr, 70px, 1.1fr, 110px; with Parts, 1fr, 50px, 1fr, 1.3fr, 90px.
  const widths = withParts ? ['21%', '10%', '27%', '28%', '14%'] : ['36%', '12%', '34%', '18%']
  const labels = withParts
    ? [headings.part, headings.quantity, headings.delivery, headings.parts, headings.total]
    : [headings.part, headings.quantity, headings.delivery, headings.total]
  return (
    <table
      style={{
        width: '100%',
        tableLayout: 'fixed',
        borderCollapse: 'collapse',
        fontSize: '12px',
        color: OPTION_TEXT,
      }}
    >
      <thead>
        <tr>
          {labels.map((label, at) => {
            const last = at === labels.length - 1
            return (
              <th
                key={label}
                style={{
                  ...optionHeadStyle,
                  width: widths[at],
                  textAlign: last ? 'right' : 'left',
                  ...(last ? { paddingRight: 0 } : {}),
                }}
              >
                {label}
              </th>
            )
          })}
        </tr>
      </thead>
      <tbody>
        {table.rows.map((row) => (
          <OptionRowView
            key={row.id}
            row={row}
            withParts={withParts}
            thumbnailUrls={thumbnailUrls}
          />
        ))}
      </tbody>
    </table>
  )
}

const SectionSegment = ({
  section,
  thumbnailUrls,
}: {
  section: QuoteSection
  thumbnailUrls: Record<string, string>
}) => {
  if (section.kind === 'charges') {
    return (
      <Section style={sectionStyle}>
        <Text style={sectionTitleStyle}>{section.title}</Text>
        <TextTableView table={section.table} />
      </Section>
    )
  }
  return (
    <Section style={sectionStyle}>
      {section.note ? (
        <Text style={{ ...rowStyle, color: '#4d5168', fontSize: '12px', marginBottom: '24px' }}>
          {section.note}
        </Text>
      ) : null}
      <OptionsTableView table={section.table} thumbnailUrls={thumbnailUrls} />
      {section.total ? (
        <table
          role="presentation"
          style={{ width: '100%', borderCollapse: 'collapse', color: OPTION_TEXT }}
        >
          <tbody>
            <tr>
              <td
                style={{
                  padding: '10px 24px 0 0',
                  textAlign: 'right',
                  fontSize: '13px',
                  fontWeight: 700,
                }}
              >
                Total
              </td>
              <td
                style={{
                  padding: '10px 0 0',
                  width: '110px',
                  textAlign: 'right',
                  fontSize: '13px',
                  fontWeight: 700,
                }}
              >
                {section.total}
              </td>
            </tr>
          </tbody>
        </table>
      ) : null}
      {section.footer ? (
        <Text
          style={{
            margin: '32px 0 0',
            padding: '12px 14px',
            backgroundColor: '#f3f4f6',
            color: OPTION_TEXT,
            fontSize: '12px',
            lineHeight: '19px',
          }}
        >
          {section.footer.map((run, at) =>
            run.strong ? (
              <span key={at} style={{ fontWeight: 600 }}>
                {run.text}
              </span>
            ) : (
              run.text
            ),
          )}
        </Text>
      ) : null}
    </Section>
  )
}

const QuoteEmail = ({
  config,
  model,
  logoUrl,
  thumbnailUrls = {},
}: {
  config: QuoteTemplateConfig
  model: QuotePresentationModel
  logoUrl?: string
  thumbnailUrls?: Record<string, string>
}) => {
  const segments = quoteOutputSegments(config, model)
  const footer = textRuns(config.footer, model)
  return (
    <Html>
      <Head />
      <Body
        style={{ backgroundColor: '#f3f4f6', fontFamily: 'Arial, sans-serif', padding: '24px 0' }}
      >
        <Container style={{ backgroundColor: '#ffffff', maxWidth: '680px', padding: '32px' }}>
          {segments.map((segment, at) =>
            segment.kind === 'paragraph' ? (
              <ParagraphView key={at} segment={segment} model={model} logoUrl={logoUrl} />
            ) : segment.kind === 'list' ? (
              <ListView key={at} segment={segment} model={model} />
            ) : (
              <SectionSegment key={at} section={segment} thumbnailUrls={thumbnailUrls} />
            ),
          )}
          {footer.length > 0 ? (
            <>
              <Hr />
              <Text style={{ color: '#6b7280', fontSize: '12px' }}>
                <Runs runs={footer} />
              </Text>
            </>
          ) : null}
        </Container>
      </Body>
    </Html>
  )
}

export const renderQuoteEmail = async (input: {
  config: QuoteTemplateConfig
  model: QuotePresentationModel
  logoUrl?: string
  thumbnailUrls?: Record<string, string>
}): Promise<{ html: string; text: string }> => {
  const html = await render(<QuoteEmail {...input} />)
  return { html, text: toPlainText(html) }
}
