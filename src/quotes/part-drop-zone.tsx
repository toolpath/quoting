import { cn } from '@toolpath/ui'
import { useState, type DragEvent, type FC, type ReactNode } from 'react'
import { carriesFiles } from '../pay/purchase-order'
import { isCadFile } from '../common/cad-files'

/**
 * Somewhere CAD files can be dropped to upload them: the quote's parts list, empty or not. The files
 * dropped open the upload dialog, chosen there as the picker would choose them; anything that is
 * not a CAD file is left out, and a drop with none says so (`onRejected`), with where it landed.
 */
export const PartDropZone: FC<{
  /** Off on a locked revision: nothing is taken, nothing is shaded. */
  disabled?: boolean
  onFiles: (files: Array<File>) => void
  onRejected: (at: { x: number; y: number }) => void
  children: ReactNode
}> = ({ disabled = false, onFiles, onRejected, children }) => {
  const [dragging, setDragging] = useState(false)

  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (disabled || !carriesFiles(event.dataTransfer.types)) {
      return
    }
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
    setDragging(true)
  }

  /** Leaving for something inside the zone is not leaving it. */
  const onDragLeave = (event: DragEvent<HTMLDivElement>) => {
    const entered = event.relatedTarget instanceof Node ? event.relatedTarget : null
    if (!event.currentTarget.contains(entered)) {
      setDragging(false)
    }
  }

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    if (disabled || !carriesFiles(event.dataTransfer.types)) {
      return
    }
    event.preventDefault()
    setDragging(false)
    const files = Array.from(event.dataTransfer.files).filter(isCadFile)
    if (files.length > 0) {
      onFiles(files)
    } else {
      onRejected({ x: event.clientX, y: event.clientY })
    }
  }

  return (
    <div
      data-testid="part-drop-zone"
      onDragEnter={onDragOver}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      // An outline, drawn inside and over the rows, so the list does not move when it shows.
      className={cn(
        'rounded-[inherit] transition-colors',
        dragging &&
          'bg-info/5 outline-dashed outline-1 -outline-offset-1 outline-info dark:bg-info/10 dark:outline-info',
      )}
    >
      {children}
    </div>
  )
}
