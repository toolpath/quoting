// Server-only: the email and PDF renderers and what the server builds beside them. These pull in
// React PDF, React Email and Node image encoding, so browser code never imports this file.
export { renderQuoteEmail } from './quote-email'
export { quotePdfFilename, renderQuotePdf } from './quote-pdf'
export { money, renderedSubject, shortDate } from './rendering'
export { quoteOutputSegments } from './sections'
export {
  sampleQuotePresentation,
  sampleQuotePresentationFor,
  sampleThumbnailUrls,
  type SampleQuoteScenario,
} from './sample'
