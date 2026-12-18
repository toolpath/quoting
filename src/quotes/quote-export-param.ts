import { useLocation, useNavigate, useSearchParams } from 'react-router'
import { isRecord } from './offer/guards'

/** The quote's export previews: its PDF, its email, and a won quote's packing slip. */
export type QuoteExport = 'pdf' | 'email' | 'packing-slip'

const EXPORTS: ReadonlyArray<QuoteExport> = ['pdf', 'email', 'packing-slip']

/**
 * Which of the quote's export previews is open, if any, held in the URL (`?export=pdf`,
 * `?export=email` or `?export=packing-slip`) beside the revision.
 *
 * In the URL rather than in the document's state because the timeline has to know too: a preview
 * covers the quote's page, so its Quote heading is not the page being read, and pressing it — a
 * link to the plain page — is the way back to the quote. Back closes it as well. Opening adds a
 * history entry, and closing one opened here goes back past it, so there is one quote page in the
 * history rather than two; a preview reached by a link of its own closes in place instead.
 */
export const useOpenExport = () => {
  const [searchParams, setSearchParams] = useSearchParams()
  const location = useLocation()
  const navigate = useNavigate()
  const value = searchParams.get('export')
  const open = EXPORTS.find((kind) => kind === value) ?? null
  const show = (kind: QuoteExport) =>
    setSearchParams(
      (current) => {
        const next = new URLSearchParams(current)
        next.set('export', kind)
        return next
      },
      { state: { openedHere: true } },
    )
  const close = () => {
    if (isRecord(location.state) && location.state['openedHere'] === true) {
      void navigate(-1)
      return
    }
    setSearchParams(
      (current) => {
        const next = new URLSearchParams(current)
        next.delete('export')
        return next
      },
      { replace: true },
    )
  }
  return { open, show, close }
}
