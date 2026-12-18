import type { FC, ReactNode } from 'react'

/*
  A drawing of each feature type, beside its name in the plan, in place of one cube for all of
  them. From the DFM app in toolpath-template (`apps/dfm/app/components/feature-icons.tsx`), so the
  two read a feature the same way.

  Silhouettes rather than pictures — a bore is a circle, a wall stands up, a face lies flat, a
  T-slot is a T — so they survive being fourteen pixels wide in a long list. Drawn in
  `currentColor`, so the row decides their colour. Keyed by the Engine's feature type, so a blind
  hole is told from a through hole and a closed pocket from an open one; a type with no drawing
  of its own gets a plain ring rather than nothing.
*/

type IconProps = { className: string }

const Frame: FC<IconProps & { children: ReactNode }> = ({ className, children }) => (
  <svg
    aria-hidden
    className={`${className} shrink-0`}
    fill="none"
    stroke="currentColor"
    strokeLinecap="round"
    strokeLinejoin="round"
    strokeWidth={1.4}
    viewBox="0 0 16 16"
  >
    {children}
  </svg>
)

/* Holes. */

/** Blind: a bore with a bottom in it. */
const BlindHole: FC<IconProps> = ({ className }) => (
  <Frame className={className}>
    <circle cx="8" cy="8" r="4.5" />
    <circle cx="8" cy="8" r="1.4" fill="currentColor" stroke="none" />
  </Frame>
)

/** Through: a bore you can see daylight down. */
const ThroughHole: FC<IconProps> = ({ className }) => (
  <Frame className={className}>
    <circle cx="8" cy="8" r="4.5" />
    <circle cx="8" cy="8" r="1.6" />
  </Frame>
)

/** Filleted: the same, with the mouth broken. */
const FilletedHole: FC<IconProps> = ({ className }) => (
  <Frame className={className}>
    <circle cx="8" cy="8" r="4.5" />
    <circle cx="8" cy="8" r="2.4" opacity={0.6} />
    <circle cx="8" cy="8" r="1" fill="currentColor" stroke="none" />
  </Frame>
)

/* Cavities. */

/** Closed: walls all the way round a floor. */
const Pocket: FC<IconProps> = ({ className }) => (
  <Frame className={className}>
    <path d="M2.5 3v10h11V3" />
    <path d="M5 6.5v3.5h6V6.5" />
  </Frame>
)

/** Open: one side of it is not there. */
const OpenPocket: FC<IconProps> = ({ className }) => (
  <Frame className={className}>
    <path d="M2.5 3v10h11V3" />
    <path d="M5 6.5v3.5h6" />
  </Frame>
)

/** Through: no floor to it at all. */
const ThroughPocket: FC<IconProps> = ({ className }) => (
  <Frame className={className}>
    <path d="M2.5 3v10h11V3" />
    <path d="M5 6.5v3.5" />
    <path d="M11 6.5v3.5" />
  </Frame>
)

/** Filleted: the inside corners are radiused. */
const FilletedPocket: FC<IconProps> = ({ className }) => (
  <Frame className={className}>
    <path d="M2.5 3v10h11V3" />
    <path d="M5 6.5v1.5a2 2 0 0 0 2 2h2a2 2 0 0 0 2-2V6.5" />
  </Frame>
)

/* Standing. */

/** Something standing up, with the ground beside it. */
const Wall: FC<IconProps> = ({ className }) => (
  <Frame className={className}>
    <path d="M2 13h12" />
    <path d="M5 13V4h5v9" />
  </Frame>
)

/** A stub standing proud of the ground. */
const Boss: FC<IconProps> = ({ className }) => (
  <Frame className={className}>
    <path d="M2 13h12" />
    <path d="M5.5 13V6a2.5 2.5 0 0 1 5 0v7" />
  </Frame>
)

/** The same, with its base blended in. */
const FilletedBoss: FC<IconProps> = ({ className }) => (
  <Frame className={className}>
    <path d="M2 13h12" />
    <path d="M4 13a2 2 0 0 0 1.5-2V6a2.5 2.5 0 0 1 5 0v5a2 2 0 0 0 1.5 2" />
  </Frame>
)

/** Circular: a whole cylinder seen down its axis, a hole's ring with nothing in it. */
const CircularWall: FC<IconProps> = ({ className }) => (
  <Frame className={className}>
    <circle cx="8" cy="8" r="4.5" />
  </Frame>
)

/** Something lying flat, seen at an angle. */
const Face: FC<IconProps> = ({ className }) => (
  <Frame className={className}>
    <path d="M2 10.5 6 5h8l-4 5.5Z" />
  </Frame>
)

