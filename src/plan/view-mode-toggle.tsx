import { Toggle } from '@toolpath/ui'
import type { FC } from 'react'
import { VIEW_MODE_LABELS, type ViewMode } from './view-mode'

/**
 * The Plan page's view of the part, top centre over the viewer: which of Selected, Directions, DFM and
 * Not Machined it is painted by now. Only a choice on it, or the exploded part's Rules switch, moves
 * it, and that changes only the paint (`view-mode.ts`, D-77).
 */
export const ViewModeToggle: FC<{
  mode: ViewMode
  modes: ReadonlyArray<ViewMode>
  onChoose: (mode: ViewMode) => void
}> = ({ mode, modes, onChoose }) => (
  <Toggle
    aria-label="Part view"
    size="md"
    value={mode}
    onValueChange={(value) => {
      const chosen = modes.find((each) => each === value)
      if (chosen !== undefined) {
        onChoose(chosen)
      }
    }}
    className="shadow-sm"
  >
    {modes.map((each) => (
      <Toggle.Item key={each} value={each}>
        {VIEW_MODE_LABELS[each]}
      </Toggle.Item>
    ))}
  </Toggle>
)
