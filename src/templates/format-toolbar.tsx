import {
  BracketsCurlyIcon,
  CaretDownIcon,
  CheckIcon,
  EyedropperIcon,
  LinkIcon,
  ListBulletsIcon,
  ListNumbersIcon,
  PaletteIcon,
  PlusCircleIcon,
  TextAlignCenterIcon,
  TextAlignLeftIcon,
  TextAlignRightIcon,
  TextBIcon,
  TextItalicIcon,
  TextUnderlineIcon,
} from '@phosphor-icons/react'
import { Button, cn, IconButton, Input, Menu, Tooltip } from '@toolpath/ui'
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from 'react'
import {
  activeFormats,
  applyColor,
  colorAround,
  customColorsIn,
  groupTokenChoices,
  insertToken,
  linkAddressProblem,
  linkDraftAt,
  setAlignment,
  TEMPLATE_TOKEN_CHOICES,
  toggleBlock,
  placeLink,
  setTextStyle,
  textStyleOf,
  toggleInline,
  type AlignFormat,
  type BlockFormat,
  type InlineFormat,
  type LinkDraft,
  type TextStyle,
  type TextSelection,
} from '../quote-templates/editor'
import {
  TEMPLATE_COLOR_LABELS,
  TEMPLATE_COLOR_VALUES,
  TEMPLATE_COLORS,
  templateColorValue,
  type TemplateHexColor,
  type TemplateTextColor,
} from '../quote-templates/model'
import { BarField } from './bar-field'
import { focusOnMount } from '../common/focus-on-mount'
import { canPickScreenColor, ColorPicker, pickScreenColor } from './color-picker'

type Edit = (selection: TextSelection) => TextSelection
type EditorRef = RefObject<HTMLTextAreaElement | HTMLInputElement | null>

const ICON = { className: 'size-4', weight: 'bold', 'aria-hidden': true } as const

const INLINE_BUTTONS: Array<{ format: InlineFormat; label: string; key: string; icon: ReactNode }> =
  [
    { format: 'bold', label: 'Bold', key: 'b', icon: <TextBIcon {...ICON} /> },
    { format: 'italic', label: 'Italic', key: 'i', icon: <TextItalicIcon {...ICON} /> },
    { format: 'underline', label: 'Underline', key: 'u', icon: <TextUnderlineIcon {...ICON} /> },
  ]

/** Paragraph styles, each shown in the menu at roughly the size the email draws it. */
const TEXT_STYLES: Array<{ style: TextStyle; label: string; className: string }> = [
  { style: 'normal', label: 'Normal text', className: 'text-sm' },
  { style: 'title', label: 'Title', className: 'text-2xl font-bold' },
  { style: 'subtitle', label: 'Subtitle', className: 'text-lg text-gray-300 dark:text-zinc-400' },
  { style: 'heading1', label: 'Heading 1', className: 'text-xl font-bold' },
  { style: 'heading2', label: 'Heading 2', className: 'text-lg font-bold' },
  { style: 'heading3', label: 'Heading 3', className: 'text-base font-bold' },
]

const LIST_BUTTONS: Array<{ format: BlockFormat; label: string; icon: ReactNode }> = [
  { format: 'bullet', label: 'Bulleted list', icon: <ListBulletsIcon {...ICON} /> },
  { format: 'numbered', label: 'Numbered list', icon: <ListNumbersIcon {...ICON} /> },
]

const ALIGN_BUTTONS: Array<{ align: AlignFormat; label: string; icon: ReactNode }> = [
  { align: 'left', label: 'Align left', icon: <TextAlignLeftIcon {...ICON} /> },
  { align: 'center', label: 'Center', icon: <TextAlignCenterIcon {...ICON} /> },
  { align: 'right', label: 'Align right', icon: <TextAlignRightIcon {...ICON} /> },
]

/** The browser's navigator, or undefined where there is none: older Node runs tests without it. */
const navigatorOf = (): Navigator | undefined => globalThis.navigator

const IS_MAC = /Mac|iPhone|iPad/.test(navigatorOf()?.platform ?? '')
const SHORTCUT = IS_MAC ? '⌘' : 'Ctrl+'

/** The platform's command key alone: ⌘ on a Mac, Ctrl elsewhere. */
const isCommand = (event: KeyboardEvent): boolean =>
  (IS_MAC ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey) &&
  !event.altKey &&
  !event.shiftKey

