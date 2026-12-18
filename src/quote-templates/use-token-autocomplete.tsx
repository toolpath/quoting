import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FocusEvent,
  type KeyboardEvent,
  type SyntheticEvent,
} from 'react'
import { createPortal } from 'react-dom'
import {
  groupTokenChoices,
  insertTokenChoice,
  nextSuggestionIndex,
  tokenQueryAt,
} from './token-autocomplete'

type EditorElement = HTMLInputElement | HTMLTextAreaElement
const PANEL_WIDTH = 352
const PANEL_MAX_HEIGHT = 320

const caretPosition = (element: EditorElement, caret: number): { top: number; left: number } => {
  const rect = element.getBoundingClientRect()
  if (element instanceof HTMLInputElement) {
    return { top: rect.bottom + 4, left: rect.left }
  }

  const computed = window.getComputedStyle(element)
  const mirror = document.createElement('div')
  Object.assign(mirror.style, {
    position: 'fixed',
    visibility: 'hidden',
    pointerEvents: 'none',
    boxSizing: 'border-box',
    width: `${element.offsetWidth}px`,
    padding: computed.padding,
    border: computed.border,
    font: computed.font,
    letterSpacing: computed.letterSpacing,
    lineHeight: computed.lineHeight,
    tabSize: computed.tabSize,
    whiteSpace: 'pre-wrap',
    overflowWrap: 'break-word',
  })
  mirror.textContent = element.value.slice(0, caret)
  const marker = document.createElement('span')
  marker.textContent = '\u200b'
  mirror.append(marker)
  document.body.append(mirror)
  const top = rect.top + marker.offsetTop - element.scrollTop + marker.offsetHeight + 4
  const left = rect.left + marker.offsetLeft - element.scrollLeft
  mirror.remove()
  return { top, left }
}

