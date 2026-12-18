import { expect } from 'vitest'

/*
  The handful of DOM matchers the leaf-component tests read best with — a small stand-in for
  @testing-library/jest-dom, which the project does not depend on. Import this file for its effect.
*/

interface DomMatchers<R = unknown> {
  toBeInTheDocument: () => R
  toHaveAttribute: (name: string, value?: string) => R
  toHaveClass: (...names: Array<string>) => R
  toHaveTextContent: (text: string | RegExp) => R
  toBeDisabled: () => R
  toHaveValue: (value: string) => R
}

declare module 'vitest' {
  // oxlint-disable-next-line typescript/no-empty-object-type, typescript/no-explicit-any -- an augmentation adds its members by extending, and must repeat vitest's own `Assertion<T = any>` exactly
  interface Assertion<T = any> extends DomMatchers<T> {}
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface AsymmetricMatchersContaining extends DomMatchers {}
}

const isElement = (value: unknown): value is Element => value instanceof Element

const describeEl = (el: unknown) =>
  isElement(el) ? `<${el.tagName.toLowerCase()}> "${el.textContent.slice(0, 60)}"` : String(el)

expect.extend({
  toBeInTheDocument(received: unknown) {
    const pass = isElement(received) && received.ownerDocument.contains(received)
    return {
      pass,
      message: () => `expected ${describeEl(received)} ${pass ? 'not ' : ''}to be in the document`,
    }
  },
  toHaveAttribute(received: unknown, name: string, value?: string) {
    const actual = isElement(received) ? received.getAttribute(name) : null
    const pass = actual !== null && (value === undefined || actual === value)
    return {
      pass,
      message: () =>
        `expected ${describeEl(received)} ${pass ? 'not ' : ''}to have ${name}${
          value === undefined ? '' : `="${value}"`
        }, it has ${actual === null ? 'none' : `"${actual}"`}`,
    }
  },
  toHaveClass(received: unknown, ...names: Array<string>) {
    const pass = isElement(received) && names.every((name) => received.classList.contains(name))
    return {
      pass,
      message: () =>
        `expected ${describeEl(received)} ${pass ? 'not ' : ''}to have class ${names.join(' ')}`,
    }
  },
  toHaveTextContent(received: unknown, text: string | RegExp) {
    const actual = isElement(received) ? received.textContent.replace(/\s+/g, ' ').trim() : ''
    const pass = typeof text === 'string' ? actual.includes(text) : text.test(actual)
    return {
      pass,
      message: () => `expected text ${pass ? 'not ' : ''}to match ${String(text)}, got "${actual}"`,
    }
  },
  toBeDisabled(received: unknown) {
    const pass =
      isElement(received) &&
      (received.matches(':disabled') || received.getAttribute('aria-disabled') === 'true')
    return {
      pass,
      message: () => `expected ${describeEl(received)} ${pass ? 'not ' : ''}to be disabled`,
    }
  },
  toHaveValue(received: unknown, value: string) {
    const actual = (received as HTMLInputElement).value
    const pass = actual === value
    return {
      pass,
      message: () => `expected value ${pass ? 'not ' : ''}to be ${value}, got ${actual}`,
    }
  },
})
