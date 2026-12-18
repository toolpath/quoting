import { render, screen, within } from '@testing-library/react'
import { dfmFeatures, featureProfile } from '@toolpath/dfm/model'
import { describe, expect, it } from 'vitest'
import { UnitsProvider } from '../common/units-context'
import { FeatureDetails } from './feature-details'
import '../../test/helpers/ui-matchers'

const up = { x: 0, y: 0, z: 1 }
const features = dfmFeatures([
  { featureTag: 'pocket', featureType: 'pocket', machiningDirection: up, regionIdxs: [1, 2] },
  { featureTag: 'hole', featureType: 'hole', machiningDirection: up, regionIdxs: [3] },
])

describe('FeatureDetails', () => {
  it('shows the feature’s name, the way it is machined from, the rules it breaks, and the page’s slots', () => {
    render(
      <UnitsProvider>
        <FeatureDetails
          feature={features[0]!}
          features={features}
          look={{
            label: 'Pocket 12 × 8',
            color: '#123456',
            profile: featureProfile(undefined, 'pocket'),
          }}
          sheets={{ status: 'ready', value: {} }}
          record={{ status: 'loading' }}
          rules={[{ color: 'red', text: 'Corner radius too small' }]}
          status={<span>In Folder 1</span>}
          actions={<button type="button">Zoom</button>}
        >
          <p>Pinned to Folder 1.</p>
        </FeatureDetails>
      </UnitsProvider>,
    )
    expect(screen.getByRole('heading', { name: /^Pocket 12 × 8/ })).toBeInTheDocument()
    expect(screen.getByText(/Machined from/)).toHaveTextContent('Machined from +Z')
    expect(screen.getByText('In Folder 1')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Zoom' })).toBeInTheDocument()
    expect(screen.getByText('Pinned to Folder 1.')).toBeInTheDocument()
    expect(screen.getByText('Corner radius too small')).toBeInTheDocument()
    expect(screen.getByText('Rules broken')).toBeInTheDocument()
    expect(screen.getByText('Measurements')).toBeInTheDocument()
  })

  it('stands alone with no slots: the details and nothing of the page’s', () => {
    render(
      <UnitsProvider>
        <FeatureDetails
          feature={features[1]!}
          features={features}
          look={{ label: 'Hole', color: '#123456', profile: featureProfile(undefined, 'hole') }}
          sheets={{ status: 'loading' }}
          record={{ status: 'loading' }}
          rules={[]}
        />
      </UnitsProvider>,
    )
    const heading = screen.getByRole('heading', { name: /^Hole/ })
    expect(within(heading.closest('div')!).queryByRole('button')).toBeNull()
  })
})
