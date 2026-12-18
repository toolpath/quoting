import { IsNull } from 'typeorm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_TEMPLATE_CONFIG, defaultTemplateConfig } from '../../src/quote-templates/model'
import { EstimateProfile } from '../data/entities/estimate-profile'
import { QuoteTemplate } from '../data/entities/quote-template'
import { templateForRevision, validateTemplateConfig } from './templates'

vi.mock('../data/db', () => ({ getDb: vi.fn(async () => ({})) }))

describe('validateTemplateConfig', () => {
  it('accepts the default configuration unchanged', () => {
    expect(validateTemplateConfig(DEFAULT_TEMPLATE_CONFIG)).toEqual(DEFAULT_TEMPLATE_CONFIG)
    expect(validateTemplateConfig(defaultTemplateConfig())).toEqual(defaultTemplateConfig())
  })

  it('normalizes CRLF line endings in the body', () => {
    const config = { ...DEFAULT_TEMPLATE_CONFIG, body: 'a\r\nb\rc' }
    expect(validateTemplateConfig(config)).toMatchObject({ body: 'a\nb\nc' })
  })

  it('migrates saved logo placement into body tokens', () => {
    const body = 'Opening\n\n{{quotePricing}}'
    const legacy = { ...DEFAULT_TEMPLATE_CONFIG, body }
    expect(validateTemplateConfig({ ...legacy, logoPlacement: 'none' })?.body).toBe(body)
    expect(validateTemplateConfig({ ...legacy, logoPlacement: 'header' })?.body).toBe(
      `{{logo}}\n\n${body}`,
    )
    expect(validateTemplateConfig({ ...legacy, logoPlacement: 'footer' })?.body).toBe(
      `${body}\n\n{{logo}}`,
    )
    expect(validateTemplateConfig({ ...legacy, logoPlacement: 'both' })?.body).toBe(
      `{{logo}}\n\n${body}\n\n{{logo}}`,
    )
    expect(validateTemplateConfig({ ...legacy, logoPlacement: 'sidebar' })).toBeNull()
  })

  it('allows the logo in the body but not single-line fields', () => {
    expect(
      validateTemplateConfig({ ...DEFAULT_TEMPLATE_CONFIG, body: 'Before {{logo}} after' }),
    ).not.toBeNull()
    expect(validateTemplateConfig({ ...DEFAULT_TEMPLATE_CONFIG, subject: '{{logo}}' })).toBeNull()
    expect(validateTemplateConfig({ ...DEFAULT_TEMPLATE_CONFIG, footer: '{{logo}}' })).toBeNull()
  })

  it('accepts formatting marks but refuses unsafe links and unknown colors', () => {
    const formatted = '# Hi\n\n- **[site](https://example.com)** in [red]{red}'
    expect(validateTemplateConfig({ ...DEFAULT_TEMPLATE_CONFIG, body: formatted })).not.toBeNull()
    expect(
      validateTemplateConfig({
        ...DEFAULT_TEMPLATE_CONFIG,
        footer: '**Thanks** [us](mailto:a@b.example)',
      }),
    ).not.toBeNull()
    for (const bad of ['[x](javascript:alert(1))', '[x]{pink}', ':::center\nHi']) {
      expect(validateTemplateConfig({ ...DEFAULT_TEMPLATE_CONFIG, body: bad })).toBeNull()
    }
    expect(
      validateTemplateConfig({ ...DEFAULT_TEMPLATE_CONFIG, footer: '[x](javascript:alert(1))' }),
    ).toBeNull()
  })

  it('rejects duplicate or unknown cost categories', () => {
    expect(
      validateTemplateConfig({ ...DEFAULT_TEMPLATE_CONFIG, costCategories: ['machining'] }),
    ).toMatchObject({ costCategories: ['machining'] })
    expect(
      validateTemplateConfig({
        ...DEFAULT_TEMPLATE_CONFIG,
        costCategories: ['machining', 'setup', 'setup'],
      }),
    ).toBeNull()
    expect(
      validateTemplateConfig({ ...DEFAULT_TEMPLATE_CONFIG, costCategories: ['shipping'] }),
    ).toBeNull()
  })

  it('rejects unknown or malformed tokens in the body and single-line fields', () => {
    expect(
      validateTemplateConfig({ ...DEFAULT_TEMPLATE_CONFIG, body: 'Hi {{customerNam}}!' }),
    ).toBeNull()
    expect(validateTemplateConfig({ ...DEFAULT_TEMPLATE_CONFIG, body: 'Broken {{here' })).toBeNull()
    expect(
      validateTemplateConfig({ ...DEFAULT_TEMPLATE_CONFIG, body: 'See {{items}} below.' }),
    ).toBeNull()
    expect(
      validateTemplateConfig({ ...DEFAULT_TEMPLATE_CONFIG, subject: '{{password}}' }),
    ).toBeNull()
    expect(validateTemplateConfig({ ...DEFAULT_TEMPLATE_CONFIG, footer: '{{items}}' })).toBeNull()
    expect(
      validateTemplateConfig({ ...DEFAULT_TEMPLATE_CONFIG, subject: '{{customerName foo}}' }),
    ).toBeNull()
    expect(
      validateTemplateConfig({ ...DEFAULT_TEMPLATE_CONFIG, footer: '{{customerName.foo}}' }),
    ).toBeNull()
    expect(
      validateTemplateConfig({ ...DEFAULT_TEMPLATE_CONFIG, subject: '{{{customerName}}}' }),
    ).toBeNull()
  })

  it('rejects removed and unknown settings', () => {
    expect(validateTemplateConfig({ ...DEFAULT_TEMPLATE_CONFIG, labels: {} })).toBeNull()
    expect(validateTemplateConfig({ ...DEFAULT_TEMPLATE_CONFIG, labels: null })).toBeNull()
    expect(validateTemplateConfig({ ...DEFAULT_TEMPLATE_CONFIG, preheader: 'Hidden' })).toBeNull()
    expect(validateTemplateConfig({ ...DEFAULT_TEMPLATE_CONFIG, accentColor: 'red' })).toBeNull()
    expect(
      validateTemplateConfig({
        ...DEFAULT_TEMPLATE_CONFIG,
        sections: [{ id: 'items', visible: true, label: 'Items', fields: ['name'] }],
      }),
    ).toBeNull()
  })
})

