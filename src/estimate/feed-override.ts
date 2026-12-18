export const FEED_OVERRIDE_MESSAGE = 'Enter a feed override from 10% to 300%.'

export const normalizeFeedOverride = (value: number | null): number | null => {
  if (value === null || !Number.isFinite(value) || value < 0.1 || value > 3) {
    return null
  }
  return Math.round(value * 1000) / 1000
}

export const parseFeedOverride = (text: string): number | null => {
  const value = text.trim().replace(/%$/, '').trim()
  if (!/^(?:\d+(?:[.,]\d*)?|[.,]\d+)$/.test(value)) {
    return null
  }
  return normalizeFeedOverride(Number(value.replace(',', '.')) / 100)
}

export const feedPercent = (fraction: number): string =>
  new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 }).format(fraction)

/** What a feed override does, as its help says it: the plan's cut times are divided by it. */
export const FEED_OVERRIDE_HELP =
  'Cut times from the plan are divided by this figure: 100% leaves them as programmed, and a higher figure shortens them. It changes machining time, and so price.'
