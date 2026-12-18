import { useEffect, useState, type FC } from 'react'
import { useNavigate, useParams } from 'react-router'
import { ApiError, fetchImport, type ImportResult, type PendingImportView } from '../api'
import { LoadErrorPage, NotFoundPage } from '../common/page-error'
import { reason } from '../common/toast-message'
import { Dashboard } from '../quotes/dashboard'
import { quotePath } from '../quotes/quote-route'
import { ImportDialog } from './import-dialog'

/**
 * Files sent without a key — from a script or a mail service, say — shown in the importer over the dashboard,
 * then the quote they went into. A file that cannot go in refuses the claim, so the importer stays
 * open to try again or leave it out. Claimed before, by this workspace, the page goes straight to
 * that quote. Cancel leaves the import to claim until it expires.
 */
export const ImportPage: FC = () => {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const [view, setView] = useState<PendingImportView | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    fetchImport(id).then(
      (found) => {
        if ('claimedQuoteId' in found) {
          void navigate(quotePath(found.claimedQuoteId), { replace: true })
        } else {
          setView(found)
        }
      },
      (err: unknown) => setError(err),
    )
    // Read once per attempt: `navigate` changing must not read it again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, attempt])

  const imported = ({ quoteId }: ImportResult) => {
    void navigate(quotePath(quoteId), { replace: true })
  }
  const failed = Boolean(error)

  if (error instanceof ApiError && error.status === 404) {
    return (
      <NotFoundPage title="Import not found">
        This import has expired or was already used. Send it again.
      </NotFoundPage>
    )
  }
  if (failed) {
    return (
      <LoadErrorPage
        title="Import failed"
        message={reason(error, 'Could not load the import.')}
        onRetry={() => {
          setError(null)
          setAttempt((count) => count + 1)
        }}
      />
    )
  }
  return (
    <>
      <Dashboard />
      {view ? (
        <ImportDialog
          view={view}
          onImported={imported}
          onClose={() => {
            void navigate('/', { replace: true })
          }}
        />
      ) : null}
    </>
  )
}
