import {
  Document,
  Image,
  Link,
  Page,
  StyleSheet,
  Text,
  View,
  renderToBuffer,
} from '@react-pdf/renderer'
import {
  TEMPLATE_COLOR_VALUES,
  type QuoteTemplateConfig,
  type TemplateAlign,
  type TemplateList,
  type TemplateParagraph,
  type TemplateParagraphStyle,
} from './model'
import { fileStem } from './file-stem'
import type { QuotePresentationModel } from './presentation'
import { listItemRuns, paragraphContent, runStyle, textRuns, type TextRun } from './rendering'
import { quoteOutputSegments, type QuoteSection } from './sections'
import type { OptionsTable, OptionsTableRow, TextTable } from './tables'

const styles = StyleSheet.create({
  page: { padding: 42, fontFamily: 'Helvetica', color: '#111827', fontSize: 9 },
  logoImage: { width: 150, height: 55, objectFit: 'contain', marginBottom: 10 },
  paragraph: { fontSize: 9, lineHeight: 1.45, marginBottom: 10 },
  title: { fontSize: 22, lineHeight: 1.25, fontFamily: 'Helvetica-Bold', marginBottom: 6 },
  subtitle: { fontSize: 13, lineHeight: 1.3, color: TEMPLATE_COLOR_VALUES.gray, marginBottom: 10 },
  heading1: { fontSize: 16, lineHeight: 1.3, fontFamily: 'Helvetica-Bold', marginBottom: 8 },
  heading2: { fontSize: 12, lineHeight: 1.3, fontFamily: 'Helvetica-Bold', marginBottom: 6 },
  heading3: { fontSize: 10.5, lineHeight: 1.3, fontFamily: 'Helvetica-Bold', marginBottom: 5 },
  list: { marginBottom: 10 },
  listItem: { flexDirection: 'row', fontSize: 9, lineHeight: 1.45, marginBottom: 2 },
  alignedListItem: { fontSize: 9, lineHeight: 1.45, marginBottom: 2 },
  listMarker: { width: 16 },
  listText: { flex: 1 },
  link: { color: '#2563eb' },
  section: { marginBottom: 18 },
  sectionTitle: { fontFamily: 'Helvetica-Bold', fontSize: 10, marginBottom: 7 },
  table: { width: '100%' },
  row: {
    flexDirection: 'row',
    borderBottomWidth: 0.5,
    borderBottomColor: '#d1d5db',
    minHeight: 24,
    alignItems: 'center',
  },
  head: { fontFamily: 'Helvetica-Bold', backgroundColor: '#f3f4f6' },
  cell: { flex: 1, padding: 5 },
  number: { flex: 0.65, padding: 5, textAlign: 'right' },
  // The options table, to the design's measures (its px at 0.75pt): text #3c4051 at 9pt, muted
  // #71768d, a rule under each line, and a darker one under the headings.
  optionsTable: { width: '100%', color: '#3c4051', fontSize: 9 },
  optionsIntro: { fontSize: 9, color: '#4d5168', marginBottom: 18 },
  optionHead: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    paddingVertical: 3.75,
    color: '#71768d',
    fontFamily: 'Helvetica-Bold',
    borderBottomWidth: 0.75,
    borderBottomColor: '#959bb1',
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingVertical: 3.75,
    borderBottomWidth: 0.75,
    borderBottomColor: '#eceef2',
  },
  optionHeadingRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingTop: 4.5,
    paddingBottom: 1.5,
  },
  optionSubRow: { flexDirection: 'row', alignItems: 'flex-start', paddingVertical: 1.5 },
  optionIndent: {
    flex: 1,
    flexDirection: 'row',
    marginLeft: 3.75,
    paddingLeft: 10.5,
    borderLeftWidth: 0.75,
    borderLeftColor: '#dcdee5',
  },
  optionName: { flex: 1, flexDirection: 'row', paddingRight: 9 },
  optionNameContent: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  optionThumbnail: { width: 30, height: 30, objectFit: 'contain', marginRight: 6 },
  // A heading's picture hangs beside the options under it, so the heading stays one line tall.
  optionHangingThumbnail: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: 30,
    height: 30,
    objectFit: 'contain',
  },
  optionBesidePicture: { paddingLeft: 36 },
  assemblyTag: {
    marginLeft: 3,
    paddingHorizontal: 3,
    borderRadius: 2,
    backgroundColor: '#f0f1f4',
    color: '#71768d',
    fontSize: 8.25,
  },
  optionQuantity: { width: 56, paddingRight: 9 },
  optionQuantityNarrow: { width: 52, paddingRight: 9 },
  optionDelivery: { flex: 1.1, paddingRight: 9 },
  optionNote: { fontSize: 8.25, color: '#71768d', marginTop: 1 },
  optionParts: { flex: 1.3, paddingRight: 9, color: '#71768d' },
  optionPart: { flexDirection: 'row', justifyContent: 'space-between' },
  optionPartLabel: { flex: 1, paddingRight: 9 },
  optionTotal: { width: 82, textAlign: 'right' },
  optionTotalNarrow: { width: 68, textAlign: 'right' },
  optionsTotal: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    paddingTop: 7.5,
    fontSize: 9.75,
    fontFamily: 'Helvetica-Bold',
    color: '#3c4051',
  },
  optionsFooter: {
    marginTop: 24,
    paddingVertical: 9,
    paddingHorizontal: 10.5,
    backgroundColor: '#f3f4f6',
    color: '#3c4051',
    fontSize: 9,
    lineHeight: 1.6,
  },
  strong: { fontFamily: 'Helvetica-Bold' },
  chooseOne: { marginLeft: 3, color: '#71768d' },
  footer: {
    color: '#6b7280',
    fontSize: 8,
    paddingTop: 10,
    borderTopWidth: 0.5,
    borderTopColor: '#d1d5db',
  },
})

