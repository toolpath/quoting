import { ApiError, type UsingProcess } from '../api'

/**
 * A change the server may refuse until the person confirms something (`code`, a 409's `error`):
 * try it unconfirmed (`call(null)`); on that refusal, ask (`ask`, given the refusal), and send it
 * again with what they confirmed. Refused again — what needed confirming changed meanwhile — ask
 * again. Null when they said no: nothing was changed. Any other failure is thrown as it came, and
 * `ask` may throw the refusal itself where it cannot be asked about.
 */
export const withConfirmRetry = async <T, Confirmation>(
  code: string,
  call: (confirmation: Confirmation | null) => Promise<T>,
  ask: (refusal: ApiError) => Promise<Confirmation | null>,
): Promise<T | null> => {
  let confirmation: Confirmation | null = null
  for (;;) {
    try {
      return await call(confirmation)
    } catch (err) {
      if (!(err instanceof ApiError && err.body?.error === code)) {
        throw err
      }
      confirmation = await ask(err)
      if (confirmation === null) {
        return null
      }
    }
  }
}

/**
 * A change that may move a sent quote's offer (D32): where the server answers `would_unsend`, ask
 * the person, and on a yes send it again saying so.
 */
export const withUnsendRetry = <T>(
  call: (unsend: boolean) => Promise<T>,
  ask: () => Promise<boolean>,
): Promise<T | null> =>
  withConfirmRetry<T, true>(
    'would_unsend',
    (unsend) => call(unsend === true),
    async () => ((await ask()) ? true : null),
  )

const isUsingProcess = (value: unknown): value is UsingProcess => {
  const { id, name, isDefault } = (typeof value === 'object' && value !== null ? value : {}) as {
    id?: unknown
    name?: unknown
    isDefault?: unknown
  }
  return typeof id === 'string' && typeof name === 'string' && typeof isDefault === 'boolean'
}

/** The processes a 409 `used_by_processes` names: at least one, each whole, else null. */
const processesOf = (body: Record<string, unknown> | null): Array<UsingProcess> | null => {
  const processes = body?.processes
  return Array.isArray(processes) && processes.length > 0 && processes.every(isUsingProcess)
    ? processes
    : null
}

/**
 * A delete of a setting processes use: where the server answers `used_by_processes`, ask the
 * person, showing those processes, and on a yes delete it again naming the processes they saw
 * (`call(ids)`) — the server deletes them only while they are all that use it, and otherwise
 * answers with the new list, asked about in turn. A refusal that names no processes is thrown, not
 * asked about.
 */
export const withProcessesRetry = <T>(
  call: (processIds: Array<string>) => Promise<T>,
  ask: (processes: Array<UsingProcess>) => Promise<boolean>,
): Promise<T | null> =>
  withConfirmRetry<T, Array<string>>(
    'used_by_processes',
    (processIds) => call(processIds ?? []),
    async (refusal) => {
      const processes = processesOf(refusal.body)
      if (!processes) {
        throw refusal
      }
      return (await ask(processes)) ? processes.map(({ id }) => id) : null
    },
  )
