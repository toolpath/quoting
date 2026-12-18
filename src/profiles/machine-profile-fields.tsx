import { MACHINE_PROCESSES, type MachineProcess, SETUP_PROCESSES } from '@toolpath/plan'
import { HelpPopover, Input, FormField } from '@toolpath/ui'
import type { FC } from 'react'
import { ApiError, type MachineProfileInput } from '../api'
import { dropdownProps } from '../common/modal'
import { DocsLink } from '../docs/docs-link'
import { Note } from '../common/note'
import { SegmentedChoice } from '../common/segmented-choice'
import { DEFAULT_TILT_DEG, MAX_TILT_DEG } from '@toolpath/quoting/inputs'
import { PROCESS_WORDS } from '../plan/plan-words'

/** What a new machine runs, and one saved before processes: the milling ones. */
export const MILLING: ReadonlyArray<MachineProcess> = SETUP_PROCESSES

/** Why the last process on can't be turned off. */
const LAST_ONE = 'Keep at least one process on'

/** A machine's processes with one turned on or off, in their usual order. */
export const toggledProcess = (
  processes: ReadonlyArray<MachineProcess>,
  process: MachineProcess,
): Array<MachineProcess> =>
  MACHINE_PROCESSES.filter((each) => (each === process) !== processes.includes(each))

/**
 * The processes a machine's setups can use, each turned on or off (`SegmentedChoice`, as a setup's
 * Process Type): 3 axis and 3+2, at least one on — the last one on says why it stays. Read-only
 * while `disabled`.
 */
export const MachineProcesses: FC<{
  processes: ReadonlyArray<MachineProcess>
  disabled?: boolean | undefined
  onChange: (next: Array<MachineProcess>) => void
}> = ({ processes, disabled = false, onChange }) => (
  <div className="flex flex-col gap-1.5">
    <span className="flex items-center gap-1 text-sm text-gray dark:text-zinc-300">
      Processes
      <HelpPopover label="About Processes" size="sm" popupProps={dropdownProps}>
        A setup on this machine can be 3 axis or 3+2. A 3+2 setup tilts to other directions, up to
        Max tilt. <DocsLink place="settings/machines#axes-and-tilt" />
      </HelpPopover>
    </span>
    <SegmentedChoice
      label="Processes"
      multi
      segments={MACHINE_PROCESSES.map((process) => ({
        value: process,
        label: PROCESS_WORDS[process],
        blocked: processes.length === 1 && processes[0] === process ? LAST_ONE : null,
      }))}
      on={(process) => processes.includes(process)}
      onPick={disabled ? undefined : (process) => onChange(toggledProcess(processes, process))}
    />
  </div>
)

/**
 * The server's refusal of a machine's processes or tilt (400 `invalid_processes`, `invalid_tilt`),
 * said at those fields.
 */
export const processesOrTiltRefusal = (err: unknown): string | null =>
  err instanceof ApiError &&
  (err.body?.error === 'invalid_processes' || err.body?.error === 'invalid_tilt')
    ? err.message
    : null

/** A machine's tilt as its field shows it: 90 for one that runs 3+2 and states none. */
export const shownTilt = (value: Pick<MachineProfileInput, 'maxTiltDeg'>): number =>
  value.maxTiltDeg ?? DEFAULT_TILT_DEG

/**
 * Why a machine's tilt can't be saved, or null: one that runs 3+2 tilts above 0° and at most 180°.
 */
export const tiltRefusal = (value: MachineProfileInput): string | null => {
  const tilt = shownTilt(value)
  return (value.processes ?? MILLING).includes('3+2') && !(tilt > 0 && tilt <= MAX_TILT_DEG)
    ? `Give a max tilt above 0° and at most ${MAX_TILT_DEG}°.`
    : null
}

/** A typed tilt as a number: what is not one is 0, which the tilt's check refuses. */
const typedTilt = (raw: string | null): number => {
  const typed = Number(raw ?? '')
  return Number.isNaN(typed) ? 0 : typed
}

