import { config } from '../../config'
import { ConsoleMailer } from './console-mailer'
import type { Mailer } from './mailer'
import { PostmarkMailer } from './postmark-mailer'

export type { EmailAttachment, EmailMessage, Mailer } from './mailer'
export { EmailError } from './mailer'

let mailer: Mailer | null = null

/**
 * The mailer this deployment sends through, built once from `config.email` and reused.
 *
 * Memoized like {@link getObjectStore} and {@link getDb}: the provider is stateless past its
 * configuration, and every caller wants the same one. Which concrete mailer is behind the interface
 * is decided here and nowhere else.
 */
export const getMailer = (): Mailer => {
  mailer ??=
    config.email.driver === 'postmark' && config.email.postmarkToken
      ? new PostmarkMailer(config.email.postmarkToken, config.email.from)
      : new ConsoleMailer()
  return mailer
}
