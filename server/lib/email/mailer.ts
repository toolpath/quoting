/**
 * Sending mail, behind one seam.
 *
 * The app sends transactional email — a quote to a customer today, more later — and which provider
 * carries it is a deployment's choice, not something the senders should each know. So every send
 * goes through this interface: Postmark in production, a console logger in development, another
 * provider later, all without touching the code that decides what to say and to whom.
 *
 * Kept to one method taking a fully-formed message. Rendering — subject, HTML, the PDF to attach —
 * happens above this; a mailer only puts bytes on the wire, so a second provider is a second small
 * class and not a second copy of what an email contains.
 */

/** A file to attach, its content base64-encoded — the shape both providers and callers speak. */
export interface EmailAttachment {
  filename: string
  contentType: string
  /** Base64-encoded bytes. */
  content: string
  /** Matches a cid: image reference in the HTML body. */
  contentId?: string
}

export interface EmailMessage {
  to: string
  subject: string
  html: string
  /** Plain-text alternative, for clients that will not render the HTML. */
  text?: string
  /** Overrides the configured default sender; usually left unset. */
  from?: string
  replyTo?: string
  /** A provider-side label for grouping sends in its dashboard, e.g. `quote`. */
  tag?: string
  attachments?: Array<EmailAttachment>
}

export interface Mailer {
  /**
   * Whether a send reaches the recipient. A mailer that only logs says false, so nothing claims a
   * delivery that did not happen (a quote is never marked sent by one).
   */
  readonly delivers: boolean
  send: (message: EmailMessage) => Promise<void>
}

/**
 * A send that the provider refused or could not be reached for.
 *
 * Carries a message fit to show the person who pressed Send — "that address was rejected" is worth
 * repeating; a stack trace is not — so a route can turn it into an answer rather than a 500.
 */
export class EmailError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'EmailError'
  }
}
