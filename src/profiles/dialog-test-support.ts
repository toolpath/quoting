import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

/**
 * Confirms a setting's Delete, then waits for the second confirmation, of the processes it would
 * take with it, and gives it back for the test to read and answer.
 */
export const confirmDeleteThenProcesses = async (): Promise<HTMLElement> => {
  const first = await screen.findByRole('alertdialog')
  await userEvent.click(within(first).getByRole('button', { name: 'Delete' }))
  return waitFor(() => {
    const asked = screen
      .queryAllByRole('alertdialog')
      .find((dialog) => dialog.textContent.includes('and its processes'))
    if (!asked) {
      throw new Error('No confirmation of the processes.')
    }
    return asked
  })
}
