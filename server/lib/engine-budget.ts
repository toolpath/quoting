import { config } from '../config'

/*
  How many requests each Toolpath key may still make: the Engine API lets a key make so many a
  minute (100, `TOOLPATH_API_RATE_LIMIT`) and refuses the rest 429 with a `Retry-After`. Marking a
  file's many bodies parts at once, with a quote open, used to ask for more than twice that in the
  first minute — analyses, plans, meshes, job looks, plan reads — and Toolpath refused most of them.

  So every request this app makes to the Engine API with a key (`engineFetch`) first takes one of
  that key's requests (`take`): at most {@link HEADROOM} of the limit in any one window, the rest
  kept back for Toolpath counting a little differently from here. One that would go past waits, in
  turn, for the oldest in the window to fall out of it. A 429 all the same pauses the key until its
  `Retry-After` has passed (`pause`), at most {@link SLOWED_WAIT_MAX_MS}: every request waiting on it
  waits for that. No request waits longer than {@link TAKE_WAIT_MAX_MS} in all: past it, it is sent
  anyway and gets Toolpath's own answer, rather than holding up whoever asked for good. Nothing is
  resent here: a caller that resends (`resendSlowed`) does so through this, paced like any other.

  Requests worth making only while the key has room — a plan's progress read, a mesh asked again, a
  size measured — ask first whether it has some to spare (`spare`) and skip the look when not, so
  they never hold up the requests a person is waiting on.

  One process's count. Two replicas serving one key would each allow it the whole budget: the
  limit holds only for a single server, or with `TOOLPATH_API_RATE_LIMIT` divided among them.
*/

/** The share of a key's limit this app uses, leaving room for Toolpath counting differently. */
export const HEADROOM = 0.9

/** How long the Engine API counts a key's requests over. */
export const WINDOW_MS = 60_000

/**
 * The longest a 429 pauses a key, and the longest wait for one a billed send sits out before trying
 * once more (`resendSlowed`): the Engine counts a key's requests over one {@link WINDOW_MS}, so a
 * longer `Retry-After` is not one window passing.
 */
export const SLOWED_WAIT_MAX_MS = WINDOW_MS

/**
 * The longest a request waits its turn in its key's budget: past it, it is sent anyway, and
 * Toolpath answers it as it will — a 429, say — rather than the request waiting on without end
 * behind a key kept busy.
 */
export const TAKE_WAIT_MAX_MS = 120_000

/** One key's requests: when each in the window was sent, who waits for one, and any pause. */
interface KeyBudget {
  sent: Array<number>
  waiting: Array<() => void>
  pausedUntil: number
  timer: ReturnType<typeof setTimeout> | null
  /** When the last request that waited `takeWaitMaxMs` was let go (`take`); 0 for none. */
  cappedAt: number
}

export interface EngineBudget {
  /**
   * Take one of the key's requests: at once where the window has one and the key is not paused,
   * else once one is free, in the order asked — or once it has waited `takeWaitMaxMs`, counted all
   * the same, those let go so spaced one each `windowMs / max`. Rejects with `signal`'s reason, giving up its turn, if it aborts first.
   */
  take: (apiKey: string, signal?: AbortSignal) => Promise<void>
  /**
   * Toolpath slowed the key down: nothing more is sent with it for `seconds`, at most
   * {@link SLOWED_WAIT_MAX_MS}.
   */
  pause: (apiKey: string, seconds: number) => void
  /**
   * Whether the key has room for a request that can wait: not paused, nobody waiting, and at least
   * `reserve` of the window's requests still free.
   */
  spare: (apiKey: string, reserve?: number) => boolean
  /** When a pause of the key ends (ms since the epoch); 0 for a key not paused. */
  pausedUntil: (apiKey: string) => number
  /** Forget every key's requests and pauses, letting any waiting go: for tests. */
  clear: () => void
}

/** A budget of `max` requests per key in any `windowMs`, none waiting past `takeWaitMaxMs`. */
/** Why the signal aborted, as an error: its reason, an `AbortError` unless another was given. */
const abortError = (signal: AbortSignal | undefined): Error => {
  const reason: unknown = signal?.reason
  return reason instanceof Error ? reason : new Error('The wait was aborted.', { cause: reason })
}

