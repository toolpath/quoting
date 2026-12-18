import { useEffect, useState } from 'react'

/**
 * Seconds left until a moment.
 *
 * Rounded up, so a wait of 4.2 seconds reads as 5 and only reaches zero when it is genuinely over
 * — a countdown that shows 0 for the last four-fifths of a second looks stuck. Clamped at zero,
 * because a moment that has passed is one nobody needs a number for.
 */
export const secondsUntil = (until: number | null, now: number = Date.now()): number =>
  until === null ? 0 : Math.max(0, Math.ceil((until - now) / 1000))

/**
 * A live count of the seconds until a moment, while the page is open.
 *
 * For telling somebody how long they are waiting when the answer is a number going stale as they
 * read it. "Retry in 19 seconds" printed once is wrong a second later and useless by the time it
 * matters; the same sentence counting down is the app visibly waiting with them — and whatever
 * set the deadline is expected to act on it, so the number is a promise rather than an
 * instruction.
 *
 * Null when there is nothing to wait for, which is also how it stops: no timer runs at all.
 */
export const useCountdown = (until: number | null): number => {
  const [seconds, setSeconds] = useState(() => secondsUntil(until))
  // Another moment: counted from afresh while rendering, rather than in the effect after.
  const [countingTo, setCountingTo] = useState(until)
  if (countingTo !== until) {
    setCountingTo(until)
    setSeconds(secondsUntil(until))
  }

  useEffect(() => {
    if (until === null) {
      return
    }
    const timer = setInterval(() => {
      const left = secondsUntil(until)
      setSeconds(left)
      if (left === 0) {
        clearInterval(timer)
      }
    }, 1000)
    return () => clearInterval(timer)
  }, [until])

  return seconds
}