describe('templateForRevision', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  const stored = (config: unknown) => ({ config }) as QuoteTemplate
  const sentConfig = { ...DEFAULT_TEMPLATE_CONFIG, subject: 'Sent with this' }
  const defaultConfig = { ...DEFAULT_TEMPLATE_CONFIG, subject: 'The workspace default' }
  const profileConfig = { ...DEFAULT_TEMPLATE_CONFIG, subject: 'The profile’s' }
  const sentWith = (templateId: string | null, estimateProfileId: string | null = null) => ({
    templateId,
    estimateProfileId,
  })

  it('uses the template the revision was sent with, archived or not', async () => {
    const findOne = vi.spyOn(QuoteTemplate, 'findOne').mockResolvedValueOnce(stored(sentConfig))
    expect(await templateForRevision('workspace', sentWith('template'))).toEqual(sentConfig)
    expect(findOne).toHaveBeenCalledExactlyOnceWith({
      where: { id: 'template', workspaceId: 'workspace' },
      withDeleted: true,
    })
  })

  it('falls back to the workspace default when the revision was never sent', async () => {
    vi.spyOn(QuoteTemplate, 'findOne').mockResolvedValueOnce(stored(defaultConfig))
    expect(await templateForRevision('workspace', sentWith(null))).toEqual(defaultConfig)
  })

  it('falls back to the workspace default when the sent template is gone or invalid', async () => {
    vi.spyOn(QuoteTemplate, 'findOne')
      .mockResolvedValueOnce(stored({ body: 42 }))
      .mockResolvedValueOnce(stored(defaultConfig))
    expect(await templateForRevision('workspace', sentWith('template'))).toEqual(defaultConfig)
  })

  it('uses the estimate profile’s template when the revision was never sent', async () => {
    const profile = vi.spyOn(EstimateProfile, 'findOne').mockResolvedValueOnce({
      id: 'profile',
      templateId: 'profile-template',
    } as EstimateProfile)
    const findOne = vi.spyOn(QuoteTemplate, 'findOne').mockResolvedValueOnce(stored(profileConfig))
    expect(await templateForRevision('workspace', sentWith(null, 'profile'))).toEqual(profileConfig)
    // Both scoped to the workspace, and only a live template: an archived one is no longer sent.
    expect(profile).toHaveBeenCalledWith({
      where: { id: 'profile', workspaceId: 'workspace' },
      select: { id: true, templateId: true },
    })
    expect(findOne).toHaveBeenCalledWith({
      where: { id: 'profile-template', workspaceId: 'workspace', archivedAt: IsNull() },
    })
  })

  it('falls back to the workspace default when the profile’s template is archived', async () => {
    vi.spyOn(EstimateProfile, 'findOne').mockResolvedValueOnce({
      id: 'profile',
      templateId: 'archived-template',
    } as EstimateProfile)
    vi.spyOn(QuoteTemplate, 'findOne')
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(stored(defaultConfig))
    expect(await templateForRevision('workspace', sentWith(null, 'profile'))).toEqual(defaultConfig)
  })

  it('prefers the template it was sent with over the profile’s', async () => {
    const profile = vi.spyOn(EstimateProfile, 'findOne')
    vi.spyOn(QuoteTemplate, 'findOne').mockResolvedValueOnce(stored(sentConfig))
    expect(await templateForRevision('workspace', sentWith('template', 'profile'))).toEqual(
      sentConfig,
    )
    expect(profile).not.toHaveBeenCalled()
  })

  it('falls back to the workspace default when the profile names no template', async () => {
    vi.spyOn(EstimateProfile, 'findOne').mockResolvedValueOnce({
      id: 'profile',
      templateId: null,
    } as EstimateProfile)
    vi.spyOn(QuoteTemplate, 'findOne').mockResolvedValueOnce(stored(defaultConfig))
    expect(await templateForRevision('workspace', sentWith(null, 'profile'))).toEqual(defaultConfig)
  })

  it('falls back to the built-in default when the workspace has none', async () => {
    vi.spyOn(QuoteTemplate, 'findOne').mockResolvedValue(null)
    expect(await templateForRevision('workspace', sentWith('template'))).toEqual(
      defaultTemplateConfig(),
    )
  })
})
