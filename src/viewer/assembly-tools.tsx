import type { FC, RefObject } from 'react'
import { ViewerToolbar, ViewerToolbarProvider, type ViewerHandle } from '@toolpath/viewer'
import {
  assemblyToolbarControls,
  type AssemblyToolState,
} from '../estimate/viewer-toolbar-controls'
import { TOOLBAR_CLASS, Tip, ToolbarButtons } from '../estimate/viewer-tools'

/*
  Loaded only through `lazy` in `plan/plan-shell.tsx`, never imported directly: the toolbar comes
  from `@toolpath/viewer`, which brings three.js with it.
*/

/** The assembly's Explode, as the shell holds it. */
export interface AssemblyExplodeButton {
  /** Apart, or on the way out or back. */
  pressed: boolean
  /** Fewer than two bodies drawn: nothing to pull apart. */
  disabled: boolean
  onToggle: () => void
}

/**
 * The Plan page's bar in assembly mode, where no part is planned and so no part's bar is up:
 * Explode, every drawn body pulled apart from the others; what the assembly is looked at against;
 * and the way back. Laid over the canvas where a part's bar goes.
 */
export const AssemblyTools: FC<{
  explode: AssemblyExplodeButton
  state: AssemblyToolState
  onChange: (next: AssemblyToolState) => void
  /** The viewer the camera buttons move, null until it has loaded. */
  viewerRef: RefObject<ViewerHandle | null>
}> = ({ explode, state, onChange, viewerRef }) => (
  <ViewerToolbarProvider
    controls={{
      ...assemblyToolbarControls(state, onChange, viewerRef),
      explode: { pressed: explode.pressed, disabled: explode.disabled, onClick: explode.onToggle },
    }}
  >
    <ViewerToolbar className={TOOLBAR_CLASS}>
      <ToolbarButtons>
        <Tip>
          <ViewerToolbar.ExplodeButton />
        </Tip>
        <ViewerToolbar.Divider />
        <Tip>
          <ViewerToolbar.GridButton />
        </Tip>
        <Tip>
          <ViewerToolbar.AxesButton />
        </Tip>
        <ViewerToolbar.Divider />
        {/* Fit frames the bodies where they are, apart or together. */}
        <Tip>
          <ViewerToolbar.FitButton />
        </Tip>
        <Tip>
          <ViewerToolbar.ResetButton />
        </Tip>
        <Tip>
          <ViewerToolbar.TopButton />
        </Tip>
      </ToolbarButtons>
    </ViewerToolbar>
  </ViewerToolbarProvider>
)
