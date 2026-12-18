import type { FC, ReactElement } from 'react'
import { CaretDownIcon, GearSixIcon } from '@phosphor-icons/react'
import { Combobox, Menu, Tooltip, cn } from '@toolpath/ui'
import { CONTROL_SCHEME_OPTIONS, type ControlScheme } from '@toolpath/viewer'
import type { ViewerPrefs } from '../common/viewer-prefs-context'

/*
  Loaded with `viewer-tools.tsx`, behind its `lazy`: the presets' list comes from `@toolpath/viewer`,
  which brings three.js with it.
*/

interface Props {
  prefs: ViewerPrefs
  onChange: (change: Partial<ViewerPrefs>) => void
}

interface Option<T extends string> {
  value: T
  label: string
}

/** Every CAD preset the viewer package knows, in its order: Toolpath, Fusion, Alias, Inventor, … */
const CONTROL_OPTIONS: Array<Option<ControlScheme>> = CONTROL_SCHEME_OPTIONS.map(
  ({ value, label }) => ({
    value,
    label,
  }),
)

type OrbitMode = 'free' | 'constrained'

const ORBIT_OPTIONS: Array<Option<OrbitMode>> = [
  { value: 'free', label: 'Free' },
  { value: 'constrained', label: 'Constrained' },
]

const sameValue = <T extends string>(a: Option<T> | null, b: Option<T> | null): boolean =>
  a?.value === b?.value

/**
 * The gear on the viewer's toolbar: the CAD Viewer's two rows for how the part answers the mouse
 * (`apps/cad-viewer/src/viewer/viewer-settings-button.tsx`), with its labels and choices. Its other
 * rows have homes of their own here — units in the in/mm switch, the theme in the top bar — and
 * this bar has no layouts or tips to set. Drawn as the bar's own buttons are, light or dark with the
 * page, where the CAD Viewer's sits in a dock that is always dark.
 */
export const ViewerSettingsButton: FC<Props> = ({ prefs, onChange }): ReactElement => {
  const control = CONTROL_OPTIONS.find((option) => option.value === prefs.controls) ?? null
  const orbit =
    ORBIT_OPTIONS.find((option) => option.value === (prefs.freeOrbit ? 'free' : 'constrained')) ??
    null

  return (
    <Menu>
      <Tooltip tip="3D Viewer Settings" side="top" sideOffset={8}>
        {/* The button is the trigger itself, as in `part-status-menu.tsx`: a child of the kit's
            trigger would sit inside a second button, its wrapper. */}
        <Menu.Trigger
          nativeButton
          render={
            <button
              type="button"
              aria-label="3D Viewer Settings"
              className={cn(
                'group flex h-8 w-11 shrink-0 items-center justify-center gap-0.5 rounded text-gray-300 transition-colors active:translate-y-px dark:text-zinc-400',
                'outline-none focus-visible:ring-2 focus-visible:ring-info/75',
                'hover:bg-white/40 hover:text-gray dark:hover:bg-zinc-900 dark:hover:text-zinc-100',
                // Open, it looks as a button that is on does (`ToolButton` in `viewer-tools.tsx`).
                'data-[popup-open]:bg-white data-[popup-open]:text-gray-600 data-[popup-open]:shadow',
                'dark:data-[popup-open]:bg-zinc-900 dark:data-[popup-open]:text-zinc-100',
              )}
            >
              <GearSixIcon className="size-5" weight="fill" aria-hidden />
              {/* Small, and it turns over while the menu is open. */}
              <CaretDownIcon
                className="size-3 transition-transform group-data-[popup-open]:rotate-180"
                aria-hidden
              />
            </button>
          }
        />
      </Tooltip>
      <Menu.Popover side="top" align="start" sideOffset={8} className="min-w-56 shadow-sm">
        <div className="flex flex-col gap-3 p-3">
          <div className="text-xs leading-none font-semibold text-gray-600 dark:text-zinc-100">
            3D Viewer Settings
          </div>
          <div className="flex flex-col gap-2">
            <SettingRow label="3D Controls">
              <Select
                options={CONTROL_OPTIONS}
                value={control}
                onChange={(option) => onChange({ controls: option.value })}
              />
            </SettingRow>
            <SettingRow label="3D Orbit Mode">
              <Select
                options={ORBIT_OPTIONS}
                value={orbit}
                onChange={(option) => onChange({ freeOrbit: option.value === 'free' })}
              />
            </SettingRow>
          </div>
        </div>
      </Menu.Popover>
    </Menu>
  )
}

const SettingRow: FC<{ label: string; children: ReactElement }> = ({ label, children }) => (
  <div className="flex items-center justify-between gap-4">
    <label className="text-xs font-medium whitespace-nowrap text-gray-400 dark:text-zinc-300">
      {label}
    </label>
    <div className="w-32">{children}</div>
  </div>
)

interface SelectProps<T extends string> {
  options: Array<Option<T>>
  value: Option<T> | null
  onChange: (option: Option<T>) => void
}

/** A setting's choices. */
const Select = <T extends string>({ options, value, onChange }: SelectProps<T>): ReactElement => (
  <Combobox
    items={options}
    value={value}
    onValueChange={(option: Option<T> | null) => option && onChange(option)}
    isItemEqualToValue={sameValue}
    size="md"
    variant="secondary"
  >
    <Combobox.Button placeholder="Select" />
    <Combobox.Popover>
      <Combobox.List>
        {(option: Option<T>) => (
          <Combobox.Item key={option.value} value={option}>
            {option.label}
          </Combobox.Item>
        )}
      </Combobox.List>
    </Combobox.Popover>
  </Combobox>
)
