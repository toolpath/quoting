import type { ImportFileOption, PartInputs } from '../api'
import {
  chooseMaterial,
  chooseProcess,
  fillDefaults,
  newDraft,
  type PartProfiles,
  type ProcessChoice,
} from '../profiles/part-inputs'

/*
  What an imported part is quoted with, read by the server as it imports the part (`planImport`)
  and by the importer as it shows it, so the two agree. Plain rules over loaded lists: no React.
*/

/**
 * A part's process, material and machine as an import's options name them: the process left out
 * for the workspace's default, null for none; the material and machine left out for the defaults.
 */
export type PartChoice = Pick<ImportFileOption, 'processId' | 'materialId' | 'machineProfileId'>

/**
 * An imported part's inputs: started from its process — the one chosen, else the workspace's
 * default (`processId` left out), or none (null) — then the material and machine chosen over it,
 * the crib following the material where the process gave none, and the blanks filled as the upload
 * dialog fills them. A process not among `processes` is named as sent, for the server to refuse.
 * The server imports a part with them, and the importer shows them.
 */
export const importInputs = (
  { materialId, machineProfileId, processId }: PartChoice,
  profiles: PartProfiles,
  processes: ReadonlyArray<ProcessChoice & { isDefault: boolean }>,
): PartInputs => {
  const process =
    processId === undefined
      ? processes.find((each) => each.isDefault)
      : processes.find((each) => each.id === processId)
  let draft = chooseProcess(newDraft(), process ?? null, profiles)
  const material = materialId
    ? profiles.materials.find((each) => each.id === materialId)
    : undefined
  if (material) {
    draft = chooseMaterial(draft, material, profiles)
  }
  const { inputs } = fillDefaults(
    {
      ...draft,
      inputs: {
        ...draft.inputs,
        ...(materialId && !material ? { materialId } : {}),
        ...(machineProfileId ? { machineProfileId } : {}),
      },
    },
    profiles,
  )
  return processId && !process ? { ...inputs, processId } : inputs
}
