import { Button } from '@toolpath/ui'
import { useState, type FC } from 'react'
import { ApiError, recheckPartDfm, type EstimateStatePayload, type PartDfmView } from '../../api'
import { useAskUnsend } from '../../plan/update-plan'
import { withUnsendRetry } from '../../common/with-confirm-retry'

/**
 * Why a part's DFM flags may not be the whole story, and the way to fix it: the shop's rules
 * changed since it was checked, it was never checked, or it was checked without its feature
 * measurements. Nothing for a part whose flags are current. A recheck plans nothing and bills
 * nothing; it reads the part again against the rules now — and where that changes the time the rules
 * add, the part is repriced: approved again, and a sent quote unsent, asked first.
 */
export const DfmStatus: FC<{
  partId: string
  dfm: PartDfmView | null
  /** Whether the part has times to check: none, and there is nothing to say yet. */
  hasTimes: boolean
  readOnly: boolean
  /** The part's estimate as the recheck left it. */
  onChecked: (estimate: EstimateStatePayload) => void
}> = ({ partId, dfm, hasTimes, readOnly, onChecked }) => {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const askUnsend = useAskUnsend('recheck')
  const note = !hasTimes
    ? null
    : !dfm
      ? 'Not checked against the rules yet'
      : dfm.stale
        ? 'The rules changed since this part was checked'
        : !dfm.geometry
          ? 'Checked without the feature measurements: only times and tools were checked'
          : null
  if (!note) {
    return null
  }
  const recheck = async () => {
    setBusy(true)
    setError(null)
    try {
      const checked = await withUnsendRetry(
        (unsend) => recheckPartDfm(partId, { unsend }),
        askUnsend,
      )
      if (checked) {
        onChecked(checked)
      }
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'Could not check the part.')
    } finally {
      setBusy(false)
    }
  }
  // A recheck that failed says why beside the reason it was asked for, which still holds.
  return (
    <div className="mb-3 flex items-center justify-between gap-3 rounded-lg border border-gray-100 bg-white px-3 py-2 text-sm text-gray-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100">
      <span className="flex min-w-0 flex-col gap-0.5">
        <span>{note}</span>
        {error ? (
          <span role="alert" className="text-xs text-danger">
            {error}
          </span>
        ) : null}
      </span>
      {readOnly ? null : (
        <Button variant="secondary" size="sm" onClick={() => void recheck()} disabled={busy}>
          {dfm ? 'Recheck' : 'Check'}
        </Button>
      )}
    </div>
  )
}