const TextTableView = ({ table }: { table: TextTable }) => (
  <View style={styles.table}>
    <View style={[styles.row, styles.head]}>
      {table.columns.map((column) => (
        <Text key={column.id} style={column.numeric ? styles.number : styles.cell}>
          {column.label}
        </Text>
      ))}
    </View>
    {table.rows.map((row) => (
      <View key={row.id} style={styles.row} wrap={false}>
        {row.cells.map((cell, at) => (
          <Text
            key={table.columns[at]!.id}
            style={table.columns[at]!.numeric ? styles.number : styles.cell}
          >
            {cell}
          </Text>
        ))}
      </View>
    ))}
  </View>
)

/** The name cell: a part's picture, the name, an assembly's tag, and "· choose one". */
const OptionNameCell = ({
  row,
  thumbnailUrls,
}: {
  row: OptionsTableRow
  thumbnailUrls: Record<string, string>
}) => {
  const picture = row.partId ? thumbnailUrls[row.partId] : undefined
  const hangs = picture !== undefined && row.kind === 'heading'
  return (
    <View style={[styles.optionNameContent, hangs ? styles.optionBesidePicture : {}]}>
      {picture ? (
        <Image
          src={picture}
          style={hangs ? styles.optionHangingThumbnail : styles.optionThumbnail}
        />
      ) : null}
      <Text style={styles.strong}>{row.name}</Text>
      {row.assembly ? <Text style={styles.assemblyTag}>Assembly</Text> : null}
      {row.chooseOne ? <Text style={styles.chooseOne}>· choose one</Text> : null}
    </View>
  )
}

/** An assembly option's parts: each beside what its pieces come to. */
const OptionPartsCell = ({ row }: { row: OptionsTableRow }) => (
  <View style={styles.optionParts}>
    {row.parts.map((part) => (
      <View key={part.id} style={styles.optionPart}>
        <Text style={styles.optionPartLabel}>{part.label}</Text>
        <Text>{part.amount}</Text>
      </View>
    ))}
  </View>
)

/** Room a heading keeps under it on its page, so its picture and first options stay with it. */
const HEADING_KEEPS_WITH = 30

/** An option under a heading sits close to it, without a rule of its own. */
const optionRowStyle = (row: OptionsTableRow) =>
  row.kind === 'option' && row.name === '' ? styles.optionSubRow : styles.optionRow

