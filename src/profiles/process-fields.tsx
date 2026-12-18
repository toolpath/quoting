import { Checkbox, Input, FormField } from '@toolpath/ui'
import { useId, type FC } from 'react'
import { stockProfileApi, type ProcessInput } from '../api'
import { Note } from '../common/note'
import { RuleSetChecklist } from './dfm-rule-set-picker'
import { usePartProfiles } from './part-inputs-fields'
import { ProfilePicker } from './profile-picker'
import { ToolCribPicker } from './tool-crib-picker'
import { useProfiles } from './use-profiles'

const DEFAULT_LABEL = 'Use as the default process for new uploads'

/** The one of `profiles` an id names, or null. */
const named = <Profile extends { id: string }>(
  profiles: ReadonlyArray<Profile>,
  id: string | null,
): Profile | null => profiles.find((profile) => profile.id === id) ?? null

/**
 * The fields of a process: its name, then the settings a part starts with, in the order a part's
 * inputs are asked for — material, machine, tool crib, stock, DFM rules — and whether new uploads
 * start with it. Each control is the one a part's own setting is chosen with; each may be left
 * unset ("None", an empty crib or no rule sets), leaving a part's own value.
 */
export const ProcessFields: FC<{
  value: ProcessInput
  disabled?: boolean
  onChange: (next: ProcessInput) => void
}> = ({ value, disabled = false, onChange }) => {
  const { materials, machines, libraries, explicitLibraries, ruleSets } = usePartProfiles()
  const stocks = useProfiles(stockProfileApi.list)
  const material = named(materials.profiles, value.materialId)
  // The crib and rule set lists say their own failures; the pickers above them, here, with a Retry.
  const failed = [materials, machines, stocks].filter((each) => each.error)
  const error = failed[0]?.error ?? null
  const retry = () => failed.forEach((each) => each.reload())
  const set = (patch: Partial<ProcessInput>) => onChange({ ...value, ...patch })
  const rulesLabel = useId()

  return (
    <>
      <FormField label="Name">
        <Input
          variant="secondary"
          id="process-name"
          name="name"
          required
          placeholder="3-axis aluminum"
          value={value.name}
          disabled={disabled}
          onValueChange={(next) => set({ name: next ?? '' })}
        />
      </FormField>
      {error ? (
        <Note kind="failed" action={{ label: 'Retry', onClick: retry }}>
          {error}
        </Note>
      ) : null}
      <ProfilePicker
        label="Material"
        noun="material"
        profiles={materials.profiles}
        value={material}
        loading={materials.loading}
        disabled={disabled}
        onChange={(chosen) => set({ materialId: chosen.id })}
        onNone={() => set({ materialId: null })}
      />
      <ProfilePicker
        label="Machine"
        noun="machine"
        profiles={machines.profiles}
        value={named(machines.profiles, value.machineProfileId)}
        loading={machines.loading}
        disabled={disabled}
        onChange={(chosen) => set({ machineProfileId: chosen.id })}
        onNone={() => set({ machineProfileId: null })}
      />
      <ToolCribPicker
        crib={value.toolCrib}
        libraries={libraries}
        explicitLibraries={explicitLibraries}
        materialFamily={material?.family ?? null}
        disabled={disabled}
        onChange={(toolCrib) => set({ toolCrib })}
        emptyMessage="No tool library. Parts keep the crib they have."
      />
      <ProfilePicker
        label="Stock"
        noun="stock setting"
        profiles={stocks.profiles}
        value={named(stocks.profiles, value.stockProfileId)}
        loading={stocks.loading}
        disabled={disabled}
        onChange={(chosen) => set({ stockProfileId: chosen.id })}
        onNone={() => set({ stockProfileId: null })}
      />
      <div className="text-sm text-gray dark:text-zinc-300">
        <span id={rulesLabel}>Rules</span>
        <div
          role="group"
          aria-labelledby={rulesLabel}
          className="mt-1 rounded-lg border border-gray-200 p-1 dark:border-zinc-800"
        >
          <RuleSetChecklist
            sets={ruleSets}
            value={value.dfmRuleSetIds}
            disabled={disabled}
            onChange={(dfmRuleSetIds) => set({ dfmRuleSetIds })}
          />
        </div>
      </div>
      <label className="flex items-center gap-2 text-sm text-gray-600 dark:text-zinc-100">
        <Checkbox
          name="isDefault"
          aria-label={DEFAULT_LABEL}
          checked={value.isDefault ?? false}
          disabled={disabled}
          onChange={(isDefault) => set({ isDefault })}
        />
        {DEFAULT_LABEL}
      </label>
    </>
  )
}
