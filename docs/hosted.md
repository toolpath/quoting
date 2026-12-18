# Toolpath's hosted app

Toolpath runs this app for its customers at [quoting.toolpath.com](https://quoting.toolpath.com).
It is the same app this guide describes, with nothing to install: you sign in with your Toolpath
account, and payments are set up from inside the app.

## Sign in {#sign-in}

1. Open [quoting.toolpath.com](https://quoting.toolpath.com) and press **Sign in with Toolpath**.
2. Sign in with your Toolpath account, and choose your team if you belong to several.
3. The first time a team uses the app, an admin of the team signs in and approves it. Until then,
   others of the team see "An admin of your team needs to sign in to set up Quoting."

You need a Toolpath account in a team. An admin creates the team's account and invites people at
[portal.toolpath.com](https://portal.toolpath.com).

## Your team's workspace {#workspace}

Each Toolpath team (organization) has its own quotes, customers and settings. Everyone in the team
sees and edits the same ones, and everyone can do everything: send quotes, issue refunds, change
the business details and set up payments. When someone leaves the team in the Toolpath portal,
they are signed out of the app.

## Billing {#billing}

Analyzing and planning parts is Toolpath work, billed to your team's organization like any use of
the Toolpath API: analyzing each part you upload, **Apply** in Plan Part, and **Try again** on a
failed part.
Editing estimates and sending quotes is not billed, and nor is moving parts between stages, except moving on from Plan Part with edits not yet applied, which applies them. See what you have
used on the [Usage](https://portal.toolpath.com/usage) page of the Toolpath portal; an admin
manages the plan on the [Billing](https://portal.toolpath.com/billing) page.

## Set up payments {#payments}

Customers pay by card into your own Stripe account, connected to the app. Until it is set up, they
can still order by purchase order.

1. Open **Settings** → **Account Settings**.
2. Fill in your business details and choose your **Country**, then press **Save**. Saving with a
   country opens your Stripe account; the panel under the form shows where it stands.
3. Press **Set up payments** and give Stripe your identity and bank details. Stripe asks for them
   in its own panel, and the app never sees them.
4. When Stripe has checked them, the panel reads **Ready to take payments**. Until then it says
   what Stripe is waiting for; press **Finish setup** to carry on.

**Manage payment account** opens your account's details and payouts. The **Country** can't change
once the account is open: Stripe can't move an account to another country.

The quote document shows **Set up payments** too, while payments are not ready, and the **Card**
box in **Customer link** stays greyed until they are
([Set up payments to take cards](troubleshooting.md#take-cards)).

## What differs from running your own copy {#differences}

|                 | Toolpath's hosted app                                                         | Your own copy                                                                          |
| --------------- | ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Signing in      | **Sign in with Toolpath**, by team                                            | Your own provider, or open access ([Sign in](sign-in.md))                              |
| Who is in       | Your Toolpath team                                                            | The people your allowlist names                                                        |
| Card payments   | Your Stripe account, connected in Account Settings                            | Your Stripe keys in the server's settings ([configuration](configuration.md#payments)) |
| Running it      | Toolpath runs and updates it                                                  | You do ([Getting started](getting-started.md))                                         |
| Everything else | The same: quotes, plans, estimates, templates, Settings, your customer's page |                                                                                        |

Files can be sent into a quote from a script or another app; see
[Import files](https://developers.toolpath.com/quoting-app/imports).
