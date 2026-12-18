import type { FC } from 'react'
import {
  dfmRuleSetApi,
  explicitToolLibraryApi,
  implicitToolLibraryApi,
  machineProfileApi,
  materialApi,
  type DfmRuleSetSummary,
  type ExplicitToolLibrarySummary,
  type ImplicitToolLibrarySummary,
  type MachineProfileSummary,
  type MaterialSummary,
} from '../api'
import { chooseMaterial, type PartDraft, type PartProfiles } from './part-inputs'
import { Note } from '../common/note'
import { ProfilePicker } from './profile-picker'
import { useProfiles, type ProfilesState } from './use-profiles'

/** The workspace's profiles a part's inputs choose from, as each loads. */
export interface PartProfileStates {
  materials: ProfilesState<MaterialSummary>
  machines: ProfilesState<MachineProfileSummary>
  libraries: ProfilesState<ImplicitToolLibrarySummary>
  /** The workspace's uploaded tool libraries, offered in a crib ahead of the implicit ones. */
  explicitLibraries: ProfilesState<ExplicitToolLibrarySummary>
  ruleSets: ProfilesState<DfmRuleSetSummary>
}

/** No list to read: the machines are read elsewhere (`usePartProfiles`' `machines`). */
const READ_ELSEWHERE = (): Promise<Array<MachineProfileSummary>> => Promise.resolve([])

/**
 * Loads the workspace's materials, machines, tool libraries and DFM rule sets, once for a dialog
 * and all its fields — the machines as `machines` has them, where a page reads them already.
 */
export const usePartProfiles = (
  machines?: ProfilesState<MachineProfileSummary>,
): PartProfileStates => {
  const own = useProfiles(machines ? READ_ELSEWHERE : machineProfileApi.list)
  return {
    materials: useProfiles(materialApi.list),
    machines: machines ?? own,
    libraries: useProfiles(implicitToolLibraryApi.list),
    explicitLibraries: useProfiles(explicitToolLibraryApi.list),
    ruleSets: useProfiles(dfmRuleSetApi.list),
  }
}

/** What the rules choose from, as loaded so far. */
export const loadedProfiles = ({
  materials,
  machines,
  libraries,
  explicitLibraries,
  ruleSets,
}: PartProfileStates): PartProfiles => ({
  materials: materials.profiles,
  machines: machines.profiles,
  libraries: libraries.profiles,
  explicitLibraries: explicitLibraries.profiles,
  ruleSets: ruleSets.profiles,
})

/** Whether every list a process is checked against has loaded, so the default can be put. */
export const profilesLoaded = (profiles: PartProfileStates): boolean =>
  [
    profiles.materials,
    profiles.machines,
    profiles.libraries,
    profiles.explicitLibraries,
    profiles.ruleSets,
  ].every((state) => !state.loading && !state.error)

/**
 * A part's material, as the Plan page's part details ask for it; its machine, workholding and tool
 * crib are each setup's. Says, with Retry, any of the part's lists that failed to load.
 *
 * The field holds nothing of its own: the dialog around it keeps the draft and fills its blanks
 * from the workspace's defaults (`fillDefaults`) as it draws it. Changing the material moves a crib
 * the dialog started along with it; one somebody chose stays (`chooseMaterial`).
 */
export const PartInputsFields: FC<{
  value: PartDraft
  profiles: PartProfileStates
  disabled: boolean
  onChange: (next: PartDraft) => void
}> = ({ value, profiles, disabled, onChange }) => {
  const { materials, machines, libraries, explicitLibraries } = profiles
  const { inputs } = value
  const material = materials.profiles.find((each) => each.id === inputs.materialId) ?? null
  const failed = [materials, machines, libraries, explicitLibraries].filter((each) => each.error)
  const error = failed[0]?.error ?? null
  const retry = () => failed.forEach((each) => each.reload())

  return (
    <>
      {error ? (
        <Note kind="failed" action={{ label: 'Retry', onClick: retry }}>
          {error}
        </Note>
      ) : null}
      <ProfilePicker
        label="Material"
        noun="material"
        profiles={materials.profiles}
        value={material}
        loading={materials.loading}
        disabled={disabled}
        onChange={(chosen) => onChange(chooseMaterial(value, chosen, loadedProfiles(profiles)))}
      />
    </>
  )
}
