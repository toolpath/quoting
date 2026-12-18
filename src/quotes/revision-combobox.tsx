import { GitBranchIcon, LockSimpleIcon, PlusIcon } from '@phosphor-icons/react'
import { Combobox, Tooltip } from '@toolpath/ui'
import { useState, type FC, type SVGProps } from 'react'
import { createRevision, type RevisionSummary } from '../api'

/**
 * One entry in the picker: either a revision to look at, or the action that makes a new one.
 *
 * The action is an item in the same list rather than a button beside it because that is where a
 * person looks for it — they have opened the revision list, and "the next one" belongs at the end
 * of that list.
 */
type Entry = { kind: 'revision'; revision: RevisionSummary } | { kind: 'create' }

/** The picker button's icon, for the kit's `icon`, which may pass `color` as undefined. */
const BranchIcon = ({ color, ...props }: SVGProps<SVGSVGElement>) => (
  <GitBranchIcon {...props} {...(color === undefined ? {} : { color })} />
)

const labelFor = (entry: Entry): string =>
  entry.kind === 'create' ? 'Create new revision' : `Revision ${entry.revision.number}`

interface Props {
  revisions: Array<RevisionSummary>
  current: RevisionSummary
  quoteId: string
  onSelect: (number: number) => void
  onCreated: (number: number) => void
}

/**
 * The revision picker above the customer panel.
 *
 * Revisions are listed newest first, since the newest is the one being worked on and the one a
 * person most often wants back. Every locked revision carries a padlock, which is all of them but
 * the newest — the lock is not a per-revision setting but the shape of the history: making a
 * revision closes the one before it, and the line only runs forwards.
 */
export const RevisionCombobox: FC<Props> = ({
  revisions,
  current,
  quoteId,
  onSelect,
  onCreated,
}) => {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const entries: Array<Entry> = [
    ...[...revisions].reverse().map((revision) => ({ kind: 'revision' as const, revision })),
    { kind: 'create' as const },
  ]
  const selected: Entry = { kind: 'revision', revision: current }

  const choose = async (entry: Entry) => {
    if (entry.kind === 'revision') {
      onSelect(entry.revision.number)
      return
    }
    if (busy) {
      return
    }
    setBusy(true)
    setError(null)
    try {
      onCreated((await createRevision(quoteId)).number)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create a revision.')
    } finally {
      setBusy(false)
    }
  }

  return (
    // What a revision is, on the switcher itself: the tooltip's span takes the row's room.
    <div data-tour="revisions" className="p-3 [&>[data-trigger]]:block">
      <Tooltip
        tip="Each revision is a saved version of the quote. Older ones are read-only."
        delay={400}
        side="bottom"
      >
        <div className="min-w-0">
          <Combobox<Entry>
            items={entries}
            value={selected}
            onValueChange={(entry) => {
              if (entry) {
                void choose(entry)
              }
            }}
            itemToStringLabel={(entry) => labelFor(entry)}
            itemToStringValue={(entry) =>
              entry.kind === 'create' ? 'create' : String(entry.revision.number)
            }
            isItemEqualToValue={(a, b) =>
              a.kind === 'revision' && b.kind === 'revision'
                ? a.revision.number === b.revision.number
                : a.kind === b.kind
            }
            disabled={busy}
            size="lg"
            variant="secondary"
          >
            <Combobox.Button icon={BranchIcon} />
            <Combobox.Popover>
              <Combobox.List>
                {(entry: Entry) =>
                  entry.kind === 'create' ? (
                    <Combobox.Item
                      key="create"
                      value={entry}
                      className="border-t border-gray-100 dark:border-zinc-800"
                    >
                      {/* Reads as the rest of the list does. The divider above already sets it apart
                      as the action among the revisions; colouring it too says it is a different
                      kind of thing again, which it is not. */}
                      <span className="flex items-center gap-1.5">
                        <PlusIcon className="size-3.5 shrink-0" aria-hidden />
                        Create new revision
                      </span>
                    </Combobox.Item>
                  ) : (
                    <Combobox.Item key={entry.revision.number} value={entry}>
                      <span className="flex items-center gap-1.5">
                        Revision {entry.revision.number}
                        {entry.revision.locked ? (
                          <LockSimpleIcon
                            weight="fill"
                            className="size-3 shrink-0 text-gray-300 dark:text-zinc-400"
                            aria-label="Locked"
                          />
                        ) : null}
                      </span>
                    </Combobox.Item>
                  )
                }
              </Combobox.List>
            </Combobox.Popover>
          </Combobox>
        </div>
      </Tooltip>
      {error ? (
        <p role="alert" className="mt-2 text-xs text-danger">
          {error}
        </p>
      ) : null}
    </div>
  )
}
