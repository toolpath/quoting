/*
  The libraries Vite bundles exactly one copy of. Quoting's own packages (@toolpath/ui,
  @toolpath/viewer) bring these as peers, and two copies split what must be shared: React and React
  Router state, R3F's Canvas context, three's classes, base-ui's context. A second React fails only
  at runtime ("Invalid hook call"), never at build, so add a peer here when a package brings one.

  Used by `vite.config.ts`, and by both projects in `vitest.config.ts`, which does not read that
  file.
*/
export const dedupe = [
  'react',
  'react-dom',
  'react-router',
  '@react-three/fiber',
  '@react-three/drei',
  'three',
  '@base-ui/react',
]
