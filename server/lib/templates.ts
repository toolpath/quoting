import { IsNull } from 'typeorm'
import {
  defaultTemplateConfig,
  diagnoseTemplateFooter,
  diagnoseTemplateText,
  parseTemplateBody,
  type QuoteTemplateConfig,
  TEMPLATE_COST_CATEGORIES,
} from '../../src/quote-templates/model'
import type { QuoteTemplateInput, QuoteTemplateSummary } from '../../src/api'
import { getDb, insertUnlessAny } from '../data/db'
import { EstimateProfile } from '../data/entities/estimate-profile'
import type { QuoteRevision } from '../data/entities/quote-revision'
import { QuoteTemplate } from '../data/entities/quote-template'
import { isObject } from '../../src/common/is-record'

const MAX_TEXT = 4_000
const MAX_BODY = 10_000

const validText = (value: unknown, maximum = MAX_TEXT): value is string =>
  typeof value === 'string' && value.length <= maximum

const validCostCategories = (value: unknown): value is QuoteTemplateConfig['costCategories'] =>
  Array.isArray(value) &&
  value.every((category) =>
    (TEMPLATE_COST_CATEGORIES as ReadonlyArray<unknown>).includes(category),
  ) &&
  new Set(value).size === value.length

const CONFIG_KEYS = new Set(['logoPlacement', 'body', 'costCategories', 'subject', 'footer'])
const LEGACY_LOGO_PLACEMENTS = ['none', 'header', 'footer', 'both'] as const

export const validateTemplateConfig = (value: unknown): QuoteTemplateConfig | null => {
  if (!isObject(value)) {
    return null
  }
  const input = value
  const body = typeof input.body === 'string' ? input.body.replace(/\r\n?/g, '\n') : null
  const legacyPlacement = input.logoPlacement
  if (
    Object.keys(input).some((key) => !CONFIG_KEYS.has(key)) ||
    (legacyPlacement !== undefined &&
      !LEGACY_LOGO_PLACEMENTS.some((placement) => placement === legacyPlacement)) ||
    !validCostCategories(input.costCategories) ||
    body === null ||
    body.length > MAX_BODY ||
    !validText(input.subject, 200) ||
    input.subject.includes('\r') ||
    input.subject.includes('\n') ||
    !validText(input.footer) ||
    diagnoseTemplateText(input.subject).length > 0 ||
    diagnoseTemplateFooter(input.footer).length > 0
  ) {
    return null
  }
  if (parseTemplateBody(body).diagnostics.length > 0) {
    return null
  }
  const logoBefore = legacyPlacement === 'header' || legacyPlacement === 'both'
  const logoAfter = legacyPlacement === 'footer' || legacyPlacement === 'both'
  const migratedBody = [logoBefore ? '{{logo}}' : '', body, logoAfter ? '{{logo}}' : '']
    .filter(Boolean)
    .join('\n\n')
  if (migratedBody.length > MAX_BODY) {
    return null
  }
  return {
    body: migratedBody,
    costCategories: input.costCategories,
    subject: input.subject,
    footer: input.footer,
  }
}

const storedConfig = (template: QuoteTemplate): QuoteTemplateConfig => {
  const config = validateTemplateConfig(template.config)
  if (!config) {
    throw new Error(`Stored quote template ${template.id} is invalid.`)
  }
  return config
}

export const ensureDefaultTemplates = async (workspaceId: string): Promise<void> => {
  await getDb()
  await insertUnlessAny(
    QuoteTemplate,
    { workspaceId, archivedAt: IsNull() },
    { workspaceId, name: 'Standard quote', isDefault: true, config: defaultTemplateConfig() },
  )
  // A workspace whose default was archived makes its oldest remaining template the default.
  if (await QuoteTemplate.existsBy({ workspaceId, isDefault: true, archivedAt: IsNull() })) {
    return
  }
  const oldest = await QuoteTemplate.findOne({
    select: { id: true },
    where: { workspaceId, archivedAt: IsNull() },
    order: { createdAt: 'ASC' },
  })
  if (oldest) {
    await QuoteTemplate.update({ id: oldest.id }, { isDefault: true })
  }
}

const summary = (template: QuoteTemplate): QuoteTemplateSummary => ({
  id: template.id,
  name: template.name,
  isDefault: template.isDefault,
  config: storedConfig(template),
})

export const listTemplates = async (workspaceId: string): Promise<Array<QuoteTemplateSummary>> => {
  await ensureDefaultTemplates(workspaceId)
  return (
    await QuoteTemplate.find({
      where: { workspaceId, archivedAt: IsNull() },
      order: { isDefault: 'DESC', name: 'ASC' },
    })
  ).map(summary)
}

export const findWorkspaceTemplate = async (
  workspaceId: string,
  id: string,
): Promise<QuoteTemplate | null> => {
  await getDb()
  const template = await QuoteTemplate.findOne({ where: { id, workspaceId, archivedAt: IsNull() } })
  if (template) {
    template.config = storedConfig(template)
  }
  return template
}

