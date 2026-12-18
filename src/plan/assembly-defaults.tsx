import { useEffect, useRef, useState, type FC } from 'react'
import { ApiError, setAssemblyDefaults, type AssemblyDefaults as Defaults } from '../api'
import { Note } from '../common/note'
import { useSameJson } from '../common/use-same-list'
import { usePartProfiles } from '../profiles/part-inputs-fields'
import { ProfilePicker } from '../profiles/profile-picker'
import { ToolCribPicker } from '../profiles/tool-crib-picker'
import { DEFAULT_WORKHOLDING, WorkholdingPicker } from '../profiles/workholding'

/** Which of the defaults a refusal is about, where the server named one. */
type DefaultsField = 'machine' | 'toolCrib'

/** A refusal of the defaults: why, and the field it is about, or null for the whole. */
interface Refused {
  field: DefaultsField | null
  message: string
}

const refusedOf = (err: unknown): Refused => {
  const field = err instanceof ApiError ? err.body?.field : null
  return {
    field: field === 'machine' || field === 'toolCrib' ? field : null,
    message: err instanceof Error ? err.message : 'Could not save the defaults.',
  }
}

/**
 * An assembly's Defaults (the Assembly card): the machine, workholding and tool crib the first setup
 * added to each of its parts' plans starts with. Saved as each is chosen (`setAssemblyDefaults`), not
 * held for Apply: nothing is planned from them. A refusal is said under the field it is about, and
 * the defaults as saved put back.
 */
export const AssemblyDefaults: FC<{
  assemblyId: string
  defaults: Defaults
  locked: boolean
  /** Read the assembly again: the parts carry its defaults. */
  onChanged: () => void
}> = ({ assemblyId, defaults, locked, onChanged }) => {
  const profiles = usePartProfiles()
  const { machines, libraries, explicitLibraries } = profiles
  const [shown, setShown] = useState(defaults)
  const [refused, setRefused] = useState<Refused | null>(null)
  // The defaults as last read, for a refusal to put back: the same while they read the same.
  const saved = useSameJson(defaults)
  // The defaults as read again: what this card shows, unless a save of its own is on its way.
  const [shownFor, setShownFor] = useState(saved)
  if (shownFor !== saved) {
    setShownFor(saved)
    setShown(saved)
  }
  // As read last, for a refusal landing after a read meanwhile.
  const latest = useRef(saved)
  useEffect(() => {
    latest.current = saved
  }, [saved])
  // One save at a time: the fields wait for it, so a refusal puts back the defaults as saved.
  const [saving, setSaving] = useState(false)
  const save = (next: Defaults) => {
    setShown(next)
    setRefused(null)
    setSaving(true)
    setAssemblyDefaults(assemblyId, next)
      .then(onChanged, (err: unknown) => {
        setShown(latest.current)
        setRefused(refusedOf(err))
      })
      .finally(() => setSaving(false))
  }
  const disabled = locked || saving
  const noteFor = (field: DefaultsField | null) =>
    refused?.field === field ? (
      <Note kind="failed" role="alert">
        {refused.message}
      </Note>
    ) : null
  const failed = [machines, libraries, explicitLibraries].find((each) => each.error)
  return (
    <section className="flex flex-col gap-3 border-t border-gray-100 p-3 dark:border-zinc-800">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-gray dark:text-zinc-300">
        Defaults
      </h3>
      {failed ? (
        <Note kind="failed" action={{ label: 'Retry', onClick: failed.reload }}>
          {failed.error}
        </Note>
      ) : null}
      <ProfilePicker
        label="Machine"
        noun="machine"
        profiles={machines.profiles}
        value={machines.profiles.find((each) => each.id === shown.machineProfileId) ?? null}
        loading={machines.loading}
        disabled={disabled}
        onChange={(machine) => save({ ...shown, machineProfileId: machine.id })}
        onNone={() => save({ ...shown, machineProfileId: null })}
        noneLabel="No machine"
      />
      {noteFor('machine')}
      <WorkholdingPicker
        value={shown.workholding ?? DEFAULT_WORKHOLDING}
        disabled={disabled}
        onChange={(workholding) => save({ ...shown, workholding })}
      />
      <ToolCribPicker
        crib={shown.toolCrib}
        libraries={libraries}
        explicitLibraries={explicitLibraries}
        materialFamily={null}
        disabled={disabled}
        onChange={(toolCrib) => save({ ...shown, toolCrib })}
      />
      {noteFor('toolCrib')}
      {noteFor(null)}
    </section>
  )
}