/** A CSS color written as `#` and hex digits, as every template color draws with. */
const isHexColor = (value: string): value is TemplateHexColor => value.startsWith('#')

/** Arrow keys move between a toolbar's buttons, as a toolbar's keyboard pattern expects. */
const moveFocus = (event: KeyboardEvent<HTMLDivElement>) => {
  const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key]
  if (step === undefined || step === 0) {
    return
  }
  const buttons = [
    ...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'),
  ]
  const current = buttons.findIndex((button) => button === document.activeElement)
  if (current >= 0) {
    event.preventDefault()
    buttons[(current + step + buttons.length) % buttons.length]!.focus()
  }
}

/** Keeps the editor's selection when a toolbar button is pressed. */
const keepSelection = (event: { preventDefault: () => void }) => event.preventDefault()

const ToolButton = ({
  label,
  pressed,
  disabled,
  onPress,
  children,
}: {
  label: string
  pressed?: boolean
  disabled: boolean
  onPress: () => void
  children: ReactNode
}): ReactElement => (
  <Tooltip tip={label}>
    <IconButton
      type="button"
      variant="muted"
      aria-label={label}
      aria-pressed={pressed}
      {...(pressed === undefined ? {} : { toggled: pressed })}
      disabled={disabled}
      onMouseDown={keepSelection}
      onClick={onPress}
    >
      {children}
    </IconButton>
  </Tooltip>
)

const Divider = () => <span aria-hidden className="mx-1 h-5 w-px bg-gray-100 dark:bg-zinc-700" />

/** A toolbar button that opens a kit menu; it keeps the editor's selection like the others. */
const MenuButton = ({
  label,
  disabled,
  children,
}: {
  label: string
  disabled: boolean
  children: ReactNode
}) => (
  <Menu.Trigger>
    <Tooltip tip={label}>
      <IconButton
        type="button"
        variant="muted"
        aria-label={label}
        disabled={disabled}
        onMouseDown={keepSelection}
      >
        {children}
      </IconButton>
    </Tooltip>
  </Menu.Trigger>
)

/** A word processor's style menu: the current paragraph style, opening the others to pick. */
const TextStyleMenu = ({
  editor,
  current,
  disabled,
  onStyle,
}: {
  /** The field the menu gives focus back to when it closes. */
  editor: EditorRef
  current: TextStyle
  disabled: boolean
  onStyle: (style: TextStyle) => void
}) => {
  const currentLabel = TEXT_STYLES.find(({ style }) => style === current)?.label
  return (
    <Menu>
      <Menu.Trigger
        nativeButton
        disabled={disabled}
        render={
          <Button
            type="button"
            variant="muted"
            size="sm"
            aria-label={`Text style: ${currentLabel ?? ''}`}
            disabled={disabled}
            onMouseDown={keepSelection}
          >
            <span className="flex w-24 items-center justify-between gap-1">
              {currentLabel}
              <CaretDownIcon weight="bold" className="size-3" aria-hidden />
            </span>
          </Button>
        }
      />
      <Menu.Popover className="min-w-44" sideOffset={4} finalFocus={editor}>
        {TEXT_STYLES.map(({ style, label, className }) => (
          <Menu.Item key={style} onClick={() => onStyle(style)}>
            <span className="flex items-center gap-2">
              <CheckIcon
                weight="bold"
                className={cn('size-3.5 shrink-0', style === current ? '' : 'invisible')}
                aria-hidden
              />
              <span className={className}>{label}</span>
            </span>
          </Menu.Item>
        ))}
      </Menu.Popover>
    </Menu>
  )
}

const Swatch = ({ color }: { color: string }) => (
  <span aria-hidden className="size-3 shrink-0 rounded-full" style={{ backgroundColor: color }} />
)

/**
 * The palette, the template's own custom colors, and ways to make a new one. Choosing "Custom
 * color…" leaves focus for the picker that opens instead of handing it back to the field.
 */
