import { lazy, useState, type ComponentType, type FC } from 'react'

/**
 * A component fetched with its chunk, as `lazy` is, that can be fetched ahead of being shown.
 *
 * `lazy` suspends the first time it renders even when its chunk is already in, which shows the
 * Suspense fallback for a frame. Once `preload` has landed, a new instance renders the component
 * itself, with no suspending. Each instance keeps the one it began with, so one mounted before the
 * chunk landed is not remounted as it does.
 */
export const preloadable = <P extends object>(load: () => Promise<ComponentType<P>>) => {
  let loaded: ComponentType<P> | null = null
  let loading: Promise<{ default: ComponentType<P> }> | null = null
  const preload = () => {
    loading ??= load().then(
      (component) => {
        loaded = component
        return { default: component }
      },
      (error: unknown) => {
        // A chunk that failed to load is asked for again next time, rather than never: `lazy`
        // keeps its first answer, the failure too, so the next instance is handed a fresh one.
        loading = null
        Lazy = lazy(preload)
        throw error
      },
    )
    return loading
  }
  let Lazy = lazy(preload)
  const Component: FC<P> = (props) => {
    const [Shown] = useState<ComponentType<P>>(() => loaded ?? Lazy)
    return <Shown {...props} />
  }
  return { Component, preload }
}