const OptionRowView = ({
  row,
  table,
  thumbnailUrls,
}: {
  row: OptionsTableRow
  table: OptionsTable
  thumbnailUrls: Record<string, string>
}) => {
  const name = <OptionNameCell row={row} thumbnailUrls={thumbnailUrls} />
  // A part priced on its own under its assembly is set in behind a rule; its columns stay put.
  const nameCell = (
    <View style={styles.optionName}>
      {row.indented ? <View style={styles.optionIndent}>{name}</View> : name}
    </View>
  )
  if (row.kind === 'heading') {
    // A heading runs the table's width: its name, then "· choose one".
    return (
      <View style={styles.optionHeadingRow} wrap={false} minPresenceAhead={HEADING_KEEPS_WITH}>
        {nameCell}
      </View>
    )
  }
  return (
    <View style={optionRowStyle(row)} wrap={false}>
      {nameCell}
      <Text style={table.withParts ? styles.optionQuantityNarrow : styles.optionQuantity}>
        {row.quantity}
      </Text>
      <View style={styles.optionDelivery}>
        <Text>{row.delivery}</Text>
        {row.notes.map((note, at) => (
          <Text key={at} style={styles.optionNote}>
            {note}
          </Text>
        ))}
      </View>
      {table.withParts ? <OptionPartsCell row={row} /> : null}
      <Text
        style={[table.withParts ? styles.optionTotalNarrow : styles.optionTotal, styles.strong]}
      >
        {row.total}
      </Text>
    </View>
  )
}

/** Every option a row, as the design lists them: Part, Quantity, Delivery, Parts, Total. */
const OptionsTableView = ({
  table,
  thumbnailUrls,
}: {
  table: OptionsTable
  thumbnailUrls: Record<string, string>
}) => (
  <View style={styles.optionsTable}>
    <View style={styles.optionHead} wrap={false}>
      <Text style={styles.optionName}>{table.headings.part}</Text>
      <Text style={table.withParts ? styles.optionQuantityNarrow : styles.optionQuantity}>
        {table.headings.quantity}
      </Text>
      <Text style={styles.optionDelivery}>{table.headings.delivery}</Text>
      {table.withParts ? <Text style={styles.optionParts}>{table.headings.parts}</Text> : null}
      <Text style={table.withParts ? styles.optionTotalNarrow : styles.optionTotal}>
        {table.headings.total}
      </Text>
    </View>
    {table.rows.map((row) => (
      <OptionRowView key={row.id} row={row} table={table} thumbnailUrls={thumbnailUrls} />
    ))}
  </View>
)

const SectionSegment = ({
  section,
  thumbnailUrls,
}: {
  section: QuoteSection
  thumbnailUrls: Record<string, string>
}) => {
  if (section.kind === 'charges') {
    return (
      <View style={styles.section} wrap={false}>
        <Text style={styles.sectionTitle}>{section.title}</Text>
        <TextTableView table={section.table} />
      </View>
    )
  }
  return (
    <View style={styles.section}>
      {section.note ? <Text style={styles.optionsIntro}>{section.note}</Text> : null}
      <OptionsTableView table={section.table} thumbnailUrls={thumbnailUrls} />
      {section.total ? (
        <View style={styles.optionsTotal} wrap={false}>
          <Text>Total</Text>
          <Text style={section.table.withParts ? styles.optionTotalNarrow : styles.optionTotal}>
            {section.total}
          </Text>
        </View>
      ) : null}
      {section.footer ? (
        <Text style={styles.optionsFooter}>
          {section.footer.map((run, at) =>
            run.strong ? (
              <Text key={at} style={styles.strong}>
                {run.text}
              </Text>
            ) : (
              run.text
            ),
          )}
        </Text>
      ) : null}
    </View>
  )
}

/**
 * A run's style for @react-pdf, which draws the standard fonts by name: bold and italic choose the
 * Helvetica face rather than a weight. Inside a heading every run is already bold.
 */
const pdfRunStyle = (run: TextRun, bold: boolean) => {
  const { fontWeight, fontStyle, ...style } = runStyle(bold ? { ...run, bold: true } : run)
  const face = `${fontWeight === 700 ? 'Bold' : ''}${fontStyle ? 'Oblique' : ''}`
  return face ? { ...style, fontFamily: `Helvetica-${face}` } : style
}

/** Paragraph text in its marked styles, with any run that carries an address drawn as a link. */
const Runs = ({ runs, bold = false }: { runs: Array<TextRun>; bold?: boolean }) =>
  runs.map((run, at) => {
    const style = pdfRunStyle(run, bold)
    if (run.href) {
      return (
        <Link key={at} src={run.href} style={[styles.link, style]}>
          {run.text}
        </Link>
      )
    }
    return Object.keys(style).length > 0 ? (
      <Text key={at} style={style}>
        {run.text}
      </Text>
    ) : (
      run.text
    )
  })

