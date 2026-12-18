import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ALWAYS_SHOWN, createAssemblyShownStore } from './assembly-shown'

/* The Assembly toggle over a stand-in `localStorage`: Node has none of its own to rely on. */

const KEY = 'toolpath.viewer.assembly'
let stored: Map<string, string>

beforeEach(() => {
  stored = new Map()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the Assembly toggle', () => {
  it('shows the assembly to somebody who never hid it', () => {
    expect(createAssemblyShownStore().get()).toBe(true)
  })

  it('keeps it hidden for somebody who left it so', () => {
    stored.set(KEY, 'hidden')
    expect(createAssemblyShownStore().get()).toBe(false)
    stored.set(KEY, 'shown')
    expect(createAssemblyShownStore().get()).toBe(true)
  })

  it('remembers each toggle, under its key', () => {
    const store = createAssemblyShownStore()
    store.toggle()
    expect(store.get()).toBe(false)
    expect(stored.get(KEY)).toBe('hidden')
    store.toggle()
    expect(store.get()).toBe(true)
    expect(stored.get(KEY)).toBe('shown')
    createAssemblyShownStore('elsewhere').toggle()
    expect(stored.get('elsewhere')).toBe('hidden')
  })

  it('still toggles where storage can be neither read nor written', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('denied')
      },
      setItem: () => {
        throw new Error('denied')
      },
    })
    const store = createAssemblyShownStore()
    expect(store.get()).toBe(true)
    store.toggle()
    expect(store.get()).toBe(false)
  })

  it('tells each listener of a toggle, until it unsubscribes', () => {
    const store = createAssemblyShownStore()
    const listener = vi.fn()
    const unsubscribe = store.subscribe(listener)
    store.toggle()
    expect(listener).toHaveBeenCalledOnce()
    unsubscribe()
    store.toggle()
    expect(listener).toHaveBeenCalledOnce()
  })

  it('stands in, always shown, where there is no assembly to hide', () => {
    const listener = vi.fn()
    ALWAYS_SHOWN.subscribe(listener)()
    ALWAYS_SHOWN.toggle()
    expect(ALWAYS_SHOWN.get()).toBe(true)
    expect(listener).not.toHaveBeenCalled()
  })
})
