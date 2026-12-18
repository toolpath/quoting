import { Combobox, FormField } from '@toolpath/ui'
import { useMemo, type ReactNode } from 'react'

/** The choice of none, offered first where a setting may be left unset: "None", or `noneLabel`. */
interface NoneChoice {
  id: ''
  name: string
  /** Its choice in the list. Not `label`: Base UI reads an item with one as a label-and-value pair. */
  listed: string
  none: true
}

const isNone = (choice: { id: string }): choice is NoneChoice => 'none' in choice

/**
 * A field for picking one of the workspace's settings — a material, a machine, an estimate profile
 * — so every dialog that asks for one asks the same way. Given `onNone`, "None" (or `noneLabel`) is
 * offered first and stands for no value: a setting that may be left unset, as a process's may.
 */
export const ProfilePicker = <Summary extends { id: string; name: string }>({
  label,
  noun,
  profiles,
  value,
  loading,
  disabled = false,
  onChange,
  onNone,
  noneLabel = 'None',
  searchable = true,
  compact = false,
  help,
}: {
  label: string
  noun: string
  profiles: ReadonlyArray<Summary>
  value: Summary | null
  loading: boolean
  disabled?: boolean
  onChange: (profile: Summary) => void
  /** Offers "None", chosen with this. Omitted, a value once chosen cannot be cleared. */
  onNone?: () => void
  /** What the choice of none says, in the list and the field: "No machine". Default "None". */
  noneLabel?: string
  /** Whether the list can be searched; off for a few fixed choices. */
  searchable?: boolean
  compact?: boolean
  /** A `HelpPopover` beside the label. */
  help?: ReactNode
}) => {
  // Kept while it reads the same, as the list is: a new one would reset a list open.
  const none = useMemo(
    (): NoneChoice => ({ id: '', name: noneLabel, listed: noneLabel, none: true }),
    [noneLabel],
  )
  const offersNone = onNone !== undefined
  const items = useMemo(
    () => (offersNone ? [none, ...profiles] : [...profiles]),
    [offersNone, none, profiles],
  )
  // "None" only once the list has loaded: until then a value not yet found reads as loading.
  const shown = value ?? (onNone && !loading ? none : null)
  return (
    <FormField label={label} help={help}>
      <Combobox<Summary | NoneChoice>
        items={items}
        value={shown}
        onValueChange={(profile) => {
          if (profile && isNone(profile)) {
            onNone?.()
          } else if (profile) {
            onChange(profile)
          }
        }}
        // Typed as the kit has them, but the combobox hands over null where nothing is chosen.
        itemToStringLabel={(profile: Summary | NoneChoice | null) => profile?.name ?? ''}
        itemToStringValue={(profile: Summary | NoneChoice | null) => profile?.id ?? ''}
        isItemEqualToValue={(a: Summary | NoneChoice | null, b: Summary | NoneChoice | null) =>
          a?.id === b?.id
        }
        disabled={disabled || loading}
        size={compact ? 'sm' : 'lg'}
        variant="secondary"
      >
        <Combobox.Button placeholder={loading ? `Loading ${noun}s…` : `Choose a ${noun}`} />
        {searchable ? <Combobox.Input placeholder={`Search ${noun}s…`} /> : null}
        <Combobox.Popover>
          <Combobox.List>
            {(profile: Summary | NoneChoice) => (
              <Combobox.Item key={profile.id || 'none'} value={profile}>
                {isNone(profile) ? profile.listed : profile.name}
              </Combobox.Item>
            )}
          </Combobox.List>
          <Combobox.Empty>No {noun}s found.</Combobox.Empty>
        </Combobox.Popover>
      </Combobox>
    </FormField>
  )
}