const ColorMenu = ({
  editor,
  disabled,
  customColors,
  onColor,
  onCustom,
  onPickScreen,
}: {
  /** The field the menu gives focus back to when it closes. */
  editor: EditorRef
  disabled: boolean
  customColors: Array<TemplateHexColor>
  onColor: (color: TemplateTextColor | null) => void
  onCustom: () => void
  onPickScreen: () => void
}) => {
  const openingPicker = useRef(false)
  const finalFocus = () => {
    const toPicker = openingPicker.current
    openingPicker.current = false
    return toPicker ? false : (editor.current ?? true)
  }
  return (
    <Menu>
      <MenuButton label="Text color" disabled={disabled}>
        <PaletteIcon {...ICON} />
      </MenuButton>
      <Menu.Popover finalFocus={finalFocus}>
        {TEMPLATE_COLORS.map((color) => (
          <Menu.Item key={color} onClick={() => onColor(color)}>
            <span className="flex items-center gap-2">
              <Swatch color={TEMPLATE_COLOR_VALUES[color]} />
              {TEMPLATE_COLOR_LABELS[color]}
            </span>
          </Menu.Item>
        ))}
        <Menu.Divider />
        <p className="px-3 pt-2 pb-1 text-xs font-semibold text-gray-300 dark:text-zinc-400">
          Custom
        </p>
        {customColors.map((color) => (
          <Menu.Item key={color} onClick={() => onColor(color)}>
            <span className="flex items-center gap-2">
              <Swatch color={color} />
              {color}
            </span>
          </Menu.Item>
        ))}
        <Menu.Item
          onClick={() => {
            openingPicker.current = true
            onCustom()
          }}
        >
          <span className="flex items-center gap-2">
            <PlusCircleIcon className="size-3.5" aria-hidden />
            Custom color…
          </span>
        </Menu.Item>
        {canPickScreenColor ? (
          <Menu.Item onClick={onPickScreen}>
            <span className="flex items-center gap-2">
              <EyedropperIcon className="size-3.5" aria-hidden />
              Pick from screen
            </span>
          </Menu.Item>
        ) : null}
        <Menu.Divider />
        <Menu.Item onClick={() => onColor(null)}>No color</Menu.Item>
      </Menu.Popover>
    </Menu>
  )
}

const VariableMenu = ({
  editor,
  disabled,
  tables,
  onInsert,
}: {
  /** The field the menu gives focus back to when it closes. */
  editor: EditorRef
  disabled: boolean
  tables: boolean
  onInsert: (key: string, ownLine: boolean) => void
}) => {
  const choices = TEMPLATE_TOKEN_CHOICES.filter(
    (choice) => tables || (choice.kind === 'value' && choice.key !== 'logo'),
  )
  return (
    <Menu>
      <MenuButton label="Insert variable" disabled={disabled}>
        <BracketsCurlyIcon {...ICON} />
      </MenuButton>
      <Menu.Popover className="max-h-80 overflow-y-auto" finalFocus={editor}>
        {groupTokenChoices(choices).map((group, at) => (
          <div key={group.key}>
            {at > 0 ? <Menu.Divider /> : null}
            <p className="px-3 pt-2 pb-1 text-xs font-semibold text-gray-300 dark:text-zinc-400">
              {group.label}
            </p>
            {group.choices.map(({ choice }) => (
              <Menu.Item
                key={choice.key}
                onClick={() => onInsert(choice.key, choice.kind === 'table')}
              >
                {choice.label}
              </Menu.Item>
            ))}
          </div>
        ))}
      </Menu.Popover>
    </Menu>
  )
}

/**
 * Edits one link, as chat apps do: the selected words fill Text and can be changed, or Text is
 * typed for a new link. An empty Text shows the address.
 */
