/**
 * The browser's local storage, or undefined where there is none: Node runs unit tests without it,
 * though the DOM's types say it is always there. Reading it can still throw where storage is
 * blocked, so callers keep their own `try`.
 */
export const storageOf = (): Storage | undefined => globalThis.localStorage
