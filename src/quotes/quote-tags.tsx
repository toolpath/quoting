import { PlusIcon, XIcon } from '@phosphor-icons/react'
import { cn, Combobox, IconButton, Toast, Tooltip } from '@toolpath/ui'
import { Popover } from '@base-ui/react/popover'
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type FC,
  type ReactNode,
} from 'react'
import { createTag, fetchTags, setQuoteTag } from '../api'
import {
  nextTagColor,
  TAG_COLORS,
  type TagColor,
  type TagListing,
  type TagSummary,
} from '../common/tags'
import { dropdownProps } from '../common/modal'
import { failed, reason } from '../common/toast-message'

/** Each colour's swatch, spelled out so Tailwind generates it: the kit theme's `--color-tag-*`. */
export const TAG_SWATCH: Record<TagColor, string> = {
  default: 'bg-tag',
  blue: 'bg-tag-blue',
  'light-blue': 'bg-tag-light-blue',
  'sea-foam': 'bg-tag-sea-foam',
  green: 'bg-tag-green',
  yellow: 'bg-tag-yellow',
  orange: 'bg-tag-orange',
  red: 'bg-tag-red',
  pink: 'bg-tag-pink',
  lavender: 'bg-tag-lavender',
}

export const TAG_COLOR_LABELS: Record<TagColor, string> = {
  default: 'Gray',
  blue: 'Blue',
  'light-blue': 'Light blue',
  'sea-foam': 'Sea foam',
  green: 'Green',
  yellow: 'Yellow',
  orange: 'Orange',
  red: 'Red',
  pink: 'Pink',
  lavender: 'Lavender',
}

/** The x is always shown, never slid in on hover, so a chip never changes width under the pointer. */
const TagChip: FC<{ tag: TagSummary; onRemove?: () => void; nameClassName?: string }> = ({
  tag,
  onRemove,
  nameClassName = 'max-w-48',
}) => (
  <span className="inline-flex h-5 min-w-0 max-w-full select-none items-stretch">
    <span aria-hidden className={cn('w-1.5 shrink-0 rounded-l', TAG_SWATCH[tag.color])} />
    <span className="flex min-w-0 items-center rounded-r bg-gray-50 dark:bg-zinc-800">
      <span
        className={cn(
          'block truncate px-1.5 text-xs font-semibold leading-5 text-gray-400 dark:text-zinc-300',
          nameClassName,
        )}
      >
        {tag.name}
      </span>
      {onRemove ? (
        <IconButton
          aria-label={`Remove tag ${tag.name}`}
          variant="muted"
          size="sm"
          onClick={onRemove}
          className="-ml-1 mr-0.5"
        >
          <XIcon aria-hidden />
        </IconButton>
      ) : null}
    </span>
  </span>
)

/** Read on each opening, so tags made elsewhere since show up. */
const useWorkspaceTagsWhileOpen = (open: boolean) => {
  const [state, setState] = useState<{
    tags: Array<TagListing>
    loading: boolean
    error: string | null
  }>({ tags: [], loading: false, error: null })
  // Each opening reads again: loading from the moment it opens, keeping what was read before.
  const [wasOpen, setWasOpen] = useState(false)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setState({ ...state, loading: true })
    }
  }
  useEffect(() => {
    if (!open) {
      return
    }
    let cancelled = false
    fetchTags()
      .then((tags) => {
        if (!cancelled) {
          setState({ tags, loading: false, error: null })
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setState({ tags: [], loading: false, error: reason(err, 'Could not load tags.') })
        }
      })
    return () => {
      cancelled = true
    }
  }, [open])
  return state
}

type Choice = { kind: 'tag'; tag: TagSummary } | { kind: 'create'; name: string; color: TagColor }

const choiceKey = (choice: Choice | null): string =>
  choice === null ? '' : choice.kind === 'tag' ? choice.tag.id : `new:${choice.name}`

