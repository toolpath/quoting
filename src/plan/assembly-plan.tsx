import { useMemo, useState, type FC } from 'react'
import { createPortal } from 'react-dom'
import { modelOf, partMarked } from '@toolpath/quoting'
import type { PartSummary } from '../api'
import { MessageSlot } from '../common/message-slot'
import { ResizablePanel } from '../common/resizable-panel'
import { UnitsToggle } from '../common/units-toggle'
import { assemblyNote } from '../quotes/assembly-rows'
import { ASSEMBLY_MESSAGES, AssemblyPanel, type Said } from './assembly-panel'
import { AssemblyTree, PlanListPanel, useHeldEdits } from './assembly-tree'
import { type PartRefusal, useTreeSlots } from './tree-slots'

/** Already here: the root of the tree, pressed in assembly mode. */
const STAY = () => undefined

/**
 * A split assembly's Plan page with no part chosen (assembly mode), over the Plan page's one viewer
 * (`PlanShell`), which draws every part together where the file puts them, each in its own colour,
 * copies labelled ×N and a part not made faded. Its tree on the left, as part mode's, its messages
 * at the tree's head; its panel on the right. Picking a part, on the model or in the tree, opens it
 * (part mode), which is where it is planned. In the shell, the tree is the shell's (`TreeSlots`),
 * every part's subtree in it; on its own, the page draws the assembly and its parts' rows.
 */
export const AssemblyPlan: FC<{
  /** The assembly's parts, in list order. */
  parts: ReadonlyArray<PartSummary>
  onPickPart: (part: PartSummary) => void
  locked: boolean
  /** Re-read the quote: parts were sent again. */
  onChanged: () => void
}> = ({ parts, onPickPart, locked, onChanged }) => {
  // The parts planned: a part not marked is a body of the file, marked in the tree.
  const marked = useMemo(() => parts.filter(partMarked), [parts])
  /** The parts holding plan edits, applied together from the panel. */
  const held = useHeldEdits(marked)
  /** The assembly's tree, kept by its shell, or null: the page draws its own. */
  const treeSlots = useTreeSlots()
  /** The part the panel's Apply was refused for, and why: its row marked in the tree. */
  const [ownRefused, setOwnRefused] = useState<PartRefusal | null>(null)
  const refused = treeSlots ? treeSlots.refused : ownRefused
  const setRefused = treeSlots ? treeSlots.setRefused : setOwnRefused
  /**
   * What the panel's Apply and Try again last left to say, while it holds of the parts as the
   * quote is read again: once it does not, it is let go, and not said again.
   */
  const [said, setSaid] = useState<Record<'apply' | 'retry', ReadonlyArray<Said>>>({
    apply: [],
    retry: [],
  })
  const holding = {
    apply: said.apply.filter((item) => item.holds(parts)),
    retry: said.retry.filter((item) => item.holds(parts)),
  }
  const lapsed =
    holding.apply.length < said.apply.length || holding.retry.length < said.retry.length
  // Let go while rendering: what no longer holds is never drawn.
  if (lapsed) {
    setSaid(holding)
  }
  const messages = (
    <MessageSlot
      id={ASSEMBLY_MESSAGES}
      items={[...holding.apply, ...holding.retry]}
      className="px-2 pt-2"
    />
  )
  const name = parts[0]?.assemblyName ?? ''
  // Parts drawn once Toolpath has their model: one still being analysed, or refused, is not yet.
  const unseen = marked.filter((part) => modelOf(part.state) !== 'ready').length
  return (
    <>
      {/* Bottom left, as in part mode: the in/mm switch. */}
      <div className="absolute bottom-4 left-4 z-30">
        <UnitsToggle />
      </div>

      <div className="pointer-events-none absolute inset-x-0 top-0 z-20 px-6 pb-4 pt-6">
        <h1 className="truncate text-lg font-bold text-gray-600 dark:text-zinc-50">{name}</h1>
        {/* No part marked is the tree's to say, on the assembly's row. */}
        {marked.length > 0 ? (
          <p className="text-xs text-gray-300 dark:text-zinc-400">
            {assemblyNote(marked)}
            {unseen > 0 ? ` · ${unseen} waiting for their model` : ''}
          </p>
        ) : null}
      </div>

      {/* The tree, where part mode's is: the assembly selected, its parts beneath. */}
      {treeSlots ? (
        treeSlots.head ? (
          createPortal(messages, treeSlots.head)
        ) : null
      ) : (
        <PlanListPanel head={messages}>
          <AssemblyTree
            name={name}
            parts={parts}
            selectedPartId={null}
            onOpenAssembly={STAY}
            onOpenPart={onPickPart}
            held={held}
            refused={refused}
          />
        </PlanListPanel>
      )}

      <div
        data-panel-room
        className="pointer-events-none absolute bottom-14 right-6 top-24 z-10 flex items-start"
      >
        <ResizablePanel
          id="plan-details"
          side="right"
          defaultWidth={320}
          minWidth={260}
          maxWidth={640}
        >
          <AssemblyPanel
            parts={parts}
            locked={locked}
            onChanged={onChanged}
            held={held}
            onRefused={setRefused}
            onSaid={(from, items) => setSaid((was) => ({ ...was, [from]: items }))}
            messagesId={ASSEMBLY_MESSAGES}
            retrySaid={holding.retry.length > 0}
          />
        </ResizablePanel>
      </div>
    </>
  )
}
