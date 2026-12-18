import { EyedropperIcon } from '@phosphor-icons/react'
import { cn, IconButton, Input, Tooltip } from '@toolpath/ui'
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type Ref,
} from 'react'
import type { TemplateHexColor } from '../quote-templates/model'
import { BarField } from './bar-field'
import { FloatingWindow } from './floating-window'
import {
  clamp,
  hexToRgb,
  hsvToHex,
  hsvToRgb,
  readChannel,
  rgbToHex,
  rgbToHsv,
  type Hsv,
  type Rgb,
} from './color'

// ---------------------------------------------------------------------------
// Screen color picking, where the browser offers it (Chrome and Edge)
// ---------------------------------------------------------------------------

type EyeDropperConstructor = new () => { open: () => Promise<{ sRGBHex: string }> }

/** The browser's EyeDropper, which the DOM's types do not name yet. */
const isEyeDropper = (value: unknown): value is EyeDropperConstructor => typeof value === 'function'

const offered: unknown = Reflect.get(globalThis, 'EyeDropper')
const EyeDropperApi = isEyeDropper(offered) ? offered : undefined

export const canPickScreenColor = EyeDropperApi !== undefined

/** A color picked from anywhere on screen; null when the browser cannot or the author cancels. */
export const pickScreenColor = async (): Promise<TemplateHexColor | null> => {
  if (!EyeDropperApi) {
    return null
  }
  try {
    const rgb = hexToRgb((await new EyeDropperApi().open()).sRGBHex)
    return rgb ? rgbToHex(rgb) : null
  } catch (_error) {
    return null
  }
}

// ---------------------------------------------------------------------------
// The square and the hue slider. The kit has no two-dimensional color area or
// rainbow track, so these are custom sliders with pointer and arrow-key control.
// ---------------------------------------------------------------------------

/** Pointer handlers reporting where in the element a press or drag is, as 0–1 fractions. */
const dragHandlers = (onMove: (x: number, y: number) => void) => {
  const report = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    onMove(
      clamp((event.clientX - box.left) / box.width, 0, 1),
      clamp((event.clientY - box.top) / box.height, 0, 1),
    )
  }
  return {
    onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
      event.preventDefault()
      event.currentTarget.setPointerCapture(event.pointerId)
      event.currentTarget.focus()
      report(event)
    },
    onPointerMove: (event: PointerEvent<HTMLDivElement>) => {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        report(event)
      }
    },
  }
}

/** The arrow key's direction, a tenth of the way with Shift and a hundredth without. */
const arrowStep = (event: KeyboardEvent): { x: number; y: number } | null => {
  const direction = {
    ArrowLeft: { x: -1, y: 0 },
    ArrowRight: { x: 1, y: 0 },
    ArrowUp: { x: 0, y: -1 },
    ArrowDown: { x: 0, y: 1 },
  }[event.key]
  if (!direction) {
    return null
  }
  event.preventDefault()
  const size = event.shiftKey ? 0.1 : 0.01
  return { x: direction.x * size, y: direction.y * size }
}

/** Enter on a slider submits the dialog's form, as Enter does in its fields. */
const submitOnEnter = (event: KeyboardEvent<HTMLDivElement>) => {
  if (event.key === 'Enter') {
    event.preventDefault()
    event.currentTarget.closest('form')?.requestSubmit()
  }
}

const Thumb = ({ style }: { style: CSSProperties }) => (
  <span
    aria-hidden
    className="pointer-events-none absolute size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow"
    style={style}
  />
)

const percent = (fraction: number) => `${Math.round(fraction * 100)}%`

const SLIDER_CLASS =
  'relative touch-none rounded outline-none focus-visible:ring-2 focus-visible:ring-blue-500'

