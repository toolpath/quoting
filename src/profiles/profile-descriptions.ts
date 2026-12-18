import type { DfmRuleSetSummary, ProcessNames, ProcessSummary } from '../api'
import {
  FAMILY_LABELS,
  enabledFamilies,
  type ImplicitToolLibrarySettings,
} from '../common/implicit-tool-libraries'

/*
  The line a profile's row reads as, for the kinds whose line other controls show too — the crib
  picker and the DFM rule set choice. A leaf: it imports no control, so those controls and the
  profile kinds that hold them can all import it.
*/

/** "Endmills in · Drills in+mm": which families an implicit library supplies, and in which systems. */
export const describeToolSettings = (settings: ImplicitToolLibrarySettings): string =>
  enabledFamilies(settings)
    .map(
      ({ family, systems }) =>
        `${FAMILY_LABELS[family]} ${systems.map((system) => (system === 'inch' ? 'in' : 'mm')).join('+')}`,
    )
    .join(' · ') || 'No families'

/** "4 rules, 1 off · 2 for certain materials": how many rules, and how many are material-specific. */
export const describeDfmRuleSet = (set: DfmRuleSetSummary): string => {
  const off = set.rules.filter((rule) => !rule.enabled).length
  const tagged = set.rules.filter((rule) => rule.materialIds.length > 0).length
  return [
    `${set.rules.length} ${set.rules.length === 1 ? 'rule' : 'rules'}${off > 0 ? `, ${off} off` : ''}`,
    tagged > 0 ? `${tagged} for certain materials` : 'All materials',
  ].join(' · ')
}

/** "Default tools + 1 Fusion library": a process's crib, its implicit libraries by name. */
const describeCrib = ({ implicitLibraries, explicitLibraries }: ProcessNames): string => {
  const implicit = implicitLibraries.join(', ')
  const fusion =
    explicitLibraries > 0
      ? `${explicitLibraries} Fusion ${explicitLibraries === 1 ? 'library' : 'libraries'}`
      : ''
  return implicit && fusion ? `${implicit} + ${fusion}` : implicit || fusion || 'No tool crib'
}

/**
 * "6061 Aluminum · Default machine · Default tools + 1 Fusion library · Flat Bar · Standard checks":
 * a process's settings by name, in the order its dialog asks for them.
 */
export const describeProcess = ({ names }: ProcessSummary): string =>
  [
    names.material ?? 'No material',
    names.machine ?? 'No machine',
    describeCrib(names),
    names.stock ?? 'No stock',
    names.dfmRuleSets.length > 0 ? names.dfmRuleSets.join(', ') : 'All rule sets',
  ].join(' · ')
