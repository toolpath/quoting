import { EmailError, type EmailMessage, type Mailer } from './mailer'

/** Postmark's single-message endpoint. */
const POSTMARK_URL = 'https://api.postmarkapp.com/email'

/**
 * A {@link Mailer} that sends through Postmark's HTTP API.
 *
 * A raw `fetch` rather than Postmark's SDK, the same way `engine.ts` calls Toolpath directly: the
 * request is one JSON POST with a token header, and a dependency to build it would be a dependency
 * to keep. The field names are Postmark's (`HtmlBody`, `Attachments[].Content`), mapped from the
 * provider-neutral {@link EmailMessage} here so nothing above this file speaks Postmark.
 */
export class PostmarkMailer implements Mailer {
  readonly delivers = true
  private readonly serverToken: string
  private readonly defaultFrom: string

  constructor(serverToken: string, defaultFrom: string) {
    this.serverToken = serverToken
    this.defaultFrom = defaultFrom
  }

  async send(message: EmailMessage): Promise<void> {
    let response: Response
    try {
      response = await fetch(POSTMARK_URL, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          'x-postmark-server-token': this.serverToken,
        },
        body: JSON.stringify({
          From: message.from ?? this.defaultFrom,
          To: message.to,
          Subject: message.subject,
          HtmlBody: message.html,
          TextBody: message.text,
          ReplyTo: message.replyTo,
          Tag: message.tag,
          // Transactional mail rides the default stream; the bulk stream is for broadcasts.
          MessageStream: 'outbound',
          Attachments: message.attachments?.map((attachment) => ({
            Name: attachment.filename,
            Content: attachment.content,
            ContentType: attachment.contentType,
            ...(attachment.contentId ? { ContentID: attachment.contentId } : {}),
          })),
        }),
      })
    } catch (error) {
      throw new EmailError('Could not reach the email service. Try again in a moment.', {
        cause: error,
      })
    }

    if (!response.ok) {
      // Postmark answers a failure as `{ ErrorCode, Message }`; its Message is the sentence to
      // repeat (e.g. an unverified sender, or a recipient it will not deliver to).
      const body: unknown = await response.json().catch(() => null)
      const detail =
        typeof body === 'object' &&
        body !== null &&
        'Message' in body &&
        typeof body.Message === 'string'
          ? body.Message
          : null
      throw new EmailError(detail ?? `The email service refused the message (${response.status}).`)
    }
  }
}
