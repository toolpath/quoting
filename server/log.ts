/**
 * The logger seam: where the server's log lines go.
 *
 * Server code logs through `log`, with a stable message and structured context. Which logger
 * stands behind it is the deployment's choice (`QuotingServerOptions.logger`); until one is
 * installed, lines go to `consoleLogger()`.
 */

export type LogContext = Record<string, unknown>

export type LogLevel = 'info' | 'warn' | 'error'

/** A logger the server can write to: one stable message, and context to search by. */
export type QuotingLogger = Record<LogLevel, (message: string, context?: LogContext) => void>

/** Keys whose values are credentials: the same rule Toolpath's own services logger applies. */
const SENSITIVE_KEY =
  /(^|_|-)(authorization|cookie|csrf|password|secret|session|token|api[-_]?key|client[-_]?secret|refresh[-_]?token|access[-_]?token)(_|-|$)/i

const MAX_DEPTH = 6

/**
 * A value JSON can hold, with nothing secret in it: credentials under a sensitive key are
 * redacted, an error keeps only its name (its message may carry customer content), and a loop or
 * a value nested too deep is named rather than followed. `ancestors` holds the objects above this
 * one, so a value shared by two branches is written twice, not taken for a loop.
 */
const safe = (value: unknown, ancestors: Array<object> = []): unknown => {
  if (value instanceof Error) {
    return { name: value.name }
  }
  if (value instanceof Date) {
    return value.toISOString()
  }
  if (typeof value === 'bigint') {
    return value.toString()
  }
  if (value === null || typeof value !== 'object') {
    return value
  }
  if (ancestors.includes(value)) {
    return '[Circular]'
  }
  if (ancestors.length >= MAX_DEPTH) {
    return '[Truncated]'
  }
  const below = [...ancestors, value]
  if (Array.isArray(value)) {
    return value.map((item) => safe(item, below))
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      SENSITIVE_KEY.test(key) ? '[REDACTED]' : safe(item, below),
    ]),
  )
}

const lineOf = (level: LogLevel, message: string, context: LogContext | undefined): string =>
  `${JSON.stringify({
    level,
    message,
    timestamp: new Date().toISOString(),
    ...(context === undefined ? {} : { context: safe(context) }),
  })}\n`

const SEVERITY: Record<LogLevel, number> = { info: 0, warn: 1, error: 2 }

/**
 * One JSON line per entry: errors on stderr, the rest on stdout. Entries below `level` (default
 * `info`) are dropped.
 */
export const consoleLogger = ({
  level: minimumLevel = 'info',
}: { level?: LogLevel } = {}): QuotingLogger => {
  const write =
    (level: LogLevel) =>
    (message: string, context?: LogContext): void => {
      if (SEVERITY[level] < SEVERITY[minimumLevel]) {
        return
      }
      const stream = level === 'error' ? process.stderr : process.stdout
      stream.write(lineOf(level, message, context))
    }
  return { info: write('info'), warn: write('warn'), error: write('error') }
}

let installed: QuotingLogger = consoleLogger()

/** Sends every later line to `logger`. One per process: the last install wins. */
export const installLogger = (logger: QuotingLogger): void => {
  installed = logger
}

/**
 * Passes a line on to the installed logger with exactly the arguments it was given, so a logger
 * that reads a missing context differently from an `undefined` one sees no difference.
 */
const forward =
  (level: LogLevel) =>
  (...line: Parameters<QuotingLogger[LogLevel]>): void => {
    installed[level](...line)
  }

/** Where server code logs: whichever logger was installed last. */
export const log: QuotingLogger = {
  info: forward('info'),
  warn: forward('warn'),
  error: forward('error'),
}

/**
 * An error's name for a log line, or the type of whatever else was thrown: never its message, which
 * may carry customer content.
 */
export const errorName = (error: unknown): string =>
  error instanceof Error ? error.name : typeof error

/** What a log line may say of a failure (`failure`): a type, so it fits `LogContext`. */
export type Failure = {
  errorName: string
  /** Where it was thrown: the stack's code lines only. */
  errorStack?: Array<string>
}

/**
 * A failure for a log line: the error's name and the code lines it was thrown through. Never its
 * message, which may carry customer content, and which a stack repeats at its head, across as many
 * lines as the message has: only the `at …` lines are kept.
 */
export const failure = (error: unknown): Failure => {
  const errorStack =
    error instanceof Error
      ? error.stack
          ?.split('\n')
          .map((line) => line.trim())
          .filter((line) => line.startsWith('at '))
      : undefined
  return errorStack !== undefined && errorStack.length > 0
    ? { errorName: errorName(error), errorStack }
    : { errorName: errorName(error) }
}
