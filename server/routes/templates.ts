import type { Hono } from 'hono'
import {
  createTemplate,
  deleteTemplate,
  listTemplates,
  updateTemplate,
  validateTemplateConfig,
} from '../lib/templates'
import { body, workspaceGuard, pathId, text } from './http'
import {
  renderedSubject,
  renderQuoteEmail,
  renderQuotePdf,
  sampleQuotePresentationFor,
  type SampleQuoteScenario,
  sampleThumbnailUrls,
} from '../../src/quote-templates/server'
import type { QuoteTemplateInput } from '../../src/api'
import { templateUsesToken } from '../../src/quote-templates/model'
import { logoDataUrl, workspaceWithLogo, validLogoBytes } from '../lib/workspace-logo'

const EMAIL = /^[^\s@]+@[^\s@][^\s.@]*\.[^\s@]+$/

const inputFrom = (value: Record<string, unknown>): QuoteTemplateInput | null => {
  const name = text(value.name)
  if (!name || name.length > 100) {
    return null
  }
  const templateConfig = validateTemplateConfig(value.config)
  if (!templateConfig) {
    return null
  }
  return { name, isDefault: value.isDefault === true, config: templateConfig }
}

const templateError = (c: Parameters<Parameters<typeof workspaceGuard>[0]>[1], result: string) => {
  if (result === 'not_found') {
    return c.json({ error: result, message: 'No such template.' }, 404)
  }
  if (result === 'duplicate_name') {
    return c.json({ error: result, message: 'A template with that name already exists.' }, 409)
  }
  return c.json({ error: result, message: 'At least one template is required.' }, 409)
}

export const registerTemplates = (app: Hono): void => {
  app.get(
    '/api/templates',
    workspaceGuard(async ({ workspace }, c) =>
      c.json({ templates: await listTemplates(workspace.id) }),
    ),
  )

  app.post(
    '/api/templates/preview/:kind',
    workspaceGuard(async ({ workspace }, c) => {
      const kind = c.req.param('kind')
      if (kind !== 'email' && kind !== 'pdf') {
        return c.json(
          { error: 'invalid_template', message: 'Check the template settings and try again.' },
          400,
        )
      }
      const request = await body(c)
      const config = validateTemplateConfig(request.config)
      const scenario = request.scenario ?? 'single'
      if (!config || (scenario !== 'single' && scenario !== 'byQuantity')) {
        return c.json(
          { error: 'invalid_template', message: 'Check the template settings and try again.' },
          400,
        )
      }
      const sampleScenario: SampleQuoteScenario = scenario
      const brandedWorkspace = templateUsesToken(config, 'logo')
        ? await workspaceWithLogo(workspace.id)
        : null
      const logoUrl = brandedWorkspace ? logoDataUrl(brandedWorkspace) : undefined
      const sample = sampleQuotePresentationFor(sampleScenario)
      const model = {
        ...sample,
        sender: {
          ...sample.sender,
          name: workspace.fromName ?? sample.sender.name,
          address: workspace.fromAddress ?? sample.sender.address,
          email: workspace.senderEmail ?? sample.sender.email,
        },
      }
      c.header('Cache-Control', 'no-store')
      if (kind === 'email') {
        const rendered = await renderQuoteEmail({
          config,
          model,
          ...(logoUrl === undefined ? {} : { logoUrl }),
          thumbnailUrls: sampleThumbnailUrls,
        })
        return c.json({ html: rendered.html, subject: renderedSubject(config.subject, model) })
      }
      const pdf = await renderQuotePdf({
        config,
        model,
        ...(logoUrl === undefined ? {} : { logoDataUrl: logoUrl }),
        thumbnailUrls: sampleThumbnailUrls,
      })
      c.header('Content-Type', 'application/pdf')
      return c.body(new Uint8Array(pdf))
    }),
  )

  app.post(
    '/api/templates',
    workspaceGuard(async ({ workspace }, c) => {
      const input = inputFrom(await body(c))
      if (!input) {
        return c.json(
          { error: 'invalid_template', message: 'Check the template fields and try again.' },
          400,
        )
      }
      const result = await createTemplate(workspace.id, input)
      return typeof result === 'string' ? templateError(c, result) : c.json(result, 201)
    }),
  )

  app.patch(
    '/api/templates/:id',
    workspaceGuard(async ({ workspace }, c) => {
      const input = inputFrom(await body(c))
      if (!input) {
        return c.json(
          { error: 'invalid_template', message: 'Check the template fields and try again.' },
          400,
        )
      }
      const result = await updateTemplate(workspace.id, pathId(c), input)
      return typeof result === 'string' ? templateError(c, result) : c.json(result)
    }),
  )

  app.delete(
    '/api/templates/:id',
    workspaceGuard(async ({ workspace }, c) => {
      const result = await deleteTemplate(workspace.id, pathId(c))
      return result === true ? c.body(null, 204) : templateError(c, result)
    }),
  )

  app.get(
    '/api/templates/brand',
    workspaceGuard(({ workspace }, c) =>
      Promise.resolve(
        c.json({
          senderEmail: workspace.senderEmail,
          hasLogo: workspace.logoMime !== null,
          logoMime: workspace.logoMime,
        }),
      ),
    ),
  )

  app.put(
    '/api/templates/brand',
    workspaceGuard(async ({ workspace }, c) => {
      const value = await body(c)
      const senderEmail = text(value.senderEmail)
      if (senderEmail && !EMAIL.test(senderEmail)) {
        return c.json({ error: 'invalid_email', message: 'Enter a valid contact email.' }, 400)
      }
      workspace.senderEmail = senderEmail
      await workspace.save()
      return c.json({
        senderEmail,
        hasLogo: workspace.logoMime !== null,
        logoMime: workspace.logoMime,
      })
    }),
  )

  app.put(
    '/api/templates/brand/logo',
    workspaceGuard(async ({ workspace }, c) => {
      const form = await c.req.parseBody()
      const logo = form.logo
      if (
        !(logo instanceof File) ||
        logo.size === 0 ||
        logo.size > 2 * 1024 * 1024 ||
        !['image/png', 'image/jpeg'].includes(logo.type)
      ) {
        return c.json(
          { error: 'invalid_logo', message: 'Choose a PNG or JPEG logo no larger than 2 MB.' },
          400,
        )
      }
      const logoBytes = Buffer.from(await logo.arrayBuffer())
      if (!validLogoBytes(logo.type, logoBytes)) {
        return c.json(
          { error: 'invalid_logo', message: 'The file contents do not match a PNG or JPEG.' },
          400,
        )
      }
      workspace.logoMime = logo.type
      workspace.logoBytes = logoBytes
      await workspace.save()
      return c.json({ hasLogo: true, logoMime: logo.type })
    }),
  )

  app.delete(
    '/api/templates/brand/logo',
    workspaceGuard(async ({ workspace }, c) => {
      workspace.logoMime = null
      workspace.logoBytes = null
      await workspace.save()
      return c.body(null, 204)
    }),
  )

  app.get(
    '/api/templates/brand/logo',
    workspaceGuard(async ({ workspace }, c) => {
      const fresh = await workspaceWithLogo(workspace.id)
      if (!fresh?.logoBytes || !fresh.logoMime) {
        return c.json({ error: 'not_found', message: 'No logo is configured.' }, 404)
      }
      c.header('Content-Type', fresh.logoMime)
      c.header('Cache-Control', 'private, no-store')
      return c.body(new Uint8Array(fresh.logoBytes))
    }),
  )
}
