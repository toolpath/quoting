import type { TemplateHexColor } from '../quote-templates/model'

/** Red, green and blue, each 0–255. */
export interface Rgb {
  r: number
  g: number
  b: number
}

/** Hue in degrees (0–360), saturation and brightness (0–1): the picker's square and slider. */
export interface Hsv {
  h: number
  s: number
  v: number
}

const HEX = /^#?([0-9a-f]{6})$/i

export const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value))

/** Six hex digits, with or without `#`, as RGB; null for anything else. */
export const hexToRgb = (hex: string): Rgb | null => {
  const digits = HEX.exec(hex.trim())?.[1]
  if (!digits) {
    return null
  }
  const channel = (at: number) => Number.parseInt(digits.slice(at, at + 2), 16)
  return { r: channel(0), g: channel(2), b: channel(4) }
}

export const rgbToHex = ({ r, g, b }: Rgb): TemplateHexColor =>
  `#${[r, g, b]
    .map((channel) => clamp(Math.round(channel), 0, 255).toString(16).padStart(2, '0'))
    .join('')}`

/** RGB as HSV. A gray has no hue of its own, so it keeps `hue`, the one the picker last showed. */
export const rgbToHsv = ({ r, g, b }: Rgb, hue = 0): Hsv => {
  const [red, green, blue] = [r / 255, g / 255, b / 255]
  const max = Math.max(red, green, blue)
  const spread = max - Math.min(red, green, blue)
  const s = max === 0 ? 0 : spread / max
  if (spread === 0) {
    return { h: hue, s, v: max }
  }
  const sector =
    max === red
      ? (green - blue) / spread + (green < blue ? 6 : 0)
      : max === green
        ? (blue - red) / spread + 2
        : (red - green) / spread + 4
  return { h: sector * 60, s, v: max }
}

export const hsvToRgb = ({ h, s, v }: Hsv): Rgb => {
  const channel = (offset: number) => {
    const k = (offset + h / 60) % 6
    return Math.round((v - v * s * Math.max(0, Math.min(k, 4 - k, 1))) * 255)
  }
  return { r: channel(5), g: channel(3), b: channel(1) }
}

export const hsvToHex = (hsv: Hsv): TemplateHexColor => rgbToHex(hsvToRgb(hsv))

/** A typed channel as 0–255, or null while it is not a whole number in range. */
export const readChannel = (text: string): number | null => {
  if (!/^\d{1,3}$/.test(text.trim())) {
    return null
  }
  const value = Number(text)
  return value <= 255 ? value : null
}