const TagApplier: FC<{
  name: string
  applied: ReadonlyArray<TagSummary>
  onApply: (tag: TagSummary) => void
  onCreate: (name: string, color: TagColor) => void
  /** Controlled where something else opens it too (a row's Tags…). */
  open?: boolean
  onOpenChange?: (open: boolean) => void
  /** Shown only while its `group/row` is hovered or focused. */
  addOnHover?: boolean
}> = ({ name, applied, onApply, onCreate, open: given, onOpenChange, addOnHover = false }) => {
  const [own, setOwn] = useState(false)
  const open = given ?? own
  const setOpen = (next: boolean) => {
    setOwn(next)
    onOpenChange?.(next)
  }
  const [query, setQuery] = useState('')
  const workspace = useWorkspaceTagsWhileOpen(open)
  const highlighted = useRef<Choice | undefined>(undefined)
  const pending = useRef(false)

  const typed = query.trim()
  const available = workspace.tags.filter((tag) => !applied.some((each) => each.id === tag.id))
  const matches = typed
    ? available.filter((tag) => tag.name.toLowerCase().includes(typed.toLowerCase()))
    : available
  const taken = workspace.tags.some((tag) => tag.name.toLowerCase() === typed.toLowerCase())
  const creating =
    typed && !taken && !workspace.loading
      ? ({ kind: 'create', name: typed, color: nextTagColor(workspace.tags) } as const)
      : null
  const choices: Array<Choice> = [
    ...matches.map((tag): Choice => ({ kind: 'tag', tag })),
    ...(creating ? [creating] : []),
  ]
  const choose = (choice: Choice) => {
    if (choice.kind === 'tag') {
      onApply(choice.tag)
    } else {
      onCreate(choice.name, choice.color)
    }
  }
  const takeFirst = () => {
    if (choices[0]) {
      choose(choices[0])
      setOpen(false)
    }
  }
  // Enter pressed while the tags were loading: taken once they are in.
  const takePending = useEffectEvent(() => {
    pending.current = false
    takeFirst()
  })
  useEffect(() => {
    if (pending.current && !workspace.loading) {
      takePending()
    }
  }, [workspace.loading])
  const empty = workspace.loading
    ? 'Loading…'
    : workspace.error !== null && workspace.error !== ''
      ? workspace.error
      : typed
        ? `“${typed}” is already on ${name}.`
        : workspace.tags.length === 0
          ? 'No tags yet'
          : 'All tags used'

  return (
    <Combobox<Choice>
      items={choices}
      value={null}
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) {
          setQuery('')
          pending.current = false
        }
      }}
      inputValue={query}
      onInputValueChange={setQuery}
      // Narrowed here, so the line that creates a tag is not narrowed away.
      filter={null}
      onValueChange={(choice) => {
        if (choice) {
          choose(choice)
        }
      }}
      onItemHighlighted={(choice) => {
        highlighted.current = choice
      }}
      itemToStringLabel={(choice) => (choice.kind === 'tag' ? choice.tag.name : choice.name)}
      itemToStringValue={choiceKey}
      isItemEqualToValue={(a, b) => choiceKey(a) === choiceKey(b)}
      size="md"
      // The first match is highlighted as you type, so Enter takes it.
      autoHighlight
    >
      <Tooltip tip="Add tag">
        <Combobox.Trigger
          nativeButton
          render={
            <button
              type="button"
              aria-label={`Add a tag to ${name}`}
              className={cn(
                ADD_BUTTON,
                addOnHover &&
                  'opacity-0 focus-visible:opacity-100 group-focus-within/row:opacity-100 group-hover/row:opacity-100 [@media(hover:none)]:opacity-100',
              )}
            />
          }
        >
          <AddIcon />
        </Combobox.Trigger>
      </Tooltip>
      {/* Inside the card, as legacy's was, so opening it never moves the row. */}
      <Combobox.Popover
        sideOffset={4}
        className="w-max min-w-56 max-w-[calc(100vw-2rem)] rounded-md pt-0 shadow-lg data-[side=bottom]:rounded-t-md data-[side=top]:rounded-b-md"
      >
        <Combobox.Input
          // Typed before the tags arrived, nothing is highlighted: Enter takes the first choice once
          // the tags are in, instead of Base UI closing the search. Left to its default, the same
          // Enter would click the + that focus returns to and reopen it.
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !highlighted.current && typed) {
              event.preventBaseUIHandler()
              event.preventDefault()
              if (workspace.loading) {
                pending.current = true
              } else {
                takeFirst()
              }
            }
          }}
          aria-label={`Search or create a tag for ${name}`}
          placeholder="Search or create tag"
          className="block h-7 rounded-none border-0 border-b border-gray-100 bg-transparent px-2.5 focus-visible:border-gray-100 focus-visible:ring-0 data-[popup-open]:border-gray-100 dark:border-zinc-800 dark:bg-transparent dark:focus-visible:border-zinc-800 dark:data-[popup-open]:border-zinc-800"
        />
        <Combobox.List className="max-h-52 pt-1">
          {(choice: Choice) =>
            choice.kind === 'tag' ? (
              <Combobox.Item key={choice.tag.id} value={choice}>
                <TagChip tag={choice.tag} />
              </Combobox.Item>
            ) : (
              <Combobox.Item key="create" value={choice}>
                <span className="flex min-w-0 items-center gap-2">
                  <span className="shrink-0 text-xs text-gray-300 dark:text-zinc-400">
                    Create tag:
                  </span>
                  <TagChip tag={{ id: 'new', name: choice.name, color: choice.color }} />
                </span>
              </Combobox.Item>
            )
          }
        </Combobox.List>
        <Combobox.Empty>{empty}</Combobox.Empty>
        {creating ? (
          // Pressing a swatch keeps focus in the search, so the list holds until the click lands.
          <div className="mx-2 mt-1 flex items-center gap-1.5 border-t border-gray-100 pt-1.5 pb-0.5 dark:border-zinc-800">
            <span className="mr-0.5 text-2xs text-gray-300 dark:text-zinc-400">Or in</span>
            {TAG_COLORS.map((color) => (
              <Tooltip key={color} tip={TAG_COLOR_LABELS[color]}>
                <button
                  type="button"
                  aria-label={`Create “${creating.name}” in ${TAG_COLOR_LABELS[color]}`}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    onCreate(creating.name, color)
                    setOpen(false)
                    setQuery('')
                  }}
                  className={cn(
                    'block size-3.5 shrink-0 rounded-full outline-none transition-transform hover:scale-125 focus-visible:ring-2 focus-visible:ring-info/75',
                    TAG_SWATCH[color],
                    color === creating.color && 'ring-2 ring-gray-200 dark:ring-zinc-600',
                  )}
                />
              </Tooltip>
            ))}
          </div>
        ) : null}
      </Combobox.Popover>
    </Combobox>
  )
}

