/*
  Billed sends left behind the answer or look that asked for them. A send can take minutes —
  Toolpath limits a key to so many requests a minute, and each billed send it slows down waits as
  long as it is told before trying again (`resendSlowed`) — so a request, a quote's read or its
  stream's look that waited on one would be held open past what a load balancer allows, or hold up
  every other part it looks at. Each part sent stands `sending` under its hold first, kept alive
  while the send is on its way (`part-pipeline.ts`), so nothing is lost by not waiting: the page
  follows the part on the quote's stream as it would any other.
*/

import { failure, log, type LogContext } from '../log'

/** Sends still on their way (`sendsSettled`). */
const sending = new Set<Promise<void>>()

/**
 * Run `send` behind the caller, not waited on. It should not throw; one that does is logged as
 * `failed`, with `context`, rather than left unhandled.
 */
export const sendDetached = (
  send: () => Promise<unknown>,
  failed: string,
  context: LogContext = {},
): void => {
  const sent: Promise<void> = Promise.resolve()
    .then(send)
    .then(
      () => undefined,
      (error: unknown) => {
        log.error(failed, { ...context, ...failure(error) })
      },
    )
    .finally(() => sending.delete(sent))
  sending.add(sent)
}

/**
 * Every send left behind, settled — sends begun meanwhile with them. For tests, which would
 * otherwise race the sends, and anything else that must see them through.
 */
export const sendsSettled = async (): Promise<void> => {
  while (sending.size > 0) {
    await Promise.all(sending)
  }
}
