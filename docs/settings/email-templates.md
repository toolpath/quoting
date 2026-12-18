# Email Templates

::: v-pre
How your quote reads when it leaves the app. One template makes both the email and the PDF, and
the customer page shows your logo when the template has one. Each
[estimate profile](estimates.md#email-template) names the template its quotes use.

A new account has one template, **Standard quote**, marked **Default**.

## Your brand kit {#brand-kit}

Under **Organization brand kit**:

| Field                      | What it changes                                                                                                                                                    |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Contact email              | Your address on quotes (`{{senderEmail}}`). Also where you are told of payments and purchase orders when [Account Settings](account.md#business) has no **Email**. |
| Upload logo / Replace logo | Your logo, a PNG or JPEG up to 2 MB. It appears wherever a template has `{{logo}}`: the PDF, the email and the customer page.                                      |

Press **Save brand** after changing the contact email. **Remove** takes the logo away.

## Make or change a template {#templates}

1. Open **Settings** → **Email Templates**.
2. Press **Template** for a new one, or click a template's name to edit it.
3. Fill in **Template name**, **Subject** (the email's subject), **Body** and **Footer text**.
4. Tick **Default template** to make it the one used where a profile names none.
5. Press **Save template**. It reads **Save template · 2 problems** and stays greyed while the
   template has mistakes; each one is listed under its field.

To delete a template, open its **⋮** menu and choose **Delete**. Profiles that used it go back to
the default template. When you delete the default, the first remaining template by name becomes
the default. The last template can't be deleted.

## Quote values {#values}

Type `{{` in the subject, body or footer to pick a value. Each fills in from the quote when it is
exported or sent.

| Value                 | Shown as         | Fills in with                                                                                                                                       |
| --------------------- | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `{{quoteReference}}`  | Quote reference  | The quote ID                                                                                                                                        |
| `{{revision}}`        | Revision         | The revision number                                                                                                                                 |
| `{{createdDate}}`     | Prepared date    | When the quote was made                                                                                                                             |
| `{{expirationDate}}`  | Valid through    | The quote's **Expires** date                                                                                                                        |
| `{{senderName}}`      | Shop name        | **Business name**, [Account Settings](account.md#business)                                                                                          |
| `{{senderAddress}}`   | Shop address     | **Address**, Account Settings                                                                                                                       |
| `{{senderEmail}}`     | Shop email       | **Contact email**, [brand kit](#brand-kit)                                                                                                          |
| `{{customerName}}`    | Customer name    | The customer's company, or the person's name with no company ([Customers](customers.md#fields))                                                     |
| `{{customerContact}}` | Customer contact | The customer's contact person                                                                                                                       |
| `{{customerEmail}}`   | Customer email   | The customer's email                                                                                                                                |
| `{{customerPhone}}`   | Customer phone   | The customer's phone                                                                                                                                |
| `{{customerAddress}}` | Customer address | The customer's address                                                                                                                              |
| `{{grandTotal}}`      | Total            | The quote's total. A line holding it is left out when the quote offers a choice of options, which has no single total.                              |
| `{{note}}`            | Customer note    | The quote's [customer note](../quote-document.md#customer-note)                                                                                     |
| `{{paymentLink}}`     | Payment link     | The [customer link](../quote-document.md#customer-link). A copy you run yourself needs `APP_URL` set for it ([configuration](../configuration.md)). |
| `{{logo}}`            |                  | Your logo. Put it on a line of its own.                                                                                                             |

Sections, each alone on its line:

| Section            | Shown as                             | Prints                                                                    |
| ------------------ | ------------------------------------ | ------------------------------------------------------------------------- |
| `{{quotePricing}}` | Complete quote pricing (recommended) | Every item with its options, then the additional charges                  |
| `{{items}}`        | Items table                          | Every item with its options                                               |
| `{{charges}}`      | Additional order charges             | The quote's [additional charges](../quote-document.md#additional-charges) |

The price table prints even when a template leaves it out. Quotes never show a price per piece or
your cost lines.

## The body {#body}

Write the body as plain text with values in it. The toolbar adds formatting as marks, which the
preview draws:

- `**bold**`; italic and underline from the toolbar.
- Text styles (Title, Subtitle, Heading 1–3), bulleted and numbered lists.
- Alignment: a line `:::center` or `:::right` starts aligned text, and `:::` ends it.
- Colour: `[text]{red}`, with gray, red, orange, green, blue or purple, or a code such as
  `[text]{#1d4ed8}`.
- Links must start with `https://` or `mailto:`.

## Preview {#preview}

The preview beside the fields shows the template with a made-up quote. Switch between **Email** and
**PDF**, and between **Single quantity** and **Quantity options** (a part offered at several
quantities, so the quote has no total). Exports use your real quote.

## Copy chat prompt {#chat}

**Copy chat prompt** copies the draft and the template's rules as a prompt. Paste it into an AI
chat, describe the design you want, then paste its answers back into the fields. Check the
preview and the problems list before you save.

:::
