import { MoonIcon, SunIcon } from '@phosphor-icons/react'
import { IconButton, Tooltip } from '@toolpath/ui'
import type { FC } from 'react'
import { useTheme } from './theme'

/**
 * Light or dark, in one press.
 *
 * The icon is what the press would give you rather than what is on screen now, which is what makes
 * a single button legible without a label: a moon is an offer of dark, not a report of it.
 *
 * In the top bar, on every page: a control that belongs to the whole app rather than to the quote
 * in front of you goes where the whole app is.
 */
export const ThemeToggle: FC = () => {
  const { dark, toggle } = useTheme()
  const Icon = dark ? SunIcon : MoonIcon
  const label = dark ? 'Switch to light theme' : 'Switch to dark theme'

  return (
    <Tooltip tip={label}>
      <IconButton variant="muted" aria-label={label} onClick={toggle}>
        <Icon className="size-3.5" weight="fill" aria-hidden />
      </IconButton>
    </Tooltip>
  )
}