const useQuoteTags = (quoteId: string, tags: ReadonlyArray<TagSummary>, onChanged?: () => void) => {
  const [shown, setShown] = useState(tags)
  const [given, setGiven] = useState(tags)
  if (given !== tags) {
    setGiven(tags)
    setShown(tags)
  }
  const toasts = Toast.useToastManager()
  const write = async (
    work: () => Promise<{ tags: Array<TagSummary> }>,
    title: string,
    fallback: string,
  ) => {
    try {
      setShown((await work()).tags)
      onChanged?.()
    } catch (err) {
      toasts.add(failed(title, reason(err, fallback)))
    }
  }
  return {
    shown,
    apply: (tag: TagSummary) =>
      write(
        () => setQuoteTag(quoteId, tag.id, true),
        'Tag not added',
        `Could not add “${tag.name}”.`,
      ),
    remove: (tag: TagSummary) =>
      write(
        () => setQuoteTag(quoteId, tag.id, false),
        'Tag not removed',
        `Could not remove “${tag.name}”.`,
      ),
    create: (name: string, color: TagColor) =>
      write(
        async () => setQuoteTag(quoteId, (await createTag({ name, color })).id, true),
        'Tag not created',
        `Could not create “${name}”.`,
      ),
  }
}

/** `gap-1`, between the line's cards, its count and its +. */
const GAP_PX = 4

/**
 * How many cards fit on one line of `frame` beside the count and the +, measured off-screen. Only
 * on resize or a change of tags, never on hover, so nothing moves under the pointer.
 */
