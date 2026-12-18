import { Popover } from '@base-ui/react/popover'
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { CaretDownIcon, CheckIcon, DotsSixVerticalIcon, XIcon } from '@phosphor-icons/react'
import { Button, cn, Dialog, EmptyState, IconButton, Input, Menu, Toast } from '@toolpath/ui'
import { useCallback, useEffect, useRef, useState, type FC, type RefObject } from 'react'
import { createTag, deleteTag, fetchTags, reorderTags, saveTag } from '../api'
import { dropdownProps } from '../common/modal'
import { nextTagColor, TAG_COLORS, type TagColor, type TagListing } from '../common/tags'
import { failed, reason } from '../common/toast-message'
import { DeleteProfileDialog } from '../profiles/profile-list'
import { TAG_COLOR_LABELS, TAG_SWATCH } from './quote-tags'
import { focusOnMount } from '../common/focus-on-mount'

/** A mouse picks a tag up once it moves a few pixels; a touch once it is held. */
const SLOP_PX = 6
const HOLD_MS = 150

const ColorPicker: FC<{
  name: string
  color: TagColor
  onChoose: (color: TagColor) => void
  /** Where focus goes once a colour is chosen; omitted, back to the swatch. */
  returnFocus?: RefObject<HTMLElement | null>
}> = ({ name, color, onChoose, returnFocus }) => (
  <Menu>
    <Menu.Trigger
      nativeButton
      render={
        <button
          type="button"
          aria-label={`Colour of ${name}: ${TAG_COLOR_LABELS[color]}. Change`}
          className={cn(
            'flex size-4 shrink-0 items-center justify-center rounded text-transparent outline-none hover:text-white focus-visible:text-white focus-visible:ring-2 focus-visible:ring-info/75 active:scale-95 data-[popup-open]:text-white',
            TAG_SWATCH[color],
          )}
        />
      }
    >
      <CaretDownIcon aria-hidden weight="bold" className="size-3" />
    </Menu.Trigger>
    <Menu.Popover align="start" finalFocus={returnFocus} className="grid grid-cols-5 gap-2.5 p-2">
      {TAG_COLORS.map((each) => (
        <Menu.Item
          key={each}
          aria-label={TAG_COLOR_LABELS[each]}
          onClick={() => (each === color ? undefined : onChoose(each))}
          className={cn(
            'flex size-5 items-center justify-center rounded-full p-0 data-[highlighted]:ring-2 data-[highlighted]:ring-gray-100 dark:data-[highlighted]:ring-zinc-700',
            TAG_SWATCH[each],
          )}
        >
          {each === color ? (
            <CheckIcon aria-hidden weight="bold" className="size-3.5 text-white" />
          ) : null}
        </Menu.Item>
      ))}
    </Menu.Popover>
  </Menu>
)

/** Saved on Enter or on leaving it. Leaving it blank keeps the old name. */
const NameInput: FC<{
  tag: TagListing
  onSave: (name: string) => void
  onCancel: () => void
}> = ({ tag, onSave, onCancel }) => {
  const [value, setValue] = useState(tag.name)
  const [done, setDone] = useState(false)
  const finish = (save: boolean) => {
    if (done) {
      return
    }
    setDone(true)
    const name = value.trim()
    if (save && name && name !== tag.name) {
      onSave(name)
    } else {
      onCancel()
    }
  }
  return (
    <Input
      id={`tag-name-${tag.id}`}
      name={`tag-name-${tag.id}`}
      aria-label={`Name of ${tag.name}`}
      size="md"
      variant="secondary"
      className="min-w-0 flex-1"
      value={value}
      ref={focusOnMount}
      onValueChange={(next) => setValue(next ?? '')}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault()
          finish(true)
        } else if (event.key === 'Escape') {
          // Leaves the popover open: Escape here gives up the name, not the list.
          event.preventDefault()
          event.stopPropagation()
          finish(false)
        }
      }}
      onBlur={() => finish(true)}
    />
  )
}

