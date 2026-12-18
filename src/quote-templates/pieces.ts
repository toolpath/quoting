/*
  How every document words an assembly's parts: the email, the PDF and the CSV say it alike.
*/

/** How many of a part an assembly's line makes: "10 assy × 2 = 20". */
export const assemblyPieces = (assemblies: number, count: number, pieces: number): string =>
  `${assemblies} assy × ${count} = ${pieces}`

/** What one assembly takes, each part once: "Bracket ×1 · Bolt ×4". */
export const assemblyContents = (
  parts: ReadonlyArray<{ name: string; count: number }>,
  separator = ' · ',
): string => parts.map((part) => `${part.name} ×${part.count}`).join(separator)
