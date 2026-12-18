import { useState, type FC } from 'react'
import type { WonChoice } from '../api'
import { Modal } from '../common/modal'
import { OptionsPicker, type PickerSelection } from '../pay/options-picker'
import type { PaySelection } from '../pay/pay-order'
import { orderSelection } from '../pay/pay-page-view'

/**
 * Asked when a quote is marked won by hand and a line has more than one option: which the
 * customer ordered. The order reached the shop some other way, so the shop says; the answer is
 * kept with the win, as a payment keeps the customer's own, and the packing slip reads it.
 */
export const WonChoiceModal: FC<{
  choice: WonChoice
  busy: boolean
  onSubmit: (selection: PaySelection) => void
  onClose: () => void
}> = ({ choice, busy, onSubmit, onClose }) => {
  const [picked, setPicked] = useState<PickerSelection>({})
  const selection = orderSelection(choice.lines, picked)

  return (
    <Modal
      title="What did the customer order?"
      submitLabel="Mark Won"
      size="xl"
      busy={busy}
      submitDisabled={selection === null}
      onSubmit={() => {
        if (selection) {
          onSubmit(selection)
        }
      }}
      onClose={onClose}
    >
      <OptionsPicker
        lines={choice.lines}
        currency={choice.currency}
        selection={picked}
        onSelect={(lineKey, optionKey) =>
          setPicked((current) => ({ ...current, [lineKey]: optionKey }))
        }
        intro="Choose the option the customer ordered of each one. The packing slip shows it."
      />
    </Modal>
  )
}
