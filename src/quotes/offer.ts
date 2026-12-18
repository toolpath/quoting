/**
 * A part's options (`docs/specs/quote-options.md`): the stored shapes, their rules, every edit the
 * quote page makes, what an option costs and what the customer is offered. The browser and the
 * server both read it from here.
 */
export * from './offer/model'
export * from './offer/guards'
export * from './offer/deliveries'
export * from './offer/parse'
export * from './offer/normalize'
export * from './offer/starting'
export * from './offer/edits'
export * from './offer/assembly'
export * from './offer/checklist'
export * from './offer/pricing'
export * from './offer/customer-lines'
