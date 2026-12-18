import type { FC } from 'react'
import type { ProcessSummary } from '../api'
import { Note } from '../common/note'
import { ProfilePicker } from './profile-picker'
import type { ProfilesState } from './use-profiles'

/**
 * A field for picking one of the workspace's processes, wherever a process is picked for something
 * — a part's in Plan Part, and later a folder's. It knows nothing of what the process is picked
 * for: the caller applies it. A value naming no process, or one since deleted, reads as none
 * chosen. A list that failed to load says so above it, with a Retry, as the other pickers' lists
 * do.
 */
export const ProcessPicker: FC<{
  /** The process chosen, or null for none. */
  value: string | null
  processes: ProfilesState<ProcessSummary>
  disabled?: boolean
  onChoose: (process: ProcessSummary) => void
}> = ({ value, processes, disabled = false, onChoose }) => (
  <>
    {processes.error ? (
      <Note kind="failed" action={{ label: 'Retry', onClick: processes.reload }}>
        {processes.error}
      </Note>
    ) : null}
    <ProfilePicker
      label="Process"
      noun="process"
      profiles={processes.profiles}
      value={processes.profiles.find((process) => process.id === value) ?? null}
      loading={processes.loading}
      disabled={disabled}
      onChange={onChoose}
    />
  </>
)
