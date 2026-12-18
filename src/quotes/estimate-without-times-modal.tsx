import { Button } from '@toolpath/ui'
import type { FC } from 'react'
import { Modal } from '../common/modal'

/**
 * The Estimate page's quick choice before estimating a part without its machining times, when it
 * has earlier times to start from: keep that estimate, or start blank. Either way the part is
 * priced now and the times it is waiting on are set aside. (A move from Plan never asks: a part
 * moved without times has none to start from.)
 */
export const EstimateWithoutTimesModal: FC<{
  busy: boolean
  error: string | null
  onChoose: (source: 'previous' | 'blank') => void
  onClose: () => void
}> = ({ busy, error, onChoose, onClose }) => (
  <Modal title="Estimate without times" error={error} busy={busy} onClose={onClose}>
    <div className="flex flex-col gap-4">
      <p className="text-sm text-gray dark:text-zinc-300">
        Price this part now, without waiting for Toolpath’s machining times. Times that arrive later
        won’t change the estimate. Start from the last estimate, or start blank and enter machining
        time and setup costs by hand. Materials, other costs and lines you added are kept either
        way.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="success"
          disabled={busy}
          onClick={() => onChoose('previous')}
        >
          Use previous estimate
        </Button>
        <Button type="button" variant="secondary" disabled={busy} onClick={() => onChoose('blank')}>
          Start blank
        </Button>
      </div>
    </div>
  </Modal>
)