const LinkBar = ({
  id,
  draft,
  onSave,
  onClose,
}: {
  id: string
  draft: LinkDraft
  onSave: (text: string, href: string | null) => void
  onClose: () => void
}) => {
  const [text, setText] = useState(draft.text)
  const [address, setAddress] = useState(draft.href)
  const [error, setError] = useState<string | null>(null)
  const editing = draft.href !== ''
  const save = () => {
    const trimmedAddress = address.trim()
    const problem = linkAddressProblem(trimmedAddress)
    if (problem) {
      setError(problem)
      return
    }
    onSave(text, trimmedAddress)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      save()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      onClose()
    }
  }
  return (
    <div className="grid gap-2 border-b border-gray-100 px-2 py-2 sm:grid-cols-2 dark:border-zinc-700">
      <BarField id={`${id}-link-text`} label="Text">
        <Input
          id={`${id}-link-text`}
          name="link-text"
          variant="secondary"
          placeholder="Words to show (the link if empty)"
          value={text}
          // The panel opens only when somebody asks to add a link: the field they are to fill in
          // next takes focus.
          ref={draft.text === '' ? focusOnMount : null}
          onValueChange={(next) => setText(next ?? '')}
          onKeyDown={onKeyDown}
        />
      </BarField>
      <BarField id={`${id}-link`} label="Link">
        <Input
          id={`${id}-link`}
          name="link"
          variant="secondary"
          placeholder="https://example.com or mailto:name@example.com"
          value={address}
          invalid={error !== null}
          ref={draft.text !== '' ? focusOnMount : null}
          onValueChange={(next) => {
            setAddress(next ?? '')
            setError(null)
          }}
          onKeyDown={onKeyDown}
        />
        {error ? <p className="mt-1 text-xs text-danger">{error}</p> : null}
      </BarField>
      <div className="flex justify-end gap-2 sm:col-span-2">
        {editing ? (
          <Button type="button" size="sm" variant="muted" onClick={() => onSave(text, null)}>
            Remove link
          </Button>
        ) : null}
        <Button type="button" size="sm" variant="muted" onClick={onClose}>
          Cancel
        </Button>
        <Button type="button" size="sm" variant="secondary" onClick={save}>
          Save
        </Button>
      </div>
    </div>
  )
}

const selectionOf = (element: HTMLTextAreaElement | HTMLInputElement | null) => ({
  start: element?.selectionStart ?? 0,
  end: element?.selectionEnd ?? 0,
})

/**
 * A formatting toolbar for a template text field. Buttons and shortcuts write the marks the
 * template parser reads, so the field stays plain text and the preview shows the result.
 * `inlineOnly` leaves out headings, lists, alignment and table blocks, for the footer.
 */