export const useTokenAutocomplete = <T extends EditorElement>({
  id,
  value,
  body,
  disabled,
  onChange,
}: {
  id: string
  value: string
  body: boolean
  disabled: boolean
  onChange: (value: string) => void
}) => {
  const ref = useRef<T | null>(null)
  const [caret, setCaret] = useState<number | null>(null)
  const [dismissed, setDismissed] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null)
  const query = useMemo(
    () => (disabled || dismissed || caret === null ? null : tokenQueryAt(value, caret, body)),
    [value, caret, body, disabled, dismissed],
  )
  const listId = `${id}-suggestions`
  const open = query !== null
  const selectedIndex = Math.min(activeIndex, (query?.choices.length ?? 1) - 1)
  const groups = query ? groupTokenChoices(query.choices) : []

  useEffect(() => {
    if (open && query.choices.length > 0) {
      document.getElementById(`${listId}-${selectedIndex}`)?.scrollIntoView({ block: 'nearest' })
    }
  }, [open, query, listId, selectedIndex])

  useEffect(() => {
    if (!query || !ref.current) {
      return
    }
    const updatePosition = () => {
      if (ref.current) {
        setPosition(caretPosition(ref.current, caret ?? 0))
      }
    }
    updatePosition()
    window.addEventListener('resize', updatePosition)
    window.addEventListener('scroll', updatePosition, true)
    return () => {
      window.removeEventListener('resize', updatePosition)
      window.removeEventListener('scroll', updatePosition, true)
    }
  }, [query, caret])

  const choose = (index: number) => {
    const choice = query?.choices[index]
    const element = ref.current
    if (!query || !choice || !element) {
      return
    }
    const next = insertTokenChoice(value, query, choice)
    onChange(next.value)
    setDismissed(true)
    setCaret(next.caret)
    requestAnimationFrame(() => {
      element.focus()
      element.setSelectionRange(next.caret, next.caret)
    })
  }

  const onEditorChange = (event: ChangeEvent<T>) => {
    onChange(event.target.value)
    setCaret(event.target.selectionStart)
    setActiveIndex(0)
    setDismissed(false)
  }

  const onEditorKeyDown = (event: KeyboardEvent<T>) => {
    if (event.nativeEvent.isComposing || !query) {
      return
    }
    if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && query.choices.length > 0) {
      event.preventDefault()
      setActiveIndex(nextSuggestionIndex(event.key, selectedIndex, query.choices.length))
    } else if ((event.key === 'Enter' || event.key === 'Tab') && query.choices.length > 0) {
      event.preventDefault()
      choose(selectedIndex)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      setDismissed(true)
    }
  }

  const onEditorSelect = (event: SyntheticEvent<T>) => {
    const element = event.currentTarget
    setCaret(element.selectionStart === element.selectionEnd ? element.selectionStart : null)
  }

  const editorProps = {
    ref,
    role: 'combobox' as const,
    'aria-autocomplete': 'list' as const,
    'aria-expanded': open,
    'aria-controls': open ? listId : undefined,
    'aria-activedescendant':
      open && query.choices.length > 0 ? `${listId}-${selectedIndex}` : undefined,
    onChange: onEditorChange,
    onKeyDown: onEditorKeyDown,
    onSelect: onEditorSelect,
    onFocus: (event: FocusEvent<T>) => {
      setCaret(event.currentTarget.selectionStart)
      setDismissed(false)
    },
    onBlur: () => setCaret(null),
  }

  const suggestions =
    open && position && typeof document !== 'undefined'
      ? createPortal(
          <div
            id={listId}
            role="listbox"
            aria-label="Template variables"
            className="fixed z-[70] max-h-80 w-[22rem] max-w-[calc(100vw-1rem)] overflow-y-auto rounded-lg border border-gray-100 bg-white p-1 shadow-xl dark:border-zinc-700 dark:bg-zinc-900"
            style={{
              top:
                position.top + PANEL_MAX_HEIGHT + 4 > window.innerHeight
                  ? Math.max(8, position.top - PANEL_MAX_HEIGHT - 4)
                  : position.top,
              left: Math.max(8, Math.min(position.left, window.innerWidth - PANEL_WIDTH - 8)),
            }}
          >
            {query.choices.length === 0 ? (
              <div className="px-2 py-2 text-xs text-gray dark:text-zinc-300">
                No matching variables
              </div>
            ) : (
              groups.map((group) => (
                <div key={group.key} role="group" aria-labelledby={`${listId}-${group.key}`}>
                  <div
                    id={`${listId}-${group.key}`}
                    className="sticky -top-1 z-10 flex items-baseline justify-between gap-2 border-b border-gray-100 bg-white px-2 py-1 text-xs text-gray-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400"
                  >
                    <span className="shrink-0 font-semibold">{group.label}</span>
                    <span className="truncate" title={`From ${group.source}`}>
                      from {group.source}
                    </span>
                  </div>
                  {group.choices.map(({ choice, index }) => (
                    // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus -- an aria-activedescendant listbox: the editor keeps focus and takes the arrow keys, Enter and Tab (onEditorKeyDown); an option is only a pointer target
                    <div
                      id={`${listId}-${index}`}
                      key={choice.key}
                      role="option"
                      aria-selected={index === selectedIndex}
                      aria-label={`${choice.label}, ${choice.description} From ${choice.source}. {{${choice.key}}}`}
                      onPointerDown={(event) => event.preventDefault()}
                      onClick={() => choose(index)}
                      className={`scroll-mt-8 cursor-pointer rounded px-2 py-1.5 text-sm text-gray-600 dark:text-zinc-100 ${
                        index === selectedIndex ? 'bg-gray-50 dark:bg-zinc-800' : ''
                      }`}
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="min-w-0 truncate font-medium">{choice.label}</span>
                        <code className="shrink-0 text-xs text-gray-300 dark:text-zinc-500">
                          {`{{${choice.key}}}`}
                        </code>
                      </div>
                      <div className="text-xs text-gray-400 dark:text-zinc-400">
                        {choice.description}
                      </div>
                    </div>
                  ))}
                </div>
              ))
            )}
          </div>,
          document.body,
        )
      : null

  return { editorProps, suggestions }
}