/** A stored template's config, or null when there is no template or its config no longer validates. */
const usableConfig = (template: QuoteTemplate | null): QuoteTemplateConfig | null =>
  template ? validateTemplateConfig(template.config) : null

/** The live template a revision's estimate profile names, or null when it names none. */
const profileTemplate = async (
  workspaceId: string,
  estimateProfileId: string | null,
): Promise<QuoteTemplate | null> => {
  if (!estimateProfileId) {
    return null
  }
  const profile = await EstimateProfile.findOne({
    where: { id: estimateProfileId, workspaceId },
    select: { id: true, templateId: true },
  })
  return profile?.templateId
    ? QuoteTemplate.findOne({
        where: { id: profile.templateId, workspaceId, archivedAt: IsNull() },
      })
    : null
}

/**
 * The template a revision is shown to its customer with, for the payment page.
 *
 * The one it was emailed with, even if it has since been archived — the customer has that email.
 * Then, for a revision never emailed, the one its estimate profile would send it with, then the
 * workspace's default, then the built-in default. Read-only, unlike {@link listTemplates}: the
 * payment page is public and must not create templates for a workspace as a side effect of being
 * opened.
 *
 * The sent template is stamped after the email goes, so a stamp that fails leaves this on the
 * profile's or the default template: the page can then look unlike the email, never charge unlike it.
 */
export const templateForRevision = async (
  workspaceId: string,
  revision: Pick<QuoteRevision, 'templateId' | 'estimateProfileId'>,
): Promise<QuoteTemplateConfig> => {
  await getDb()
  const sent = revision.templateId
    ? await QuoteTemplate.findOne({
        where: { id: revision.templateId, workspaceId },
        withDeleted: true,
      })
    : null
  const sentConfig = usableConfig(sent)
  if (sentConfig) {
    return sentConfig
  }
  const profileConfig = usableConfig(await profileTemplate(workspaceId, revision.estimateProfileId))
  if (profileConfig) {
    return profileConfig
  }
  const workspaceDefault = await QuoteTemplate.findOne({
    where: { workspaceId, isDefault: true, archivedAt: IsNull() },
  })
  return usableConfig(workspaceDefault) ?? defaultTemplateConfig()
}

export type TemplateFailure = 'not_found' | 'duplicate_name'

const duplicate = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: string }).code === '23505'

const saveTemplate = async (
  template: QuoteTemplate,
  makeDefault: boolean,
): Promise<QuoteTemplateSummary> => {
  const db = await getDb()
  return db.transaction(async (manager) => {
    if (makeDefault) {
      await manager.update(
        QuoteTemplate,
        { workspaceId: template.workspaceId, archivedAt: IsNull() },
        { isDefault: false },
      )
    }
    template.isDefault = makeDefault
    return summary(await manager.save(template))
  })
}

export const createTemplate = async (
  workspaceId: string,
  input: QuoteTemplateInput,
): Promise<QuoteTemplateSummary | TemplateFailure> => {
  await ensureDefaultTemplates(workspaceId)
  try {
    return await saveTemplate(QuoteTemplate.create({ workspaceId, ...input }), input.isDefault)
  } catch (error) {
    if (duplicate(error)) {
      return 'duplicate_name'
    }
    throw error
  }
}

export const updateTemplate = async (
  workspaceId: string,
  id: string,
  input: QuoteTemplateInput,
): Promise<QuoteTemplateSummary | TemplateFailure> => {
  const template = await findWorkspaceTemplate(workspaceId, id)
  if (!template) {
    return 'not_found'
  }
  template.name = input.name
  template.config = input.config
  try {
    return await saveTemplate(template, input.isDefault || template.isDefault)
  } catch (error) {
    if (duplicate(error)) {
      return 'duplicate_name'
    }
    throw error
  }
}

export const deleteTemplate = async (
  workspaceId: string,
  id: string,
): Promise<true | TemplateFailure | 'last_template'> => {
  const template = await findWorkspaceTemplate(workspaceId, id)
  if (!template) {
    return 'not_found'
  }
  const remaining = await QuoteTemplate.count({
    where: { workspaceId, archivedAt: IsNull() },
  })
  if (remaining <= 1) {
    return 'last_template'
  }
  const db = await getDb()
  await db.transaction(async (manager) => {
    await manager.softRemove(template)
    // An estimate profile that sent with it goes back to the workspace's default.
    await manager.update(EstimateProfile, { workspaceId, templateId: id }, { templateId: null })
    if (template.isDefault) {
      const replacement = await manager.findOne(QuoteTemplate, {
        where: { workspaceId, archivedAt: IsNull() },
        order: { name: 'ASC' },
      })
      if (replacement) {
        replacement.isDefault = true
        await manager.save(replacement)
      }
    }
  })
  return true
}
