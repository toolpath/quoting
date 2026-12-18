import { describe, expect, it, vi } from 'vitest'
import { eventParser, readEvents, type ServerEvent } from './sse'

describe('eventParser', () => {
  it('reads named events and skips keepalive comments', () => {
    const parse = eventParser()
    expect(parse(': keepalive\n\nevent: job\ndata: {"status":"running"}\n\n')).toEqual([
      { event: 'job', data: '{"status":"running"}' },
    ])
  })

  it('completes an event split across pieces, and joins multi-line data', () => {
    const parse = eventParser()
    expect(parse('event: jo')).toEqual([])
    expect(parse('b\r\ndata: one\r\ndata: two')).toEqual([])
    expect(parse('\r\n\r\ndata: three\n\n')).toEqual([
      { event: 'job', data: 'one\ntwo' },
      { event: 'message', data: 'three' },
    ])
  })
})

describe('eventParser, however the stream is cut', () => {
  it('reads a CRLF split across pieces as one line end, not a blank line', () => {
    const parse = eventParser()
    expect(parse('event: job\r')).toEqual([])
    expect(parse('\ndata: one\r')).toEqual([])
    // Had the LF read as a blank line, `one` would be an event of its own here.
    expect(parse('\ndata: two\r')).toEqual([])
    expect(parse('\n\r')).toEqual([{ event: 'job', data: 'one\ntwo' }])
    // The LF after that CR ends nothing more.
    expect(parse('\ndata: three\n\n')).toEqual([{ event: 'message', data: 'three' }])
  })

  it('reads the blank line after a CRLF whose LF came on its own', () => {
    const parse = eventParser()
    expect(parse('data: x\r')).toEqual([])
    expect(parse('\n')).toEqual([])
    expect(parse('\n')).toEqual([{ event: 'message', data: 'x' }])
  })

  it('keeps a CR the last piece ended in across an empty piece', () => {
    const parse = eventParser()
    expect(parse('event: job\r')).toEqual([])
    expect(parse('')).toEqual([])
    expect(parse('\ndata: {"status":"running"}\n\n')).toEqual([
      { event: 'job', data: '{"status":"running"}' },
    ])
  })

  it('joins multi-line data with LFs, whatever line ends it came with', () => {
    expect(eventParser()('data: a\r\ndata: b\rdata: c\ndata:\n\n')).toEqual([
      { event: 'message', data: 'a\nb\nc\n' },
    ])
  })

  it('skips comments wherever they fall, even between an event’s lines', () => {
    const parse = eventParser()
    expect(parse(': keepalive\r\n')).toEqual([])
    expect(parse('event: job\n: keepalive\ndata: 1\n\n')).toEqual([{ event: 'job', data: '1' }])
    expect(parse(':\n\n')).toEqual([])
  })

  it('completes an event cut at every character', () => {
    const text = 'event: job\r\ndata: {"status":"running"}\r\n\r\n'
    const parse = eventParser()
    const events = [...text].flatMap((character) => parse(character))
    expect(events).toEqual([{ event: 'job', data: '{"status":"running"}' }])
  })
})

describe('readEvents', () => {
  it('cancels the reader when the signal aborts, closing the stream at its source', async () => {
    const cancel = vi.fn()
    const body = new ReadableStream<Uint8Array>({ cancel })
    const aborted = new AbortController()
    const reading = readEvents(body, () => undefined, aborted.signal)
    aborted.abort()
    await reading
    expect(cancel).toHaveBeenCalledOnce()
  })

  it('cancels at once for a signal aborted already', async () => {
    const cancel = vi.fn()
    await readEvents(
      new ReadableStream<Uint8Array>({ cancel }),
      () => undefined,
      AbortSignal.abort(),
    )
    expect(cancel).toHaveBeenCalledOnce()
  })

  it('says each piece arrived, a keepalive comment too, which is no event', async () => {
    const body = new ReadableStream<Uint8Array>({
      start: (controller) => {
        controller.enqueue(new TextEncoder().encode(': keepalive\n\n'))
        controller.enqueue(new TextEncoder().encode('event: part\ndata: 1\n\n'))
        controller.close()
      },
    })
    const events: Array<ServerEvent> = []
    const onChunk = vi.fn()
    await readEvents(body, (event) => events.push(event), undefined, onChunk)
    expect(onChunk).toHaveBeenCalledTimes(2)
    expect(events).toEqual([{ event: 'part', data: '1' }])
  })

  it('hands on every event a byte stream carries, however it was chunked', async () => {
    const bytes = new TextEncoder().encode('event: part\ndata: {"a":1}\n\nevent: part\ndata: 2\n\n')
    const body = new ReadableStream<Uint8Array>({
      start: (controller) => {
        controller.enqueue(bytes.slice(0, 7))
        controller.enqueue(bytes.slice(7, 30))
        controller.enqueue(bytes.slice(30))
        controller.close()
      },
    })
    const events: Array<ServerEvent> = []
    await readEvents(body, (event) => events.push(event))
    expect(events).toEqual([
      { event: 'part', data: '{"a":1}' },
      { event: 'part', data: '2' },
    ])
  })
})
