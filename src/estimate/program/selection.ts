import { focusOperations, type ProgramCatalog, type ProgramFocus } from './catalog'

export interface ProgramSelection {
  focus: ProgramFocus | null
  current: string | null
  carried: ReadonlyArray<string>
  tags: ReadonlyArray<string>
}

export const emptyProgramSelection: ProgramSelection = {
  focus: null,
  current: null,
  carried: [],
  tags: [],
}

export const pickProgramFocus = (
  catalog: ProgramCatalog,
  selection: ProgramSelection,
  focus: ProgramFocus,
  eligible: (actionId: string) => boolean,
): ProgramSelection => {
  const same = selection.focus?.kind === focus.kind && selection.focus.key === focus.key
  if (focus.kind !== 'feature') {
    return same ? emptyProgramSelection : { ...emptyProgramSelection, focus }
  }
  const operations = focusOperations(catalog, focus)
  if (operations.length === 0) {
    return selection
  }
  if (!same) {
    return {
      ...emptyProgramSelection,
      focus,
      current: operations.length === 1 ? operations[0]!.sourceKey : null,
    }
  }
  const playable = operations.filter((operation) => eligible(operation.actionId))
  const position = playable.findIndex((operation) => operation.sourceKey === selection.current)
  const next = playable[(position + 1) % playable.length]
  return next ? { ...selection, current: next.sourceKey } : selection
}

export const pickProgramOperation = (
  catalog: ProgramCatalog,
  selection: ProgramSelection,
  key: string,
): ProgramSelection => {
  const focus =
    selection.focus &&
    focusOperations(catalog, selection.focus).some((operation) => operation.sourceKey === key)
      ? selection.focus
      : null
  return !focus && selection.current === key
    ? emptyProgramSelection
    : { ...emptyProgramSelection, focus, current: key }
}

export const closeProgramOperation = (
  catalog: ProgramCatalog,
  selection: ProgramSelection,
): ProgramSelection => {
  const { focus } = selection
  return focus && (focus.kind !== 'feature' || focusOperations(catalog, focus).length > 1)
    ? { ...emptyProgramSelection, focus }
    : emptyProgramSelection
}