export const useFormatToolbar = ({
  id,
  editor,
  value,
  disabled,
  inlineOnly = false,
  onChange,
}: {
  id: string
  editor: EditorRef
  value: string
  disabled: boolean
  inlineOnly?: boolean
  onChange: (value: string) => void
}): { toolbar: ReactNode; panel: ReactNode; onShortcut: (event: KeyboardEvent) => boolean } => {
  const [selection, setSelection] = useState({ start: 0, end: 0 })
  // The text the link was opened on, so a bar left open while the text changes goes away.
  const [linkOpen, setLinkOpen] = useState<{ draft: LinkDraft; source: string } | null>(null)
  const linkDraft = linkOpen?.source === value ? linkOpen.draft : null
  // The color the custom color picker starts from and the text it was opened on, while open.
  const [pickerOpen, setPickerOpen] = useState<{ color: TemplateHexColor; source: string } | null>(
    null,
  )
  const pickerColor = pickerOpen?.source === value ? pickerOpen.color : null
  const customColors = useMemo(() => customColorsIn(value), [value])

  useEffect(() => {
    const track = () => {
      if (document.activeElement === editor.current) {
        setSelection(selectionOf(editor.current))
      }
    }
    document.addEventListener('selectionchange', track)
    return () => document.removeEventListener('selectionchange', track)
  }, [editor])

  const active = useMemo(
    () => activeFormats({ value, start: selection.start, end: selection.end }),
    [value, selection],
  )

  const apply = (edit: Edit) => {
    const element = editor.current
    if (!element || disabled) {
      return
    }
    // The element's own text, so an edit never works from a render that is a keystroke behind.
    const next = edit({ value: element.value, ...selectionOf(element) })
    onChange(next.value)
    setSelection({ start: next.start, end: next.end })
    requestAnimationFrame(() => {
      element.focus()
      element.setSelectionRange(next.start, next.end)
    })
  }

  const openLink = () => {
    const element = editor.current
    const source = element?.value ?? ''
    const draft = element ? linkDraftAt({ value: source, ...selectionOf(element) }) : null
    if (draft) {
      setPickerOpen(null)
      setLinkOpen({ draft, source })
    }
  }

  const closePanel = () => {
    setLinkOpen(null)
    setPickerOpen(null)
    requestAnimationFrame(() => editor.current?.focus())
  }

  const applyTextColor = (color: TemplateTextColor | null) =>
    apply((current) => applyColor(current, color))

  /** Opens the picker on the selection's color, so a custom color can be adjusted. */
  const openColorPicker = () => {
    const element = editor.current
    const current = element ? colorAround({ value: element.value, ...selectionOf(element) }) : null
    setLinkOpen(null)
    const shown = current ? templateColorValue(current) : null
    setPickerOpen({
      color: shown !== null && isHexColor(shown) ? shown : '#ff0000',
      source: element?.value ?? '',
    })
  }

  const colorFromScreen = async () => {
    const color = await pickScreenColor()
    if (color) {
      applyTextColor(color)
    }
  }

  const onShortcut = (event: KeyboardEvent): boolean => {
    if (event.nativeEvent.isComposing || !isCommand(event)) {
      return false
    }
    const key = event.key.toLowerCase()
    const inline = INLINE_BUTTONS.find((button) => button.key === key)
    if (inline) {
      event.preventDefault()
      apply((current) => toggleInline(current, inline.format))
      return true
    }
    if (key === 'k') {
      event.preventDefault()
      openLink()
      return true
    }
    return false
  }

  const toolbar = (
    // oxlint-disable-next-line jsx-a11y/interactive-supports-focus -- a toolbar's buttons take focus, moved between with the arrow keys as the toolbar pattern has it; the bar itself must not take focus from the editor at a click between them
    <div
      role="toolbar"
      aria-label="Formatting"
      aria-controls={id}
      className="flex flex-wrap items-center gap-0.5 border-b border-gray-100 px-1 py-1 dark:border-zinc-700"
      onKeyDown={moveFocus}
    >
      {INLINE_BUTTONS.map((button) => (
        <ToolButton
          key={button.format}
          label={`${button.label} (${SHORTCUT}${button.key.toUpperCase()})`}
          pressed={active[button.format]}
          disabled={disabled}
          onPress={() => apply((current) => toggleInline(current, button.format))}
        >
          {button.icon}
        </ToolButton>
      ))}
      <ColorMenu
        editor={editor}
        disabled={disabled}
        customColors={customColors}
        onColor={applyTextColor}
        onCustom={openColorPicker}
        onPickScreen={() => void colorFromScreen()}
      />
      <ToolButton
        label={`Link (${SHORTCUT}K)`}
        pressed={linkDraft !== null}
        disabled={disabled || linkDraftAt({ value, ...selection }) === null}
        onPress={openLink}
      >
        <LinkIcon {...ICON} />
      </ToolButton>
      {inlineOnly ? null : (
        <>
          <Divider />
          <TextStyleMenu
            editor={editor}
            current={textStyleOf(active.block)}
            disabled={disabled}
            onStyle={(style) => apply((current) => setTextStyle(current, style))}
          />
          {LIST_BUTTONS.map((button) => (
            <ToolButton
              key={button.format}
              label={button.label}
              pressed={active.block === button.format}
              disabled={disabled}
              onPress={() => apply((current) => toggleBlock(current, button.format))}
            >
              {button.icon}
            </ToolButton>
          ))}
          <Divider />
          {ALIGN_BUTTONS.map((button) => (
            <ToolButton
              key={button.align}
              label={button.label}
              pressed={active.align === button.align}
              disabled={disabled}
              onPress={() => apply((current) => setAlignment(current, button.align))}
            >
              {button.icon}
            </ToolButton>
          ))}
        </>
      )}
      <Divider />
      <VariableMenu
        editor={editor}
        disabled={disabled}
        tables={!inlineOnly}
        onInsert={(key, ownLine) => apply((current) => insertToken(current, key, ownLine))}
      />
    </div>
  )

  const linkBar =
    linkDraft === null ? null : (
      <LinkBar
        key={`${linkDraft.start}-${linkDraft.end}`}
        id={id}
        draft={linkDraft}
        onClose={closePanel}
        onSave={(text, href) => {
          setLinkOpen(null)
          apply((current) => placeLink(current.value, linkDraft, text, href))
        }}
      />
    )

  const colorPicker =
    pickerColor === null ? null : (
      <ColorPicker
        key={pickerColor}
        id={id}
        initial={pickerColor}
        onClose={closePanel}
        onApply={(color) => {
          setPickerOpen(null)
          applyTextColor(color)
        }}
      />
    )

  return { toolbar, panel: disabled ? null : (linkBar ?? colorPicker), onShortcut }
}
