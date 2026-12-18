/*
  Server-sent events, read from a `fetch` body rather than an `EventSource`.

  An `EventSource` cannot send headers, and this app authenticates to its own server with a bearer
  token, so the browser reads the stream itself. The server hears Toolpath's through the SDK.
*/

/** One event: its name (`message` when the stream named none) and its data. */
export interface ServerEvent {
  event: string
  data: string
}

/**
 * A parser fed the stream's text as it arrives, in whatever pieces, handing back the events each
 * piece completes. Comments (the keepalives) and fields other than `event` and `data` are skipped.
 */
export const eventParser = (): ((chunk: string) => Array<ServerEvent>) => {
  let buffer = ''
  let event = 'message'
  let data: Array<string> = []
  /** The last piece ended in a CR, which ended its line there. */
  let afterCr = false
  return (piece) => {
    // Nothing to read: a CR the last piece ended in is still waiting on what follows it.
    if (piece === '') {
      return []
    }
    // A line ends at CRLF, LF or CR. A CR that ended the last piece ended its line, so an LF that
    // starts this one is the rest of that CRLF, not another, empty line.
    const chunk = afterCr && piece.startsWith('\n') ? piece.slice(1) : piece
    // Cleared by a piece that was only that LF: the CRLF is done, and the next LF is a line of its own.
    afterCr = chunk.endsWith('\r')
    if (chunk === '') {
      return []
    }
    buffer += chunk
    const lines = buffer.split(/\r\n|\r|\n/)
    // The last piece may be half a line; it waits for the rest.
    buffer = lines.pop() ?? ''
    const events: Array<ServerEvent> = []
    for (const line of lines) {
      if (line === '') {
        if (data.length > 0) {
          events.push({ event, data: data.join('\n') })
        }
        event = 'message'
        data = []
        continue
      }
      if (line.startsWith(':')) {
        continue
      }
      const colon = line.indexOf(':')
      const field = colon < 0 ? line : line.slice(0, colon)
      const value = colon < 0 ? '' : line.slice(colon + 1).replace(/^ /, '')
      if (field === 'event') {
        event = value
      } else if (field === 'data') {
        data.push(value)
      }
    }
    return events
  }
}

/**
 * Read a stream's events until it ends, handing each to `onEvent` as it completes. `signal` ends the
 * read: the reader is cancelled, which closes the stream at its source, rather than left to the
 * request erroring its body — not every `fetch` does. `onChunk` hears every piece that arrives,
 * keepalive comments among them, which `onEvent` never does: the stream is alive while they come.
 */
export const readEvents = async (
  body: ReadableStream<Uint8Array>,
  onEvent: (event: ServerEvent) => void,
  signal?: AbortSignal,
  onChunk?: () => void,
): Promise<void> => {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  const parse = eventParser()
  const cancel = () => {
    void reader.cancel().catch(() => undefined)
  }
  if (signal?.aborted) {
    cancel()
  }
  signal?.addEventListener('abort', cancel, { once: true })
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) {
        break
      }
      onChunk?.()
      for (const event of parse(decoder.decode(value, { stream: true }))) {
        onEvent(event)
      }
    }
  } finally {
    signal?.removeEventListener('abort', cancel)
    reader.releaseLock()
  }
}
