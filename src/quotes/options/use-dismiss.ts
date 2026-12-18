import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'

/**
 * Runs `onOutside` on a press outside `ref`, and `onEscape` on Escape, while `active`. A field
 * that handled Escape itself (`preventDefault`) keeps it.
 */
export const useDismiss = (
  ref: RefObject<HTMLElement | null>,
  active: boolean,
  handlers: { onOutside: () => void; onEscape: () => void },
) => {
  const latest = useRef(handlers)
  useLayoutEffect(() => {
    latest.current = handlers
  })
  useEffect(() => {
    if (!active) {
      return
    }
    const onPress = (event: MouseEvent) => {
      const target = event.target instanceof Node ? event.target : null
      if (ref.current && !ref.current.contains(target)) {
        latest.current.onOutside()
      }
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        latest.current.onEscape()
      }
    }
    document.addEventListener('mousedown', onPress)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onPress)
      document.removeEventListener('keydown', onKey)
    }
  }, [active, ref])
}
