import type { Workholding } from '@toolpath/plan'
import { HelpPopover } from '@toolpath/ui'
import type { FC } from 'react'
import { dropdownProps } from '../common/modal'
import { DocsLink } from '../docs/docs-link'
import { ProfilePicker } from './profile-picker'

/**
 * How each of the Engine's workholdings (`WORKHOLDINGS`) reads wherever one is shown, in the
 * order a picker offers them: the default first.
 */
export const WORKHOLDING_LABELS: Record<Workholding, string> = {
  syntheticVise: 'Vise',
  vacuumTable: 'Vacuum table',
  thinAir: 'None',
}

/**
 * What a part is held in with none chosen (saved as null): this app's default. The Engine's own is
 * none (`thinAir`).
 */
export const DEFAULT_WORKHOLDING: Workholding = 'syntheticVise'

/** How a workholding reads: the default's, for none chosen. */
export const workholdingLabel = (value: Workholding | null | undefined): string =>
  WORKHOLDING_LABELS[value ?? DEFAULT_WORKHOLDING]

/** The workholdings as a picker offers them. */
export const WORKHOLDING_CHOICES: ReadonlyArray<{ id: Workholding; name: string }> = (
  ['syntheticVise', 'vacuumTable', 'thinAir'] as const
).map((id) => ({ id, name: WORKHOLDING_LABELS[id] }))

/** How the part is held, picked as a machine is (`ProfilePicker`), from the few the Engine has. */
export const WorkholdingPicker: FC<{
  value: Workholding
  disabled: boolean
  onChange: (next: Workholding) => void
}> = ({ value, disabled, onChange }) => (
  <ProfilePicker
    label="Workholding"
    noun="workholding"
    profiles={WORKHOLDING_CHOICES}
    value={WORKHOLDING_CHOICES.find((choice) => choice.id === value) ?? null}
    loading={false}
    disabled={disabled}
    searchable={false}
    onChange={(choice) => onChange(choice.id)}
    help={
      <HelpPopover label="About Workholding" size="sm" popupProps={dropdownProps}>
        How the part is held in this setup. A Vacuum table turns a 3+2 setup with no tilted features
        into a 3 axis one. <DocsLink place="plan-part#workholding" />
      </HelpPopover>
    }
  />
)
