import type { EmailMessage, Mailer } from './mailer'
import { log } from '../../log'

/**
 * A {@link Mailer} that logs instead of sending — the development default.
 *
 * So an empty `.env` runs the send path (rendering, the route) without a Postmark account and
 * without anything actually leaving the machine. It delivers nothing (`delivers` is false), so the
 * route never marks a quote sent for it. Logs only what kind of email
 * it was and how many attachments it had: never the address, subject, bodies or file names, which
 * are customer content, and a deployment left without Postmark settings falls back to this mailer.
 */
export class ConsoleMailer implements Mailer {
  readonly delivers = false

  send(message: EmailMessage): Promise<void> {
    log.info('Email not sent: the console mailer only logs it', {
      tag: message.tag,
      attachments: message.attachments?.length ?? 0,
    })
    return Promise.resolve()
  }
}