/** Saved only on Enter or the tick, not on leaving it: focus leaves for the colour menu. */
const NewTagRow: FC<{
  initialColor: TagColor
  onSave: (input: { name: string; color: TagColor }) => void
  onCancel: () => void
}> = ({ initialColor, onSave, onCancel }) => {
  const [name, setName] = useState('')
  const [color, setColor] = useState(initialColor)
  const input = useRef<HTMLInputElement | null>(null)
  // Shown because the person chose New tag: the field takes the focus it was asked for.
  useEffect(() => {
    input.current?.focus()
  }, [])
  const save = () => {
    const trimmed = name.trim()
    if (trimmed) {
      onSave({ name: trimmed, color })
    }
  }
  return (
    <li className="flex h-7 items-center gap-1 pl-5">
      <ColorPicker name="the new tag" color={color} onChoose={setColor} returnFocus={input} />
      <Input
        ref={input}
        id="tag-name-new"
        name="tag-name-new"
        aria-label="New tag name"
        placeholder="Tag name"
        size="md"
        variant="secondary"
        className="min-w-0 flex-1"
        value={name}
        onValueChange={(next) => setName(next ?? '')}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            save()
          } else if (event.key === 'Escape') {
            // Leaves the popover open: Escape here gives up the new tag, not the list.
            event.preventDefault()
            event.stopPropagation()
            onCancel()
          }
        }}
      />
      <IconButton aria-label="Add tag" variant="muted" disabled={!name.trim()} onClick={save}>
        <CheckIcon aria-hidden weight="bold" />
      </IconButton>
    </li>
  )
}

const TagRow: FC<{
  tag: TagListing
  editing: boolean
  onEdit: (editing: boolean) => void
  onSave: (input: { name: string; color: TagColor }) => void
  onDelete: () => void
}> = ({ tag, editing, onEdit, onSave, onDelete }) => {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: tag.id })
  return (
    <li
      ref={setNodeRef}
      data-tag-row={tag.id}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn(
        'group flex h-7 items-center gap-1 rounded bg-white text-xs font-semibold text-gray-400 dark:bg-zinc-900 dark:text-zinc-300',
        isDragging && 'relative z-10 border border-gray-100 shadow-sm dark:border-zinc-800',
      )}
    >
      <button
        type="button"
        ref={setActivatorNodeRef}
        {...attributes}
        {...listeners}
        aria-label={`Move ${tag.name}`}
        className="shrink-0 cursor-grab rounded text-gray-200 outline-none hover:text-gray-300 focus-visible:ring-2 focus-visible:ring-info/75 active:cursor-grabbing dark:text-zinc-500 dark:hover:text-zinc-400"
      >
        <DotsSixVerticalIcon aria-hidden weight="bold" className="size-4" />
      </button>
      <ColorPicker
        name={tag.name}
        color={tag.color}
        onChoose={(color) => onSave({ name: tag.name, color })}
      />
      {editing ? (
        <NameInput
          tag={tag}
          onSave={(name) => {
            onEdit(false)
            onSave({ name, color: tag.color })
          }}
          onCancel={() => onEdit(false)}
        />
      ) : (
        <button
          type="button"
          aria-label={`Rename ${tag.name}`}
          onClick={() => onEdit(true)}
          className="min-w-0 flex-1 truncate rounded py-1 pl-1.5 text-left text-gray-600 outline-none focus-visible:ring-2 focus-visible:ring-info/75 dark:text-zinc-50"
        >
          {tag.name}
        </button>
      )}
      <IconButton
        aria-label={`Delete ${tag.name}`}
        variant="muted"
        deemphasize
        onClick={onDelete}
        className="opacity-0 group-hover:opacity-100 [@media(hover:none)]:opacity-100 focus-visible:opacity-100"
      >
        <XIcon aria-hidden />
      </IconButton>
    </li>
  )
}