const useFittingCards = (count: number, key: string) => {
  const frame = useRef<HTMLDivElement | null>(null)
  const measure = useRef<HTMLDivElement | null>(null)
  const [fitting, setFitting] = useState(count)
  useLayoutEffect(() => {
    const fit = () => {
      const row = measure.current
      const column = frame.current?.clientWidth ?? 0
      // No layout to go by: every card.
      if (!row || column === 0) {
        setFitting(count)
        return
      }
      const add = row.querySelector<HTMLElement>('[data-measure-add]')?.offsetWidth ?? 0
      const width = column - add - GAP_PX
      const cards = [...row.querySelectorAll<HTMLElement>('[data-measure-card]')].map(
        (card) => card.offsetWidth,
      )
      const more = row.querySelector<HTMLElement>('[data-measure-more]')?.offsetWidth ?? 0
      let used = 0
      let shown = 0
      for (const [index, card] of cards.entries()) {
        const next = used + (index > 0 ? GAP_PX : 0) + card
        const counted = index < cards.length - 1 ? GAP_PX + more : 0
        if (index > 0 && next + counted > width) {
          break
        }
        used = next
        shown = index + 1
      }
      setFitting(Math.max(1, shown))
    }
    fit()
    const observer = new ResizeObserver(fit)
    if (frame.current) {
      observer.observe(frame.current)
    }
    return () => observer.disconnect()
  }, [count, key])
  return { frame, measure, fitting }
}

const ADD_BUTTON =
  'flex h-5 items-center rounded bg-gray-50 px-1 outline-none transition-all hover:bg-gray-100/75 focus-visible:ring-2 focus-visible:ring-info/75 active:scale-90 dark:bg-zinc-800 dark:hover:bg-zinc-900'

const AddIcon: FC = () => (
  <PlusIcon aria-hidden weight="bold" className="size-2.5 text-gray-300 dark:text-zinc-400" />
)

/** Portaled, so the list's clipped edge can't cut the panel. Named by the tags alone: the ID is above. */
const TagLine: FC<{
  tags: ReadonlyArray<TagSummary>
  onRemove: (tag: TagSummary) => void
  onAdd: () => void
  add: ReactNode
}> = ({ tags, onRemove, onAdd, add }) => {
  const [open, setOpen] = useState(false)
  const line = useRef<HTMLDivElement | null>(null)
  // The search takes the focus as the panel closes for it; the panel must not take it back.
  const adding = useRef(false)
  const nameClassName = tags.length > 2 ? 'max-w-20' : 'max-w-32'
  const { frame, measure, fitting } = useFittingCards(
    tags.length,
    tags.map((tag) => `${tag.id}:${tag.name}`).join('|'),
  )
  const hidden = tags.length - fitting
  return (
    <div ref={frame} className="relative z-10 mt-1 min-w-0">
      <div
        ref={measure}
        aria-hidden
        className="pointer-events-none invisible absolute left-0 top-0 flex gap-1 whitespace-nowrap"
      >
        {tags.map((tag) => (
          <span key={tag.id} data-measure-card className="flex">
            <TagChip tag={tag} nameClassName={nameClassName} />
          </span>
        ))}
        <span data-measure-more className="text-xs font-semibold">
          +{tags.length}
        </span>
        <span data-measure-add className={ADD_BUTTON}>
          <AddIcon />
        </span>
      </div>
      <div ref={line} className="flex w-fit max-w-full items-center gap-1">
        <Popover.Root
          open={open}
          onOpenChange={(next) => {
            adding.current = false
            setOpen(next)
          }}
        >
          <Popover.Trigger
            openOnHover
            delay={100}
            closeDelay={150}
            nativeButton
            render={
              <button
                type="button"
                aria-label={tags.map((tag) => tag.name).join(', ')}
                className="pointer-events-auto flex h-5 min-w-0 items-stretch gap-1 overflow-hidden rounded outline-none focus-visible:ring-2 focus-visible:ring-info/75"
              />
            }
          >
            {tags.slice(0, fitting).map((tag) => (
              <span key={tag.id} className="flex min-w-0">
                <TagChip tag={tag} nameClassName={nameClassName} />
              </span>
            ))}
            {hidden > 0 ? (
              <span
                aria-hidden
                className="shrink-0 self-center text-xs font-semibold text-gray-300 dark:text-zinc-400"
              >
                +{hidden}
              </span>
            ) : null}
          </Popover.Trigger>
          <Popover.Portal>
            {/* Offset by the popup's padding and border, so its cards land on the line's own. */}
            <Popover.Positioner
              anchor={line}
              className="z-50 outline-none"
              side="bottom"
              align="start"
              sideOffset={-25}
              alignOffset={-5}
            >
              <Popover.Popup
                {...dropdownProps}
                aria-label="Tags"
                finalFocus={() => !adding.current}
                // An x that removes its own tag takes the focus and the hover's target with it.
                onMouseLeave={() => setOpen(false)}
                className="flex min-w-[calc(var(--anchor-width)+10px)] max-w-72 flex-wrap items-center gap-1 rounded-md border border-gray-100 bg-white p-1 shadow-lg outline-none dark:border-zinc-800 dark:bg-zinc-900"
              >
                {tags.map((tag) => (
                  <TagChip key={tag.id} tag={tag} onRemove={() => onRemove(tag)} />
                ))}
                <Tooltip tip="Add tag">
                  <button
                    type="button"
                    aria-label="Add a tag"
                    className={ADD_BUTTON}
                    onClick={() => {
                      adding.current = true
                      setOpen(false)
                      onAdd()
                    }}
                  >
                    <AddIcon />
                  </button>
                </Tooltip>
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        </Popover.Root>
        {add}
      </div>
    </div>
  )
}

