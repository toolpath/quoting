import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { consoleLogger, failure, installLogger, log } from './log'

let stdout: MockInstance
let stderr: MockInstance

/** The JSON lines a stream was given. */
const linesOf = (stream: MockInstance): Array<Record<string, unknown>> =>
  stream.mock.calls.map(([chunk]) => JSON.parse(String(chunk)) as Record<string, unknown>)

beforeEach(() => {
  stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
  stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('consoleLogger', () => {
  it('writes each line as one JSON object on stdout', () => {
    consoleLogger().info('Quote sent', { quoteId: 'q-1' })

    expect(stdout).toHaveBeenCalledOnce()
    expect(String(stdout.mock.calls[0]?.[0])).toMatch(/\n$/)
    expect(linesOf(stdout)).toEqual([
      {
        level: 'info',
        message: 'Quote sent',
        timestamp: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
        context: { quoteId: 'q-1' },
      },
    ])
  })

  it('writes errors on stderr, where a host looks for failures', () => {
    consoleLogger().error('Storing source CAD failed')

    expect(stdout).not.toHaveBeenCalled()
    expect(linesOf(stderr)).toEqual([
      { level: 'error', message: 'Storing source CAD failed', timestamp: expect.any(String) },
    ])
  })

  it('drops lines below its level, which is info unless set', () => {
    consoleLogger({ level: 'warn' }).info('OIDC provider found')
    consoleLogger({ level: 'warn' }).warn('OIDC callback failed')

    expect(linesOf(stdout)).toEqual([expect.objectContaining({ message: 'OIDC callback failed' })])
  })

  it('never writes a secret, however deep, nor an error’s message', () => {
    consoleLogger().warn('OIDC callback failed', {
      issuer: 'https://portal.example.com',
      authorization: 'Bearer tp_secret',
      grant: { refresh_token: 'r-secret', apiKey: 'tp_secret', scope: 'openid' },
      error: new TypeError('fetch failed for customer part.step'),
    })

    expect(linesOf(stdout)[0]?.context).toEqual({
      issuer: 'https://portal.example.com',
      authorization: '[REDACTED]',
      grant: { refresh_token: '[REDACTED]', apiKey: '[REDACTED]', scope: 'openid' },
      error: { name: 'TypeError' },
    })
  })

  it.each([
    'password',
    'cookie',
    'csrf',
    'session',
    'secret',
    'token',
    'api_key',
    'client_secret',
    'access-token',
  ])('redacts a value under %s', (key) => {
    consoleLogger().info('Sensitive', { [key]: 'hidden' })

    expect(linesOf(stdout)[0]?.context).toEqual({ [key]: '[REDACTED]' })
  })

  it('writes values JSON cannot hold rather than throwing', () => {
    const loop: Record<string, unknown> = { id: 'q-1' }
    loop.self = loop

    consoleLogger().info('Odd context', { loop, bytes: 10n, at: new Date(0) })

    expect(linesOf(stdout)[0]?.context).toEqual({
      loop: { id: 'q-1', self: '[Circular]' },
      bytes: '10',
      at: '1970-01-01T00:00:00.000Z',
    })
  })
})

describe('log', () => {
  it('passes each line to the logger installed last, with exactly the arguments it was given', () => {
    const first = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
    const last = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
    installLogger(first)
    installLogger(last)

    log.info('OIDC provider found')
    log.error('Recording a workspace key failed', { workspaceId: 'o-1' })

    expect(first.info).not.toHaveBeenCalled()
    // Toolpath's own services logger writes an explicit `undefined` context as
    // `{ extra: 'undefined' }`.
    expect(last.info.mock.calls).toEqual([['OIDC provider found']])
    expect(last.error.mock.calls).toEqual([
      ['Recording a workspace key failed', { workspaceId: 'o-1' }],
    ])
  })
})

describe('failure', () => {
  it('says what failed and where, never the message', () => {
    const error = new TypeError('could not read bracket.step\nfor Acme Machining')

    const said = failure(error)

    expect(said.errorName).toBe('TypeError')
    expect(said.errorStack?.length).toBeGreaterThan(0)
    expect(said.errorStack?.every((line) => line.startsWith('at '))).toBe(true)
    expect(JSON.stringify(said)).not.toMatch(/bracket|Acme/)
  })

  it('says only the type of something thrown that is not an error', () => {
    expect(failure('timeout')).toEqual({ errorName: 'string' })
  })
})