/**
 * A machine's processes changed: 3+2 turned on starts from the tilt shown, 90° where it states
 * none; turned off, the tilt typed is kept for turning it on again (the server stores none).
 */
const withProcesses = (
  value: MachineProfileInput,
  processes: Array<MachineProcess>,
): MachineProfileInput => ({ ...value, processes, maxTiltDeg: shownTilt(value) })

/** A figure at least zero, at `places` decimals. Blank means zero. */
const amount = (raw: string | null, places: number): number => {
  const parsed = Number(raw ?? '')
  return Number.isFinite(parsed) ? Number(Math.max(0, parsed).toFixed(places)) : 0
}

/**
 * The fields of a machine profile: its name, how fast its spindle turns, how long it takes to
 * change tools — added to each action that reaches for a different tool, since the Engine's
 * machining times leave tool changes out — the processes its setups can use, at least one, and
 * with 3+2 how far it tilts.
 */
export const MachineProfileFields: FC<{
  value: MachineProfileInput
  disabled?: boolean | undefined
  onChange: (next: MachineProfileInput) => void
  /** Why the server refused what was sent of these fields, said where it belongs. */
  refused?: string | null | undefined
}> = ({ value, disabled = false, onChange, refused = null }) => {
  const processes = value.processes ?? MILLING
  return (
    <>
      <FormField label="Name">
        <Input
          variant="secondary"
          id="machine-profile-name"
          name="name"
          required
          placeholder="Haas VF-2"
          value={value.name}
          disabled={disabled}
          onValueChange={(next) => onChange({ ...value, name: next ?? '' })}
        />
      </FormField>
      <div className="grid grid-cols-2 gap-3">
        <FormField
          label="Max spindle speed"
          help={
            <HelpPopover label="About Max spindle speed" size="sm" popupProps={dropdownProps}>
              No tool in the plan runs faster than this.{' '}
              <DocsLink place="settings/machines#times" />
            </HelpPopover>
          }
        >
          <Input
            variant="secondary"
            id="machine-profile-max-rpm"
            name="maxRpm"
            type="number"
            min="1"
            step="1"
            textEnd
            suffix="RPM"
            value={String(value.maxRpm)}
            disabled={disabled}
            onValueChange={(next) => onChange({ ...value, maxRpm: amount(next, 0) })}
          />
        </FormField>
        <FormField
          label="Tool change time"
          help={
            <HelpPopover label="About Tool change time" size="sm" popupProps={dropdownProps}>
              Added to each operation that changes tool, because the plan’s cut times leave tool
              changes out. <DocsLink place="settings/machines#times" />
            </HelpPopover>
          }
        >
          <Input
            variant="secondary"
            id="machine-profile-tool-change"
            name="toolChangeSeconds"
            type="number"
            min="0"
            step="0.01"
            textEnd
            suffix="sec"
            value={String(value.toolChangeSeconds)}
            disabled={disabled}
            onValueChange={(next) => onChange({ ...value, toolChangeSeconds: amount(next, 2) })}
          />
        </FormField>
      </div>
      <MachineProcesses
        processes={processes}
        disabled={disabled}
        onChange={(next) => onChange(withProcesses(value, next))}
      />
      {processes.includes('3+2') ? (
        <div className="grid grid-cols-2 gap-3">
          <FormField
            label="Max tilt"
            help={
              <HelpPopover label="About Max tilt" size="sm" popupProps={dropdownProps}>
                How far the machine tilts its tool. A 3+2 setup machines only features within it;
                Apply refuses one placed beyond it.{' '}
                <DocsLink place="settings/machines#axes-and-tilt" />
              </HelpPopover>
            }
          >
            <Input
              variant="secondary"
              id="machine-profile-max-tilt"
              name="maxTiltDeg"
              type="number"
              step="any"
              textEnd
              suffix="°"
              value={String(shownTilt(value))}
              disabled={disabled}
              onValueChange={(next) => onChange({ ...value, maxTiltDeg: typedTilt(next) })}
            />
          </FormField>
        </div>
      ) : null}
      {refused ? (
        <Note kind="failed" role="alert">
          {refused}
        </Note>
      ) : null}
    </>
  )
}
