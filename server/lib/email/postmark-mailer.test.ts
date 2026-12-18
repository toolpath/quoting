import { afterEach, describe, expect, it, vi } from 'vitest'
import { EmailError } from './mailer'
import { PostmarkMailer } from './postmark-mailer'

const okResponse = () =>
  new Response(JSON.stringify({ ErrorCode: 0, Message: 'OK' }), { status: 200 })

afterEach(() => {
  vi.restoreAllMocks()
})

describe('PostmarkMailer', () => {
  it('maps a message to Postmark fields, with the token header and default sender', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(okResponse())
    const mailer = new PostmarkMailer('token-123', 'quotes@shop.example')

    await mailer.send({
      to: 'buyer@acme.example',
      subject: 'Quote Q-1',
      html: '<p>hi</p>',
      text: 'hi',
      tag: 'quote',
      attachments: [
        { filename: 'quote.pdf', contentType: 'application/pdf', content: 'BASE64' },
        {
          filename: 'part.png',
          contentType: 'image/png',
          content: 'IMAGE',
          contentId: 'cid:part@quote',
        },
      ],
    })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe('https://api.postmarkapp.com/email')
    expect(init?.headers).toHaveProperty('x-postmark-server-token', 'token-123')
    const body: unknown = JSON.parse(init?.body as string)
    expect(body).toEqual(
      expect.objectContaining({
        From: 'quotes@shop.example',
        To: 'buyer@acme.example',
        HtmlBody: '<p>hi</p>',
        MessageStream: 'outbound',
        Attachments: [
          { Name: 'quote.pdf', Content: 'BASE64', ContentType: 'application/pdf' },
          {
            Name: 'part.png',
            Content: 'IMAGE',
            ContentType: 'image/png',
            ContentID: 'cid:part@quote',
          },
        ],
      }),
    )
  })

  it('lets a message override the default sender', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(okResponse())
    await new PostmarkMailer('t', 'default@shop.example').send({
      to: 'x@y.example',
      subject: 's',
      html: 'h',
      from: 'override@shop.example',
    })
    const body: unknown = JSON.parse(fetchMock.mock.calls[0]![1]?.body as string)
    expect(body).toHaveProperty('From', 'override@shop.example')
  })

  it("raises the provider's message on a rejection", async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ ErrorCode: 300, Message: 'Invalid sender signature.' }), {
        status: 422,
      }),
    )
    await expect(
      new PostmarkMailer('t', 'from@shop.example').send({
        to: 'x@y.example',
        subject: 's',
        html: 'h',
      }),
    ).rejects.toThrow(new EmailError('Invalid sender signature.'))
  })

  it('raises a reachable-service error when the request itself fails', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('network down'))
    await expect(
      new PostmarkMailer('t', 'from@shop.example').send({
        to: 'x@y.example',
        subject: 's',
        html: 'h',
      }),
    ).rejects.toBeInstanceOf(EmailError)
  })
})
