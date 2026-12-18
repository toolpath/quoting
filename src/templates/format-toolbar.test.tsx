// @vitest-environment jsdom
import { act, useRef, useState, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useFormatToolbar } from './format-toolbar'

// The kit's package entry cannot be imported by Node's ESM resolver, so its controls are plain
// stand-ins. The toolbar's own edits, keyboard shortcuts and link checks stay real.
vi.mock('@toolpath/ui', () => {
  const Menu = ({ children }: { children: ReactNode }) => <div>{children}</div>
  Menu.Trigger = ({ children, render }: { children?: ReactNode; render?: ReactNode }) => (
    <div>{children ?? render}</div>
  )
  Menu.Popover = ({ children }: { children: ReactNode }) => <div>{children}</div>
  Menu.Divider = () => <hr />
  Menu.Item = ({ children, onClick }: { children: ReactNode; onClick: () => void }) => (
    <button type="button" onClick={onClick}>
      {children}
    </button>
  )
  return {
    Button: ({
      isLoading: _isLoading,
      variant: _variant,
      ...props
    }: {
      isLoading?: boolean
      variant?: string
    }) => <button {...props} />,
    cn: (...names: Array<string | false | undefined>) => names.filter(Boolean).join(' '),
    IconButton: ({ toggled: _toggled, ...props }: { toggled?: boolean }) => <button {...props} />,
    Input: ({
      onValueChange,
      invalid: _invalid,
      variant: _variant,
      ...props
    }: {
      onValueChange: (value: string) => void
      invalid?: boolean
      variant?: string
    }) => <input {...props} onChange={(event) => onValueChange(event.target.value)} />,
    Menu,
    Tooltip: ({ children }: { children: ReactNode }) => children,
  }
})

const outerSubmit = vi.fn((event: { preventDefault: () => void }) => event.preventDefault())

const Harness = ({ initial, inlineOnly = false }: { initial: string; inlineOnly?: boolean }) => {
  const editor = useRef<HTMLTextAreaElement | null>(null)
  const [value, setValue] = useState(initial)
  const { toolbar, panel, onShortcut } = useFormatToolbar({
    id: 'body',
    editor,
    value,
    disabled: false,
    inlineOnly,
    onChange: setValue,
  })
  // Inside a form, as in the template editor, so a dialog's submit is seen not to reach it.
  return (
    <form onSubmit={outerSubmit}>
      {toolbar}
      {panel}
      <textarea
        ref={editor}
        aria-label="Body"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          onShortcut(event)
        }}
      />
    </form>
  )
}

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  outerSubmit.mockClear()
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

const render = (initial: string, inlineOnly = false) =>
  act(() => root.render(<Harness initial={initial} inlineOnly={inlineOnly} />))

const textarea = () => container.querySelector('textarea') as HTMLTextAreaElement

const select = (start: number, end: number) => {
  textarea().focus()
  textarea().setSelectionRange(start, end)
}

const press = (label: string) =>
  act(() => {
    ;(container.querySelector(`[aria-label^="${label}"]`) as HTMLButtonElement).click()
  })

const type = (input: HTMLInputElement, value: string) =>
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    setter?.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })

const clickText = (text: string) =>
  act(() => {
    const button = [...container.querySelectorAll('button')].find(
      (candidate) => candidate.textContent === text,
    )
    button?.click()
  })

