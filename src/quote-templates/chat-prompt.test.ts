import { describe, expect, it } from 'vitest'
import {
  RETIRED_TEMPLATE_BLOCKS,
  TEMPLATE_BLOCKS,
  TEMPLATE_COLORS,
  TEMPLATE_TOKENS,
  defaultTemplateConfig,
} from './catalog'
import { templateChatPrompt } from './chat-prompt'

describe('templateChatPrompt', () => {
  it('explains every supported token and section using the current unsaved draft', () => {
    const template: Parameters<typeof templateChatPrompt>[0] = {
      name: 'Custom quote',
      config: {
        ...defaultTemplateConfig(),
        subject: 'Estimate for {{customerName}}',
        body: 'Hello {{customerContact}}\n\n{{quotePricing}}',
        footer: 'Thank you',
        costCategories: ['machining', 'material'],
      },
    }
    const prompt = templateChatPrompt(template)

    const offered = TEMPLATE_BLOCKS.filter(
      (block) => !(RETIRED_TEMPLATE_BLOCKS as ReadonlyArray<string>).includes(block),
    )
    for (const token of [...TEMPLATE_TOKENS, 'logo', ...offered]) {
      expect(prompt).toContain(`{{${token}}}`)
    }
    expect(prompt).toContain('"name": "Custom quote"')
    expect(prompt).toContain('"subject": "Estimate for {{customerName}}"')
    expect(prompt).toContain('"body": "Hello {{customerContact}}\\n\\n{{quotePricing}}"')
    expect(prompt).toContain('"footer": "Thank you"')
    for (const gone of [
      ...RETIRED_TEMPLATE_BLOCKS.map((block) => `{{${block}}}`),
      'costCategories',
      'cost categor',
      'cost breakdown',
      'Other costs',
    ]) {
      expect(prompt.toLowerCase()).not.toContain(gone.toLowerCase())
    }
    expect(prompt).toContain('Put each quote section token alone on its own line in Body.')
    expect(prompt).toContain('copy-ready Subject, Body, and Footer text')
    expect(prompt).toContain('An assembly (one uploaded file of several parts) is one priced item')
  })

  it('explains the formatting marks and every color', () => {
    const prompt = templateChatPrompt({ name: 'Formatted', config: defaultTemplateConfig() })

    for (const mark of ['**bold**', '*italic*', '++underline++', '[text]{color}', ':::center']) {
      expect(prompt).toContain(mark)
    }
    expect(prompt).toContain('"= " starts a title, "== " a subtitle')
    expect(prompt).toContain('"### " a heading 3')
    expect(prompt).toContain('Links must start with https:// or mailto:')
    expect(prompt).toContain(
      `Colors: ${TEMPLATE_COLORS.join(', ')}, or six hex digits such as [text]{#ff8000}.`,
    )
    expect(prompt).toContain('such as \\* or \\#')
  })
})
