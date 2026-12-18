import { formatDimensions } from '@toolpath/quoting/units'
import { Toggle, Tooltip } from '@toolpath/ui'
import type { FC } from 'react'
import { useUnits } from './units-context'

/** The reader's in/mm switch — a display preference that turns every reading on the page at once. */
export const UnitsToggle: FC = () => {
  const { units, setUnits } = useUnits()
  return (
    <Toggle value={units} onValueChange={(next) => setUnits(next === 'in' ? 'in' : 'mm')} size="lg">
      <Toggle.Item value="in">in</Toggle.Item>
      <Toggle.Item value="mm">mm</Toggle.Item>
    </Toggle>
  )
}

/** A part's dimensions, pressed to read the page in the other unit. */
export const DimensionsToggle: FC<{ sizeMm: Parameters<typeof formatDimensions>[0] }> = ({
  sizeMm,
}) => {
  const { units, setUnits } = useUnits()
  const shown = formatDimensions(sizeMm, units)
  const other = units === 'in' ? 'mm' : 'inches'
  return (
    <Tooltip tip={`Show in ${other}`}>
      <button
        type="button"
        onClick={() => setUnits(units === 'in' ? 'mm' : 'in')}
        aria-label={`${shown}, show in ${other}`}
        className="pointer-events-auto -mx-1 rounded px-1 text-xs text-gray-300 hover:bg-gray-100 hover:text-gray focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 dark:text-zinc-400 dark:hover:bg-zinc-700 dark:hover:text-zinc-100"
      >
        {shown}
      </button>
    </Tooltip>
  )
}
