/**
 * The ISO 513 machining classes a material belongs to.
 *
 * A shop's materials each name a class — the letter groups a machinist already sorts stock by — and
 * the class does two things: it seeds a new material's density and price, and it names the
 * feeds-and-speeds chart the kernel synthesizes tools against.
 *
 * The kernel models three materials today, and a class is only offered once it maps onto one of them
 * ({@link MATERIAL_OPTIONS}). The rest of the ISO set is defined here — ready for when the kernel
 * gains them — but hidden from the picker, so a shop is never handed a material the quote would
 * silently plan as something else. `kernel` is that mapping, or null while the class is unmodelled.
 *
 * The codes here must stay in step with `MATERIAL_CLASSES` in `server/lib/materials.ts` — the split
 * is the client/server boundary (the server never ships `src/`), not a second opinion on the set.
 */
export const MATERIAL_CLASSES = ['P', 'M', 'K', 'N', 'S', 'H'] as const

export type MaterialClass = (typeof MATERIAL_CLASSES)[number]

/** The materials tp-kernel synthesizes feeds and speeds for — its `Material` enum, as strings. */
export type KernelMaterial = 'Aluminum' | 'LowCarbonSteel' | 'StainlessSteel'

export interface MaterialClassInfo {
  code: MaterialClass
  /** The ISO letter and a plain name, as the dropdown reads it. */
  label: string
  /** Kilograms per cubic metre — the canonical density stored when the class is picked. */
  density: number
  /** Price per kilogram, in the account's currency — a starting price a shop edits. */
  price: number
  /** The kernel material this class is quoted as, or null while the kernel cannot yet model it. */
  kernel: KernelMaterial | null
}

/** In ISO 513's own order (P M K N S H), so the list reads the way a machinist's chart does. */
export const ISO_MATERIALS: ReadonlyArray<MaterialClassInfo> = [
  { code: 'P', label: 'Steel (P)', density: 7850, price: 1.2, kernel: 'LowCarbonSteel' },
  { code: 'M', label: 'Stainless steel (M)', density: 8000, price: 4.5, kernel: 'StainlessSteel' },
  { code: 'K', label: 'Cast iron (K)', density: 7200, price: 1.0, kernel: null },
  {
    code: 'N',
    label: 'Aluminium & non-ferrous (N)',
    density: 2700,
    price: 6.0,
    kernel: 'Aluminum',
  },
  { code: 'S', label: 'Superalloy & titanium (S)', density: 4500, price: 30.0, kernel: null },
  { code: 'H', label: 'Hardened steel (H)', density: 7850, price: 3.0, kernel: null },
]

/** The classes the picker offers: those the kernel can quote for. The rest stay defined but hidden. */
export const MATERIAL_OPTIONS: ReadonlyArray<MaterialClassInfo> = ISO_MATERIALS.filter(
  (material) => material.kernel !== null,
)

/** Aluminium, the material a new part starts on — and one the kernel models. */
export const DEFAULT_MATERIAL_CLASS: MaterialClass = 'N'

/** By code, read with any string: one this app does not know finds nothing. */
const BY_CODE: ReadonlyMap<string, MaterialClassInfo> = new Map(
  ISO_MATERIALS.map((material) => [material.code, material]),
)

/** The class's row, or null when a code is not one this app knows. */
export const materialClassInfo = (code: string | null): MaterialClassInfo | null =>
  code ? (BY_CODE.get(code) ?? null) : null

/** A material's own figure, or its family's where it has none: zero, or not a number. */
export const typedOr = (typed: number, family: number): number =>
  typed !== 0 && !Number.isNaN(typed) ? typed : family
