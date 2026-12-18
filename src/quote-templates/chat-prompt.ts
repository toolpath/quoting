import { TEMPLATE_COLORS, type QuoteTemplateConfig } from './catalog'
import { TEMPLATE_TOKEN_CHOICES } from './token-autocomplete'

export const templateChatPrompt = (template: {
  name: string
  config: QuoteTemplateConfig
}): string => {
  const dataTokens = TEMPLATE_TOKEN_CHOICES.filter((choice) => choice.kind === 'value')
    .map((choice) => `- {{${choice.key}}} — ${choice.label}: ${choice.description}`)
    .join('\n')
  const { body, subject, footer } = template.config
  const sections = TEMPLATE_TOKEN_CHOICES.filter((choice) => choice.kind === 'table')
    .map((choice) => `- {{${choice.key}}} — ${choice.label}: ${choice.description}`)
    .join('\n')

  return `Help me design a quote export template for email and PDF. First ask me what layout, wording, and information I want if I have not specified it yet. Use my current draft below as a starting point. When we agree on a design, give me copy-ready Subject, Body, and Footer text in separate code blocks. The app has no custom HTML, CSS, loops, or conditional logic, so stay within the supported text fields, formatting marks, and tokens.

Template fields and rules:
- Subject accepts plain text and the data tokens listed below. Footer also accepts the inline formatting marks. Body accepts all formatting marks, {{logo}}, and the quote sections below.
- Token names are case-sensitive. Use exactly {{tokenName}} syntax. Do not invent fields or use Handlebars helpers, partials, dotted paths, arguments, or triple braces.
- Put each quote section token alone on its own line in Body. Blank lines separate paragraphs. The app renders these fields in both email and PDF.
- Inline formatting marks: **bold**, *italic*, ++underline++, [text](https://example.com) or [text](mailto:name@example.com) for a link, and [text]{color} for a color. Links must start with https:// or mailto: and cannot contain tokens. Colors: ${TEMPLATE_COLORS.join(', ')}, or six hex digits such as [text]{#ff8000}. Marks may wrap tokens, such as **{{customerName}}**.
- Line formatting marks in Body: "= " starts a title, "== " a subtitle, "# " a heading 1, "## " a heading 2, "### " a heading 3, "- " a bullet item, and "1. " a numbered item. Put a line with :::center or :::right before text and a line with ::: after it to align it; this can center {{logo}}. Quote sections cannot be inside headings, lists, or aligned text.
- Write a backslash before a mark character to show it as text, such as \\* or \\#.
- Quote section tables use the app's fixed styling, headings, and columns. I can change the surrounding text and section placement, but cannot customize fonts, sizes, table columns, or raw HTML in this editor.
- {{logo}} places the uploaded shop logo at that position in Body, if one exists.
- {{quotePricing}} is the recommended pricing section. It draws the quoted items or quantity options and displays order charges where applicable. Avoid adding other pricing sections alongside it because prices may be duplicated.
- For a custom layout, use individual sections instead. {{items}} shows the quoted items or quantity options and {{charges}} shows order charges. Quantity options are alternatives; do not add their totals together or repeat a grand total for them.
- An assembly (one uploaded file of several parts) is one priced item: single-quantity sections list its parts beneath it with their pieces, quantity options count whole assemblies, and no token is needed or available for its parts.

Available data tokens (Body, Subject, Footer, except logo which is Body only):
${dataTokens}

Available quote sections (Body only):
${sections}

Current draft (including any unsaved changes):
${JSON.stringify({ name: template.name, body, subject, footer }, null, 2)}

Please ask what I want the finished quote to look like, then help me revise this draft using only the supported fields and tokens.`
}