/** Mounted as the popover opens, so the tags are read each time. */
const TagManager: FC<{
  onChanged: () => void
  /** Set while a delete is being confirmed, so the dialog's press does not close the popover. */
  confirming: RefObject<boolean>
}> = ({ onChanged, confirming }) => {
  const [tags, setTags] = useState<Array<TagListing> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const { confirm } = Dialog.useDialog()
  const toasts = Toast.useToastManager()
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: SLOP_PX } }),
    useSensor(TouchSensor, { activationConstraint: { delay: HOLD_MS, tolerance: SLOP_PX } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const load = useCallback(
    () =>
      fetchTags().then(
        (next) => {
          setTags(next)
          setError(null)
        },
        (err: unknown) => {
          setError(reason(err, 'Could not load tags.'))
        },
      ),
    [],
  )

  useEffect(() => {
    void load()
  }, [load])

  const change = async (work: () => Promise<unknown>, title: string, fallback: string) => {
    try {
      await work()
      onChanged()
    } catch (err) {
      toasts.add(failed(title, reason(err, fallback)))
    }
    await load()
  }

  const remove = async (tag: TagListing) => {
    // Asked only when quotes carry it, as legacy did: a tag on none loses nothing.
    if (tag.quoteCount > 0) {
      confirming.current = true
      const confirmed = await confirm(
        <DeleteProfileDialog
          noun="tag"
          name={tag.name}
          message={`This will remove the tag from ${tag.quoteCount === 1 ? '1 quote' : `${tag.quoteCount} quotes`}.`}
        />,
      ).finally(() => {
        confirming.current = false
      })
      if (!confirmed) {
        return
      }
    }
    await change(() => deleteTag(tag.id), 'Tag not deleted', `Could not delete “${tag.name}”.`)
  }

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!tags || !over || active.id === over.id) {
      return
    }
    const ids = tags.map((tag) => tag.id)
    const moved = arrayMove(tags, ids.indexOf(String(active.id)), ids.indexOf(String(over.id)))
    setTags(moved)
    void change(
      () => reorderTags(moved.map((tag) => tag.id)),
      'Tags not reordered',
      'Could not reorder the tags.',
    )
  }

  return (
    <>
      <div className="mx-2 flex items-center border-b border-gray-50 px-1 pb-1.5 pt-3 dark:border-zinc-800">
        <h2 className="flex-1 pl-1 text-base font-semibold text-gray dark:text-zinc-50">
          Manage Tags
        </h2>
        <Button variant="muted" size="sm" onClick={() => setAdding(true)} disabled={tags === null}>
          + Add Tag
        </Button>
      </div>
      {error ? (
        <p role="alert" className="px-3 py-2 text-xs text-danger">
          {error}
        </p>
      ) : null}
      {tags !== null && tags.length === 0 && !adding ? (
        <EmptyState size="compact" title="No tags yet" />
      ) : null}
      {tags !== null && (tags.length > 0 || adding) ? (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext items={tags.map((tag) => tag.id)} strategy={verticalListSortingStrategy}>
            <ul
              aria-label="Tags"
              className="flex max-h-60 w-full flex-col gap-1 overflow-y-auto px-2 py-2"
            >
              {tags.map((tag) => (
                <TagRow
                  key={tag.id}
                  tag={tag}
                  editing={editing === tag.id}
                  onEdit={(on) => setEditing(on ? tag.id : null)}
                  onSave={(input) =>
                    void change(
                      () => saveTag(tag.id, input),
                      'Tag not saved',
                      `Could not save “${tag.name}”.`,
                    )
                  }
                  onDelete={() => void remove(tag)}
                />
              ))}
              {adding ? (
                <NewTagRow
                  initialColor={nextTagColor(tags)}
                  onSave={(input) => {
                    setAdding(false)
                    void change(
                      () => createTag(input),
                      'Tag not added',
                      `Could not add “${input.name}”.`,
                    )
                  }}
                  onCancel={() => setAdding(false)}
                />
              ) : null}
            </ul>
          </SortableContext>
        </DndContext>
      ) : null}
    </>
  )
}

/** No trigger of its own: opened from the Tags filter's menu, and focus goes back to `anchor`. */
export const ManageTags: FC<{
  open: boolean
  onOpenChange: (open: boolean) => void
  anchor: RefObject<HTMLElement | null>
  onChanged: () => void
}> = ({ open, onOpenChange, anchor, onChanged }) => {
  const confirming = useRef(false)
  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        // The confirm dialog is outside the popover; answering it is not leaving the list.
        if (next || !confirming.current) {
          onOpenChange(next)
        }
      }}
    >
      <Popover.Portal>
        <Popover.Positioner
          anchor={anchor}
          className="z-50 outline-none"
          side="bottom"
          align="start"
          sideOffset={4}
        >
          <Popover.Popup
            {...dropdownProps}
            aria-label="Manage tags"
            finalFocus={anchor}
            className="w-72 max-w-[calc(100vw-2rem)] rounded-lg border border-gray-100 bg-white shadow-lg outline-none dark:border-zinc-800 dark:bg-zinc-900"
          >
            <TagManager onChanged={onChanged} confirming={confirming} />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
