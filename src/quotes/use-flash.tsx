import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { FLASH_MS, FlashChip, type Flash } from '../common/flash-chip'

/**
 * A refusal with nothing to offer, said for a moment where the pointer was (`FlashChip`): a card
 * dropped where it cannot go, a file that is not CAD. `say` takes the words and the pointer's
 * place in the window, or none to say them near the bottom; `chip` is drawn once, anywhere.
 */
export const useFlash = (): {
  chip: ReactNode
  say: (text: string, at?: Flash['at']) => void
} => {
  const [flash, setFlash] = useState<Flash | null>(null)
  const count = useRef(0)
  useEffect(() => {
    if (!flash) {
      return
    }
    const timer = setTimeout(() => setFlash(null), FLASH_MS)
    return () => clearTimeout(timer)
  }, [flash])
  const say = useCallback((text: string, at: Flash['at'] = null) => {
    count.current += 1
    setFlash({ text, at, key: count.current })
  }, [])
  return { chip: flash ? <FlashChip key={flash.key} flash={flash} /> : null, say }
}