describe('useFormatToolbar', () => {
  it('formats the selected text from the toolbar', async () => {
    render('Hello there')
    select(6, 11)
    press('Bold')
    expect(textarea().value).toBe('Hello **there**')
    select(0, 15)
    clickText('Heading 1')
    expect(textarea().value).toBe('# Hello **there**')
    expect(container.querySelector('[aria-label="Text style: Heading 1"]')).not.toBeNull()
    press('Center')
    expect(textarea().value).toBe(':::center\n# Hello **there**\n:::')
  })

  it('colors text from the color menu', async () => {
    render('Pay now')
    select(0, 3)
    clickText('Green')
    expect(textarea().value).toBe('[Pay]{green} now')
  })

  it('applies shortcuts and leaves other keys alone', async () => {
    render('Hello there')
    select(0, 5)
    act(() => {
      textarea().dispatchEvent(
        new KeyboardEvent('keydown', { key: 'i', ctrlKey: true, bubbles: true }),
      )
    })
    expect(textarea().value).toBe('*Hello* there')
  })

  it('colors the selection with a custom color typed into the floating picker', async () => {
    render('Pay now')
    select(0, 3)
    clickText('Custom color…')
    const dialog = document.querySelector('[role="dialog"][aria-label="Custom color"]')
    expect(dialog?.parentElement).toBe(document.body)
    const hex = document.querySelector('input[name="color-hex"]') as HTMLInputElement
    expect(hex.value).toBe('#ff0000')
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Saturation and brightness')
    type(hex, '#1a2b')
    act(() => {
      dialog?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    expect(textarea().value).toBe('Pay now')
    type(hex, '#1a2b3c')
    expect((document.querySelector('input[name="color-g"]') as HTMLInputElement).value).toBe('43')
    act(() => {
      ;[...document.querySelectorAll('button')]
        .find((button) => button.textContent === 'OK')
        ?.click()
    })
    expect(textarea().value).toBe('[Pay]{#1a2b3c} now')
    expect(document.querySelector('input[name="color-hex"]')).toBeNull()
    expect(outerSubmit).not.toHaveBeenCalled()
    expect(container.textContent).toContain('#1a2b3c')
  })

  it('closes the floating picker on Escape without a change, back in the text', async () => {
    render('Pay now')
    select(0, 3)
    clickText('Custom color…')
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    })
    expect(document.querySelector('[aria-label="Custom color"]')).toBeNull()
    expect(textarea().value).toBe('Pay now')
    await act(() => new Promise((resolve) => requestAnimationFrame(resolve)))
    expect(document.activeElement).toBe(textarea())
  })

  it('applies the picked color on Enter in the square, where focus starts', async () => {
    render('Pay now')
    select(0, 3)
    clickText('Custom color…')
    act(() => {
      document.activeElement?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
      )
    })
    expect(textarea().value).toBe('[Pay]{#ff0000} now')
    expect(outerSubmit).not.toHaveBeenCalled()
  })

  it('adds a link with the selected words as its text, only when its address is safe', async () => {
    render('See our site')
    select(4, 12)
    press('Link')
    const text = container.querySelector('input[name="link-text"]') as HTMLInputElement
    const address = container.querySelector('input[name="link"]') as HTMLInputElement
    expect(text.value).toBe('our site')
    // The words are there already: the address is the field to fill in next.
    expect(document.activeElement).toBe(address)
    type(address, 'javascript:alert(1)')
    clickText('Save')
    expect(container.textContent).toContain('starts with https:// or mailto:')
    expect(textarea().value).toBe('See our site')
    type(text, 'our shop')
    type(address, 'https://example.com')
    clickText('Save')
    expect(textarea().value).toBe('See [our shop](https://example.com)')
  })

  it('adds a typed link at the caret', async () => {
    render('Visit ')
    select(6, 6)
    press('Link')
    // No words selected: they are the field to fill in first.
    expect(document.activeElement).toBe(container.querySelector('input[name="link-text"]'))
    type(container.querySelector('input[name="link-text"]') as HTMLInputElement, 'us')
    type(container.querySelector('input[name="link"]') as HTMLInputElement, 'https://example.com')
    clickText('Save')
    expect(textarea().value).toBe('Visit [us](https://example.com)')
  })

  it('offers only inline formats and value tokens in the footer', async () => {
    render('Thanks', true)
    expect(container.querySelector('[aria-label^="Text style"]')).toBeNull()
    expect(container.querySelector('[aria-label="Center"]')).toBeNull()
    expect(container.textContent).not.toContain('Complete quote pricing')
    expect(container.textContent).toContain('Customer name')
  })
})
