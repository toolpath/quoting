import type { FC } from 'react'
import type { DraftSetup, CribLibrary } from '@toolpath/plan'
import type { MachineProfileSummary } from '../api'
import { Note } from '../common/note'
import type { PartProfileStates } from '../profiles/part-inputs-fields'
import { ProfilePicker } from '../profiles/profile-picker'
import { ToolCribPicker } from '../profiles/tool-crib-picker'

/**
 * A setup's machine — or none — and its tool crib, at the top of its card. Under the machine, why a
 * change to it was just refused (`refused`). Every change is one plan edit, held until Apply;
 * `disabled` leaves both read-only.
 */
export const SetupMachine: FC<{
  setup: Pick<DraftSetup, 'machineProfileId' | 'toolCrib'>
  /** The workspace's lists, loaded once for the page. */
  profiles: PartProfileStates
  /** The part's material, as held: what orders a crib's libraries. */
  materialId: string | null
  disabled: boolean
  /** Why the machine just chosen was refused; null for none. */
  refused: string | null
  /** A machine chosen, or none (null). */
  onMachine: (machine: MachineProfileSummary | null) => void
  onToolCrib: (toolCrib: ReadonlyArray<CribLibrary>) => void
}> = ({ setup, profiles, materialId, disabled, refused, onMachine, onToolCrib }) => {
  const { materials, machines, libraries, explicitLibraries } = profiles
  const family = materials.profiles.find((each) => each.id === materialId)?.family ?? null
  const failed = [materials, machines, libraries, explicitLibraries].filter((each) => each.error)
  const machine = machines.profiles.find((each) => each.id === setup.machineProfileId) ?? null
  return (
    <div className="flex flex-col gap-3">
      {failed.length > 0 ? (
        <Note
          kind="failed"
          action={{ label: 'Retry', onClick: () => failed.forEach((each) => each.reload()) }}
        >
          {failed[0]!.error}
        </Note>
      ) : null}
      <div className="flex flex-col gap-1">
        <ProfilePicker
          label="Machine"
          noun="machine"
          profiles={machines.profiles}
          value={machine}
          loading={machines.loading}
          disabled={disabled}
          onChange={onMachine}
          onNone={() => onMachine(null)}
          noneLabel="No machine"
        />
        {refused ? (
          <Note kind="attention" role="alert">
            {refused}
          </Note>
        ) : null}
      </div>
      <ToolCribPicker
        crib={[...setup.toolCrib]}
        libraries={libraries}
        explicitLibraries={explicitLibraries}
        materialFamily={family}
        disabled={disabled}
        onChange={onToolCrib}
      />
    </div>
  )
}
