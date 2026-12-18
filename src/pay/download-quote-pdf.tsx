import { DownloadSimpleIcon } from '@phosphor-icons/react'
import { Button } from '@toolpath/ui'
import { useState, type FC } from 'react'
import { ApiError, fetchPayQuotePdf } from '../api'
import { download } from '../common/download'

/**
 * The quote as a PDF, for the customer to keep or pass on — the document the shop would send.
 *
 * Fetched, then saved, so the page stays put either way: a refusal is a line under the button
 * rather than a page of raw error in its place. A 409 is the quote changing under the page, which
 * is told to look again.
 */
export const DownloadQuotePdf: FC<{ token: string; onRefused: () => void }> = ({
  token,
  onRefused,
}) => {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      const { blob, filename } = await fetchPayQuotePdf(token)
      download(blob, filename)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not download the quote. Try again.')
      if (err instanceof ApiError && err.status === 409) {
        onRefused()
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mb-4 flex flex-col items-end gap-1">
      <Button variant="secondary" onClick={() => void save()} disabled={busy} isLoading={busy}>
        <span className="flex items-center gap-1">
          <DownloadSimpleIcon className="size-3.5" aria-hidden />
          Download PDF
        </span>
      </Button>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  )
}
