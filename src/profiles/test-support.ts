import {
  ApiError,
  type DfmRuleSetSummary,
  type ExplicitToolLibrarySummary,
  type ImplicitToolLibrarySummary,
  type MachineProfileSummary,
  type MaterialSummary,
  type UsingProcess,
} from '../api'
import { defaultLibrarySettings } from '../common/implicit-tool-libraries'
import type { ToolCrib } from '@toolpath/quoting/inputs'
import type { PartProfileStates } from './part-inputs-fields'
import type { PartProfiles } from './part-inputs'
import type { ProfilesState } from './use-profiles'

/*
  The workspace's profiles as the part-input tests use them: a material per ISO class, a machine,
  and tool libraries named for what they are meant for. Test-only; nothing at runtime imports this.
*/

export const material = (id: string, family: string, name = id): MaterialSummary => ({
  id,
  name,
  family,
  pricePerKg: 5,
  density: 2700,
  units: 'mm',
})

export const machine = (
  id: string,
  name = id,
  processes: MachineProfileSummary['processes'] = ['3axis', '3+2'],
  maxTiltDeg: number | null = processes.includes('3+2') ? 90 : null,
): MachineProfileSummary => ({
  id,
  name,
  maxRpm: 12000,
  toolChangeSeconds: 5,
  processes,
  maxTiltDeg,
})

export const library = (
  id: string,
  materialFamilies: Array<string>,
  isFallback = false,
): ImplicitToolLibrarySummary => ({
  id,
  name: id,
  isFallback,
  materialFamilies,
  materialSettings: {},
  settings: defaultLibrarySettings('in'),
})

/** The id of version `number` of an uploaded library made by {@link fusionLibrary}. */
export const versionId = (library: string, number = 1): string => `${library}@v${number}`

/**
 * An uploaded library named by its id, at `latest` versions, each of `toolCount` tools; deleted
 * where said.
 */
export const fusionLibrary = (
  id: string,
  toolCount = 12,
  { latest = 1, deleted = false }: { latest?: number; deleted?: boolean } = {},
): ExplicitToolLibrarySummary => ({
  id,
  name: id,
  deleted,
  latest: {
    id: versionId(id, latest),
    number: latest,
    filename: `${id}.json`,
    sizeBytes: 1000,
    toolCount,
    createdAt: '2026-11-04T00:00:00.000Z',
  },
  versions: Array.from({ length: latest }, (_, index) => ({
    id: versionId(id, index + 1),
    number: index + 1,
    toolCount,
  })),
})

/** A crib entry naming version `number` of an uploaded library. */
export const explicit = (library: string, number = 1) => ({
  kind: 'explicit' as const,
  id: versionId(library, number),
})

/** A crib of implicit libraries, in priority order. */
export const crib = (...ids: Array<string>): ToolCrib =>
  ids.map((id) => ({ kind: 'implicit' as const, id }))

/** One kind of profile, loaded. */
export const loaded = <Summary>(profiles: Array<Summary>): ProfilesState<Summary> => ({
  profiles,
  loading: false,
  error: null,
  reload: () => {},
})

/** Every kind loaded, as a dialog holds them once its lists arrive. */
export const loadedStates = ({
  materials,
  machines,
  libraries,
  ruleSets = [],
  explicitLibraries = [],
}: PartProfiles & {
  ruleSets?: Array<DfmRuleSetSummary>
  explicitLibraries?: Array<ExplicitToolLibrarySummary>
}): PartProfileStates => ({
  materials: loaded([...materials]),
  machines: loaded([...machines]),
  libraries: loaded([...libraries]),
  explicitLibraries: loaded(explicitLibraries),
  ruleSets: loaded(ruleSets),
})

/** The process a delete's refusal names in these tests: the workspace's default. */
export const USING_PROCESS: UsingProcess = { id: 'p1', name: '3-axis aluminium', isDefault: true }

/** A delete refused because processes use the setting (409 `used_by_processes`). */
export const usedByProcesses = (processes: Array<UsingProcess> = [USING_PROCESS]): ApiError =>
  new ApiError('Processes use it.', 409, { error: 'used_by_processes', processes })

// The helpers that drive the page live where development dependencies may be imported.
export { confirmDeleteThenProcesses } from './dialog-test-support'