/** The outline of the part, cut around. */
const Profile: FC<IconProps> = ({ className }) => (
  <Frame className={className}>
    <path d="M4 2.5h6l3.5 3.5v7.5H4L2.5 12V4Z" />
  </Frame>
)

/* Bevels. */

/** A corner with its edge broken off. */
const Chamfer: FC<IconProps> = ({ className }) => (
  <Frame className={className}>
    <path d="M2.5 13.5V7l4.5-4.5h6.5" />
    <path d="M2.5 7 13.5 13.5" opacity={0.5} />
  </Frame>
)

/** A whole face at an angle to everything. */
const SlantedFace: FC<IconProps> = ({ className }) => (
  <Frame className={className}>
    <path d="M2 13h12" />
    <path d="M2.5 11 13 4" />
    <path d="M2.5 11v2" opacity={0.5} />
  </Frame>
)

/** A countersink: a cone let into a face. */
const Sink: FC<IconProps> = ({ className }) => (
  <Frame className={className}>
    <path d="M2 4h12" />
    <path d="M4.5 4 8 9.5 11.5 4" />
    <path d="M8 9.5V13" opacity={0.6} />
  </Frame>
)

/* Undercuts. */

/** A slot that reaches in under its opening. */
const Tslot: FC<IconProps> = ({ className }) => (
  <Frame className={className}>
    <path d="M2 3.5h12" />
    <path d="M6.5 3.5v3.5H3v5.5h10V7H9.5V3.5" />
  </Frame>
)

/** The same, with the inside corners radiused. */
const FilletedTslot: FC<IconProps> = ({ className }) => (
  <Frame className={className}>
    <path d="M2 3.5h12" />
    <path d="M6.5 3.5v2a1.5 1.5 0 0 1-1.5 1.5H4a1 1 0 0 0-1 1v4.5h10V8a1 1 0 0 0-1-1h-1a1.5 1.5 0 0 1-1.5-1.5v-2" />
  </Frame>
)

/** Wider at the bottom than the top, and cut with a tool that is too. */
const Dovetail: FC<IconProps> = ({ className }) => (
  <Frame className={className}>
    <path d="M2 3.5h12" />
    <path d="M6 3.5 3.5 12.5h9L10 3.5" />
  </Frame>
)

/* Surfaced. */

/** A concave blend: the inside of a corner. */
const InnerFillet: FC<IconProps> = ({ className }) => (
  <Frame className={className}>
    <path d="M3 3v10h10" />
    <path d="M13 8a5 5 0 0 0-5 5" />
  </Frame>
)

/** A convex blend: the outside of one. */
const OuterFillet: FC<IconProps> = ({ className }) => (
  <Frame className={className}>
    <path d="M3 13V3h10" />
    <path d="M3 8a5 5 0 0 1 5-5" />
  </Frame>
)

/** A shape driven at a stepover rather than a width. */
const ContourSurface: FC<IconProps> = ({ className }) => (
  <Frame className={className}>
    <path d="M2 10.5c2.5-5 4-5 6.5-1.5S12.5 12 14 6.5" />
    <path d="M2 13.5h12" opacity={0.5} />
  </Frame>
)

/** Anything without a drawing of its own. */
const Other: FC<IconProps> = ({ className }) => (
  <Frame className={className}>
    <circle cx="8" cy="8" r="3" />
  </Frame>
)

/** Each type the Engine emits, by its drawing. Exported for the test that every one has one. */
export const FEATURE_ICONS: Record<string, FC<IconProps>> = {
  blind_hole: BlindHole,
  boss: Boss,
  chamfer: Chamfer,
  circular_wall: CircularWall,
  contour_surface: ContourSurface,
  face: Face,
  filleted_blind_hole: FilletedHole,
  filleted_boss: FilletedBoss,
  filleted_open_pocket: FilletedPocket,
  filleted_pocket: FilletedPocket,
  inner_fillet: InnerFillet,
  open_pocket: OpenPocket,
  outer_fillet: OuterFillet,
  pocket: Pocket,
  profile: Profile,
  sink: Sink,
  slanted_face: SlantedFace,
  threaded_hole: ThroughHole,
  through_hole: ThroughHole,
  through_pocket: ThroughPocket,
  undercut_dovetail: Dovetail,
  undercut_filleted_tslot: FilletedTslot,
  undercut_tslot: Tslot,
  wall: Wall,
}

/** A feature's drawing, by its type: a plain ring for one unknown or not read yet. */
export const FeatureIcon: FC<{ type: string | undefined; className: string }> = ({
  type,
  className,
}) => {
  const Drawn = (type ? FEATURE_ICONS[type] : undefined) ?? Other
  return <Drawn className={className} />
}