const alignStyle = (align: TemplateAlign | undefined) => (align ? { textAlign: align } : {})

const logoAlignStyle = (align: TemplateAlign | undefined) =>
  align === 'center'
    ? { alignSelf: 'center' as const }
    : align === 'right'
      ? { alignSelf: 'flex-end' as const }
      : {}

/** Titles and headings are bold throughout; a subtitle is plain gray text. */
const isBoldStyle = (style: TemplateParagraphStyle | undefined): boolean =>
  style !== undefined && style !== 'subtitle'

const ParagraphView = ({
  segment,
  model,
  logoDataUrl,
}: {
  segment: TemplateParagraph
  model: QuotePresentationModel
  logoDataUrl?: string | undefined
}) => (
  <View>
    {paragraphContent(segment.parts, model).map((part, index) =>
      part.kind === 'logo' ? (
        logoDataUrl ? (
          <Image
            key={index}
            src={logoDataUrl}
            style={[styles.logoImage, logoAlignStyle(segment.align)]}
          />
        ) : null
      ) : (
        <Text key={index} style={[styles[segment.style ?? 'paragraph'], alignStyle(segment.align)]}>
          <Runs runs={part.runs} bold={isBoldStyle(segment.style)} />
        </Text>
      ),
    )}
  </View>
)

/**
 * One row per item: its bullet or number, then its text, so wrapped lines hang under the text.
 * An aligned list keeps each marker beside its text instead, as the email's does.
 */
const ListView = ({ segment, model }: { segment: TemplateList; model: QuotePresentationModel }) => {
  const items = listItemRuns(segment.items, model)
  if (items.length === 0) {
    return null
  }
  const marker = (at: number) => (segment.ordered ? `${(segment.start ?? 1) + at}.` : '•')
  return (
    <View style={styles.list}>
      {items.map((runs, at) =>
        segment.align ? (
          <Text key={at} style={[styles.alignedListItem, alignStyle(segment.align)]}>
            {`${marker(at)} `}
            <Runs runs={runs} />
          </Text>
        ) : (
          <View key={at} style={styles.listItem}>
            <Text style={styles.listMarker}>{marker(at)}</Text>
            <Text style={styles.listText}>
              <Runs runs={runs} />
            </Text>
          </View>
        ),
      )}
    </View>
  )
}

const QuotePdf = ({
  config,
  model,
  logoDataUrl,
  thumbnailUrls = {},
}: {
  config: QuoteTemplateConfig
  model: QuotePresentationModel
  logoDataUrl?: string
  thumbnailUrls?: Record<string, string>
}) => {
  const segments = quoteOutputSegments(config, model)
  const footer = textRuns(config.footer, model)

  return (
    <Document
      title={model.reference ?? 'Quote'}
      {...(model.sender.name === null ? {} : { author: model.sender.name })}
      creationDate={new Date(model.createdAt)}
      modificationDate={new Date(model.createdAt)}
    >
      <Page size="LETTER" style={styles.page}>
        {segments.map((segment, at) =>
          segment.kind === 'paragraph' ? (
            <ParagraphView key={at} segment={segment} model={model} logoDataUrl={logoDataUrl} />
          ) : segment.kind === 'list' ? (
            <ListView key={at} segment={segment} model={model} />
          ) : (
            <SectionSegment key={at} section={segment} thumbnailUrls={thumbnailUrls} />
          ),
        )}
        {footer.length > 0 ? (
          <Text style={styles.footer}>
            <Runs runs={footer} />
          </Text>
        ) : null}
      </Page>
    </Document>
  )
}

/** The name a quote's PDF is saved under: its reference, made safe for a file and a header. */
export const quotePdfFilename = (reference: string | null): string => `${fileStem(reference)}.pdf`

export const renderQuotePdf = async (input: {
  config: QuoteTemplateConfig
  model: QuotePresentationModel
  logoDataUrl?: string
  thumbnailUrls?: Record<string, string>
}): Promise<Buffer> => Buffer.from(await renderToBuffer(<QuotePdf {...input} />))
