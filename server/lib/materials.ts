/**
 * The ISO 513 material classes, and how each maps onto a material the kernel can synthesize for.
 *
 * A material holds a class (the UI's `src/common/materials.ts` describes the set and its density and
 * price defaults); the Engine's tool synthesis takes one of three materials. This is the seam between
 * them. The kernel models three materials today, so only the three classes that map cleanly onto one
 * are offered — the UI hides the rest. The others are still listed here so the codes match, but their
 * kernel target is null: unmodelled, not folded onto a near neighbour, since quoting
 * cast iron as low-carbon steel would be a wrong answer dressed as a right one. `kernelMaterial`
 * treats a null (or unknown) class as aluminium — what a part with no material, or one whose
 * material was deleted, plans as.
 *
 * The server never ships `src/`, so the class codes are restated here rather than imported; they must
 * stay in step with `MATERIAL_CLASSES` in `src/common/materials.ts`.
 */
export const MATERIAL_CLASSES = ['P', 'M', 'K', 'N', 'S', 'H'] as const

export type MaterialClass = (typeof MATERIAL_CLASSES)[number]

/** The materials tp-kernel synthesizes feeds and speeds for — its `Material` enum, as strings. */
export type KernelMaterial = 'Aluminum' | 'LowCarbonSteel' | 'StainlessSteel'

/** The kernel material a class is quoted as, or null while the kernel cannot yet model it. */
const KERNEL_BY_CLASS: Record<MaterialClass, KernelMaterial | null> = {
  P: 'LowCarbonSteel',
  M: 'StainlessSteel',
  K: null,
  N: 'Aluminum',
  S: null,
  H: null,
}

export const isMaterialClass = (value: unknown): value is MaterialClass =>
  typeof value === 'string' && (MATERIAL_CLASSES as ReadonlyArray<string>).includes(value)

/**
 * The kernel material a class is quoted as. Falls back to aluminium for a class the kernel cannot yet
 * model, an unknown code, or none at all — a part with no material.
 */
export const kernelMaterial = (code: string | null): KernelMaterial =>
  (isMaterialClass(code) ? KERNEL_BY_CLASS[code] : null) ?? 'Aluminum'

/** Whether a code names a family the kernel models — the only families a material may machine as. */
export const isKernelFamily = (code: unknown): code is MaterialClass =>
  isMaterialClass(code) && KERNEL_BY_CLASS[code] !== null