const ColorArea = ({
  hsv,
  onChange,
  ref,
}: {
  hsv: Hsv
  onChange: (hsv: Hsv) => void
  ref?: Ref<HTMLDivElement>
}) => (
  <div
    ref={ref}
    role="slider"
    tabIndex={0}
    aria-label="Saturation and brightness"
    aria-valuemin={0}
    aria-valuemax={100}
    aria-valuenow={Math.round(hsv.s * 100)}
    aria-valuetext={`Saturation ${percent(hsv.s)}, brightness ${percent(hsv.v)}`}
    className={cn(SLIDER_CLASS, 'h-40 w-full cursor-crosshair')}
    style={{
      background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, hsl(${hsv.h} 100% 50%))`,
    }}
    {...dragHandlers((x, y) => onChange({ ...hsv, s: x, v: 1 - y }))}
    onKeyDown={(event) => {
      submitOnEnter(event)
      const step = arrowStep(event)
      if (step) {
        onChange({ ...hsv, s: clamp(hsv.s + step.x, 0, 1), v: clamp(hsv.v - step.y, 0, 1) })
      }
    }}
  >
    <Thumb style={{ left: percent(hsv.s), top: percent(1 - hsv.v), background: hsvToHex(hsv) }} />
  </div>
)

const HueSlider = ({ hsv, onChange }: { hsv: Hsv; onChange: (hsv: Hsv) => void }) => (
  <div
    role="slider"
    tabIndex={0}
    aria-label="Hue"
    aria-valuemin={0}
    aria-valuemax={360}
    aria-valuenow={Math.round(hsv.h)}
    className={cn(
      SLIDER_CLASS,
      'h-3 min-w-24 flex-1 cursor-pointer rounded-full bg-[linear-gradient(to_right,#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00)]',
    )}
    {...dragHandlers((x) => onChange({ ...hsv, h: x * 360 }))}
    onKeyDown={(event) => {
      submitOnEnter(event)
      const step = arrowStep(event)
      if (step) {
        onChange({ ...hsv, h: clamp(hsv.h + (step.x - step.y) * 360, 0, 360) })
      }
    }}
  >
    <Thumb
      style={{ left: percent(hsv.h / 360), top: '50%', background: `hsl(${hsv.h} 100% 50%)` }}
    />
  </div>
)

// ---------------------------------------------------------------------------
// The picker
// ---------------------------------------------------------------------------

type Field = 'hex' | keyof Rgb

const CHANNELS: Array<{ channel: keyof Rgb; label: string }> = [
  { channel: 'r', label: 'R' },
  { channel: 'g', label: 'G' },
  { channel: 'b', label: 'B' },
]

/**
 * A custom text color, picked like a word processor's: a square for saturation and brightness,
 * a hue slider, the screen eyedropper where the browser has one, and hex or RGB to type.
 *
 * It floats over the editor in a window the author can drag aside to see the text it colors.
 */
export const ColorPicker = ({
  id,
  initial,
  onApply,
  onClose,
}: {
  id: string
  initial: TemplateHexColor
  onApply: (color: TemplateHexColor) => void
  onClose: () => void
}) => {
  const [hsv, setHsv] = useState(() => rgbToHsv(hexToRgb(initial) ?? { r: 255, g: 0, b: 0 }))
  // The text of the field being typed in, kept as typed until it reads as a color.
  const [typing, setTyping] = useState<{ field: Field; text: string } | null>(null)
  const hex = hsvToHex(hsv)
  const rgb = hsvToRgb(hsv)
  // Focus starts in the square, so the keyboard can pick at once.
  const area = useRef<HTMLDivElement>(null)
  useEffect(() => area.current?.focus(), [])

  const showRgb = (next: Rgb) => setHsv(rgbToHsv(next, hsv.h))
  const fieldText = (field: Field) =>
    typing?.field === field ? typing.text : field === 'hex' ? hex : String(rgb[field])
  const typedRgb = (field: Field, text: string): Rgb | null => {
    if (field === 'hex') {
      return hexToRgb(text)
    }
    const value = readChannel(text)
    return value === null ? null : { ...rgb, [field]: value }
  }
  /** Whether the field being typed in holds text that is not yet a color. */
  const isUnfinished = (field: Field) =>
    typing?.field === field && typedRgb(field, typing.text) === null
  const unfinished = typing !== null && isUnfinished(typing.field)
  const onType = (field: Field, text: string) => {
    setTyping({ field, text })
    const next = typedRgb(field, text)
    if (next) {
      showRgb(next)
    }
  }
  const onSlide = (next: Hsv) => {
    setTyping(null)
    setHsv(next)
  }
  const pickFromScreen = async () => {
    const picked = await pickScreenColor()
    const pickedRgb = picked ? hexToRgb(picked) : null
    if (pickedRgb) {
      setTyping(null)
      showRgb(pickedRgb)
    }
  }
  const apply = () => {
    if (!unfinished) {
      onApply(hex)
    }
  }
  const field = (name: Field, label: string, className: string): ReactNode => (
    <BarField key={name} id={`${id}-color-${name}`} label={label}>
      <Input
        id={`${id}-color-${name}`}
        name={`color-${name}`}
        variant="secondary"
        className={className}
        inputMode={name === 'hex' ? 'text' : 'numeric'}
        value={fieldText(name)}
        invalid={isUnfinished(name)}
        onValueChange={(next) => onType(name, next ?? '')}
        onBlur={() => setTyping(null)}
      />
    </BarField>
  )

  return (
    <FloatingWindow
      title="Custom color"
      submitLabel="OK"
      submitDisabled={unfinished}
      onSubmit={apply}
      onClose={onClose}
    >
      <ColorArea ref={area} hsv={hsv} onChange={onSlide} />
      <div className="flex items-center gap-2">
        <span
          aria-hidden
          className="size-7 shrink-0 rounded-full border border-gray-100 dark:border-zinc-700"
          style={{ background: hex }}
        />
        {canPickScreenColor ? (
          <Tooltip tip="Pick a color from the screen">
            <IconButton
              type="button"
              variant="muted"
              aria-label="Pick a color from the screen"
              onClick={() => void pickFromScreen()}
            >
              <EyedropperIcon className="size-4" weight="bold" aria-hidden />
            </IconButton>
          </Tooltip>
        ) : null}
        <HueSlider hsv={hsv} onChange={onSlide} />
      </div>
      <div className="flex gap-2">
        {field('hex', 'Hex', 'w-24')}
        {CHANNELS.map(({ channel, label }) => field(channel, label, 'w-14'))}
      </div>
    </FloatingWindow>
  )
}
