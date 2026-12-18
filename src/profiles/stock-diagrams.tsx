import type { FC } from 'react'
import type { AutomaticStock } from '@toolpath/quoting/inputs'
import roundFrontDark from './stock-illustrations/round-front-dark.svg'
import roundFront from './stock-illustrations/round-front.svg'
import roundSideDark from './stock-illustrations/round-side-dark.svg'
import roundSide from './stock-illustrations/round-side.svg'
import sideDark from './stock-illustrations/side-dark.svg'
import side from './stock-illustrations/side.svg'
import topDark from './stock-illustrations/top-dark.svg'
import top from './stock-illustrations/top.svg'

interface Diagram {
  light: string
  dark: string
  alt: string
  /** Width over height, so a row of views shares one height. */
  aspect: number
}

/** The Toolpath stock asset's drawings: where each oversize, increment and grip applies. */
const DIAGRAMS: Record<AutomaticStock['mode'], Array<Diagram>> = {
  automaticFlatBar: [
    {
      light: top,
      dark: topDark,
      alt: 'Top view: width and depth oversize around the part, rounded up by the width and depth increments',
      aspect: 2,
    },
    {
      light: side,
      dark: sideDark,
      alt: 'Front view: thickness oversize above the part, grip below it, rounded up by the thickness increment',
      aspect: 2,
    },
  ],
  automaticRoundStock: [
    {
      light: roundFront,
      dark: roundFrontDark,
      alt: 'Front view: radial oversize around the part',
      aspect: 201 / 224,
    },
    {
      light: roundSide,
      dark: roundSideDark,
      alt: 'Side view: grip behind the part, front oversize ahead of it, length rounded up by the length increment',
      aspect: 443 / 224,
    },
  ],
}

/** Static drawings of a stock type's settings; flat bar views stack, round stock views share a row. */
export const StockDiagrams: FC<{ mode: AutomaticStock['mode'] }> = ({ mode }) => {
  const diagrams = DIAGRAMS[mode]
  return (
    <div className={mode === 'automaticFlatBar' ? 'flex flex-col gap-2' : 'flex gap-2'}>
      {diagrams.map((diagram) => (
        <figure
          key={diagram.light}
          className="min-w-0 overflow-hidden rounded-lg border border-gray-100 dark:border-zinc-800"
          style={mode === 'automaticFlatBar' ? undefined : { flex: diagram.aspect }}
        >
          <img src={diagram.light} alt={diagram.alt} className="block w-full dark:hidden" />
          <img src={diagram.dark} alt={diagram.alt} className="hidden w-full dark:block" />
        </figure>
      ))}
    </div>
  )
}
