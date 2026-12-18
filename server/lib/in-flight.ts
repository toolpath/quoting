/**
 * `work` in flight in this process under `key`: started once however many ask at once, each given
 * its one promise, and forgotten as it settles — fulfilled or rejected — so the next ask starts it
 * afresh. Nothing is kept past the work itself.
 */
export const coalesce = <T>(
  inFlight: Map<string, Promise<T>>,
  key: string,
  work: () => Promise<T>,
): Promise<T> => {
  const pending = inFlight.get(key)
  if (pending) {
    return pending
  }
  const started = work().finally(() => inFlight.delete(key))
  inFlight.set(key, started)
  return started
}
