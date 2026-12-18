/** Synchronous tests/CLI and the cooperative worker execute the same arithmetic/validation. */
export const finishWork = <T>(work: Generator<void, T>): T => {
  let step = work.next()
  while (!step.done) {
    step = work.next()
  }
  return step.value
}
export const runWork = async <T>(
  work: Generator<void, T>,
  yieldWork: () => Promise<void>,
): Promise<T> => {
  let yieldedAt = performance.now()
  let step = work.next()
  const shared = isBudgeted(yieldWork) ? yieldWork : undefined
  while (!step.done) {
    if (shared ? shared.exhausted() : performance.now() - yieldedAt >= 2) {
      await yieldWork()
      yieldedAt = performance.now()
    }
    step = work.next()
  }
  return step.value
}
export type BudgetedYield = (() => Promise<void>) & {
  exhausted: () => boolean
  scratchBytes?: number
}
/** A shared deadline set by `budgetedYield`; a plain yield function has none. */
export const isBudgeted = (yieldWork: () => Promise<void>): yieldWork is BudgetedYield =>
  'exhausted' in yieldWork && typeof yieldWork.exhausted === 'function'
/** One CPU deadline across nested helpers and successive phases, not a fresh slice per helper. */
export const budgetedYield = (
  gate: () => Promise<void>,
  milliseconds: number | (() => number) = 1,
): BudgetedYield => {
  let started = performance.now()
  const yieldWork = async () => {
    await gate()
    started = performance.now()
  }
  yieldWork.exhausted = () =>
    performance.now() - started >=
    (typeof milliseconds === 'function' ? milliseconds() : milliseconds)
  return yieldWork
}
export const yieldDue = (yieldWork: () => Promise<void>, started: number, milliseconds: number) =>
  isBudgeted(yieldWork) ? yieldWork.exhausted() : performance.now() - started >= milliseconds
export const yieldBrowser = () =>
  new Promise<void>((resolve) => {
    if (typeof requestIdleCallback === 'function') {
      requestIdleCallback(() => resolve(), { timeout: 50 })
    } else {
      setTimeout(resolve, 0)
    }
  })
/** Yield to queued worker messages without nested setTimeout's ~4 ms clamp per CPU slice. */
export const yieldTask = (): Promise<void> => {
  // scheduler.yield() boosts its continuation ahead of ordinary worker message tasks. Repeated
  // speculative continuations can therefore starve targets even though each CPU turn is short.
  return new Promise<void>((resolve) => {
    if (typeof MessageChannel === 'undefined') {
      setTimeout(resolve, 0)
      return
    }
    const channel = new MessageChannel()
    channel.port1.onmessage = () => {
      channel.port1.close()
      channel.port2.close()
      resolve()
    }
    channel.port2.postMessage(null)
  })
}
export const copyBufferAsync = (
  bytes: ArrayBufferLike,
  yieldWork: () => Promise<void>,
  offset = 0,
  length = bytes.byteLength - offset,
) => runWork(copyWork(bytes, offset, length), yieldWork)
const copyWork = function* (
  bytes: ArrayBufferLike,
  offset: number,
  length: number,
): Generator<void, ArrayBuffer> {
  const source = new Uint8Array(bytes, offset, length),
    copy = new Uint8Array(length)
  for (let at = 0; at < source.length; at += 65536) {
    copy.set(source.subarray(at, at + 65536), at)
    yield
  }
  return copy.buffer
}

/** Native large-array sorts cannot be interrupted; merge passes have bounded turns instead. */
export const sortWork = function* (
  values: Uint32Array | Float64Array,
  compare: (a: number, b: number) => number,
): Generator<void, void> {
  const scratch = values.slice()
  let source: Uint32Array | Float64Array = values,
    target: Uint32Array | Float64Array = scratch,
    visited = 0
  for (let width = 1; width < values.length; width *= 2) {
    for (let start = 0; start < values.length; start += width * 2) {
      const middle = Math.min(start + width, values.length),
        end = Math.min(start + width * 2, values.length)
      let a = start,
        b = middle
      for (let at = start; at < end; at++) {
        target[at] =
          b >= end || (a < middle && !(compare(source[a]!, source[b]!) > 0))
            ? source[a++]!
            : source[b++]!
        if (++visited % 2048 === 0) {
          yield
        }
      }
    }
    ;[source, target] = [target, source]
  }
  if (source !== values) {
    for (let at = 0; at < values.length; at += 2048) {
      values.set(source.subarray(at, at + 2048), at)
      yield
    }
  }
}
