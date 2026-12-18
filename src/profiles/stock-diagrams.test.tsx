import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { StockDiagrams } from './stock-diagrams'

const alts = () => [...new Set(screen.getAllByRole('img').map((img) => img.getAttribute('alt')))]

describe('StockDiagrams', () => {
  it('draws flat bar from the top and front, in light and dark', () => {
    render(<StockDiagrams mode="automaticFlatBar" />)
    expect(screen.getAllByRole('img')).toHaveLength(4)
    expect(alts()).toEqual([
      expect.stringMatching(/^Top view/),
      expect.stringMatching(/^Front view/),
    ])
  })

  it('draws round stock from the front and side', () => {
    render(<StockDiagrams mode="automaticRoundStock" />)
    expect(alts()).toEqual([
      expect.stringMatching(/radial oversize/),
      expect.stringMatching(/^Side view/),
    ])
  })
})