export const createEngineBudget = ({
  max,
  windowMs = WINDOW_MS,
  takeWaitMaxMs = TAKE_WAIT_MAX_MS,
}: {
  max: number
  windowMs?: number
  takeWaitMaxMs?: number
}): EngineBudget => {
  const keys = new Map<string, KeyBudget>()

  const budgetOf = (apiKey: string): KeyBudget => {
    let budget = keys.get(apiKey)
    if (!budget) {
      budget = { sent: [], waiting: [], pausedUntil: 0, timer: null, cappedAt: 0 }
      keys.set(apiKey, budget)
    }
    return budget
  }

  /** Drop the requests that have left the window. */
  const prune = (budget: KeyBudget, now: number): void => {
    while (budget.sent.length > 0 && budget.sent[0]! <= now - windowMs) {
      budget.sent.shift()
    }
  }

  /**
   * Forget every key with nothing left to count — no request in the window, nobody waiting, no
   * pause and no wake set — so a key used once is not kept for the process.
   */
  const sweep = (now: number): void => {
    for (const [apiKey, budget] of keys) {
      prune(budget, now)
      if (
        budget.sent.length === 0 &&
        budget.waiting.length === 0 &&
        budget.timer === null &&
        now >= budget.pausedUntil
      ) {
        keys.delete(apiKey)
      }
    }
  }

  /** Let waiters go while the window has room, then wake again when the next room comes. */
  const release = (apiKey: string): void => {
    const budget = keys.get(apiKey)
    if (!budget || budget.timer) {
      return
    }
    const now = Date.now()
    prune(budget, now)
    while (budget.waiting.length > 0 && now >= budget.pausedUntil && budget.sent.length < max) {
      const next = budget.waiting.shift()
      if (next === undefined) {
        break
      }
      budget.sent.push(now)
      next()
    }
    if (budget.waiting.length === 0) {
      sweep(now)
      return
    }
    const roomAt = budget.sent.length < max ? now : budget.sent[0]! + windowMs
    budget.timer = setTimeout(
      () => {
        budget.timer = null
        release(apiKey)
      },
      Math.max(roomAt, budget.pausedUntil) - now,
    )
  }

  const take = (apiKey: string, signal?: AbortSignal): Promise<void> =>
    new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(abortError(signal))
        return
      }
      const budget = budgetOf(apiKey)
      let cap: ReturnType<typeof setTimeout> | undefined
      /** Out of the queue, its turn not taken. */
      const leave = () => {
        clearTimeout(cap)
        signal?.removeEventListener('abort', abort)
        budget.waiting = budget.waiting.filter((waiter) => waiter !== go)
      }
      const abort = () => {
        leave()
        reject(abortError(signal))
      }
      const go = () => {
        clearTimeout(cap)
        signal?.removeEventListener('abort', abort)
        resolve()
      }
      signal?.addEventListener('abort', abort, { once: true })
      budget.waiting.push(go)
      release(apiKey)
      if (budget.waiting.includes(go)) {
        // Waited long enough: sent all the same, and counted, past the window's room or a pause —
        // but spaced, one each `windowMs / max`, so requests that waited together do not go
        // together, a burst Toolpath would refuse.
        const letGo = () => {
          const now = Date.now()
          const next = budget.cappedAt + windowMs / max
          if (now < next) {
            cap = setTimeout(letGo, next - now)
            return
          }
          budget.cappedAt = now
          leave()
          budget.sent.push(now)
          resolve()
        }
        cap = setTimeout(letGo, takeWaitMaxMs)
      }
    })

  const pause = (apiKey: string, seconds: number): void => {
    const budget = budgetOf(apiKey)
    const ms = Math.min(seconds * 1000, SLOWED_WAIT_MAX_MS)
    budget.pausedUntil = Math.max(budget.pausedUntil, Date.now() + ms)
    // A wake already set may come before the pause ends: it finds the key paused and sets another.
    if (budget.waiting.length === 0) {
      return
    }
    release(apiKey)
  }

  const spare = (apiKey: string, reserve = 0.25): boolean => {
    const budget = keys.get(apiKey)
    if (!budget) {
      return true
    }
    const now = Date.now()
    prune(budget, now)
    return (
      now >= budget.pausedUntil &&
      budget.waiting.length === 0 &&
      max - budget.sent.length >= reserve * max
    )
  }

  const pausedUntil = (apiKey: string): number => {
    const until = keys.get(apiKey)?.pausedUntil ?? 0
    return until > Date.now() ? until : 0
  }

  const clear = (): void => {
    for (const budget of keys.values()) {
      if (budget.timer) {
        clearTimeout(budget.timer)
      }
      for (const go of budget.waiting) {
        go()
      }
    }
    keys.clear()
  }

  return { take, pause, spare, pausedUntil, clear }
}

/** This process's budget for every key: {@link HEADROOM} of `TOOLPATH_API_RATE_LIMIT` a minute. */
export const engineBudget = createEngineBudget({
  max: Math.max(1, Math.floor(config.toolpath.rateLimit * HEADROOM)),
})