/** Tags as a field, its owner keeping them: a quote's, or those the importer will put on one. */
export const TagsField: FC<{
  name: string
  tags: ReadonlyArray<TagSummary>
  onApply: (tag: TagSummary) => void
  onRemove: (tag: TagSummary) => void
  onCreate: (name: string, color: TagColor) => void
}> = ({ name, tags, onApply, onRemove, onCreate }) => (
  <div>
    <div className="text-xs text-gray-300 dark:text-zinc-400">Tags</div>
    <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1">
      {tags.length > 0 ? (
        <ul aria-label={`Tags on ${name}`} className="flex min-w-0 flex-wrap items-center gap-1">
          {tags.map((tag) => (
            <li key={tag.id} className="flex min-w-0">
              <TagChip tag={tag} onRemove={() => onRemove(tag)} />
            </li>
          ))}
        </ul>
      ) : null}
      <TagApplier name={name} applied={tags} onApply={onApply} onCreate={onCreate} />
    </div>
  </div>
)

export const QuoteTagsField: FC<{
  quoteId: string
  name: string
  tags: ReadonlyArray<TagSummary>
}> = ({ quoteId, name, tags }) => {
  const { shown, apply, remove, create } = useQuoteTags(quoteId, tags)
  return (
    <TagsField
      name={name}
      tags={shown}
      onApply={(tag) => void apply(tag)}
      onRemove={(tag) => void remove(tag)}
      onCreate={(tagName, color) => void create(tagName, color)}
    />
  )
}

/** The + fades rather than appears, so showing it never reflows the row. */
export const QuoteRowTags: FC<{
  quoteId: string
  name: string
  tags: ReadonlyArray<TagSummary>
  onChanged: () => void
  /** The search's open state: Tags… in the row's menu opens it too. */
  open: boolean
  onOpenChange: (open: boolean) => void
  children: ReactNode
}> = ({ quoteId, name, tags, onChanged, open, onOpenChange, children }) => {
  const { shown, apply, remove, create } = useQuoteTags(quoteId, tags, onChanged)
  // Re-enables pointer events the row-wide link overlay turned off beneath it.
  const add = (
    <span className="pointer-events-auto relative z-10 flex shrink-0">
      <TagApplier
        name={name}
        applied={shown}
        onApply={(tag) => void apply(tag)}
        onCreate={(tagName, color) => void create(tagName, color)}
        open={open}
        onOpenChange={onOpenChange}
        addOnHover
      />
    </span>
  )
  return (
    <>
      <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
        <span className="min-w-0 truncate">{children}</span>
        {shown.length === 0 ? add : null}
      </div>
      {shown.length > 0 ? (
        <TagLine
          tags={shown}
          onRemove={(tag) => void remove(tag)}
          onAdd={() => onOpenChange(true)}
          add={add}
        />
      ) : null}
    </>
  )
}
