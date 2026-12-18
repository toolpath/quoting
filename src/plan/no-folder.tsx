import { Tooltip } from '@toolpath/ui'
import { useId, type FC } from 'react'

/** Phosphor's `Folder`, fill weight. */
const FOLDER_FILL =
  'M216,72H131.31L104,44.69A15.88,15.88,0,0,0,92.69,40H40A16,16,0,0,0,24,56V200.62A15.41,15.41,0,0,0,39.39,216h177.5A15.13,15.13,0,0,0,232,200.89V88A16,16,0,0,0,216,72ZM40,56H92.69l16,16H40Z'
/** Where Phosphor's Slash icons draw their stroke. */
const SLASH = { x1: 48, y1: 40, x2: 208, y2: 216 }

/**
 * A feature in no folder: a folder struck through, said in full on hover. It stands wherever a
 * folder would be named — the DFM flags and the Feature section's details.
 */
export const NoFolder: FC<{ tip?: string }> = ({ tip = 'No setup or frame' }) => (
  <Tooltip tip={tip}>
    <span role="img" aria-label="No setup or frame" className="flex">
      <NoFolderIcon />
    </span>
  </Tooltip>
)

const NoFolderIcon: FC = () => {
  const mask = useId()
  return (
    // Phosphor's filled folder, struck through as its own Slash icons are: the stroke at their
    // weight, with the folder cut away either side of it.
    <svg
      viewBox="0 0 256 256"
      aria-hidden
      className="size-3.5 shrink-0 text-gray-300 dark:text-zinc-500"
    >
      <mask id={mask}>
        <rect width="256" height="256" fill="white" />
        <line {...SLASH} stroke="black" strokeWidth={48} strokeLinecap="round" />
      </mask>
      <path d={FOLDER_FILL} fill="currentColor" mask={`url(#${mask})`} />
      <line {...SLASH} stroke="currentColor" strokeWidth={16} strokeLinecap="round" />
    </svg>
  )
}
