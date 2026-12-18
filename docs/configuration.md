# Configuration

The app reads its settings from `.env` in its folder; real environment variables take precedence.
[.env.example](../.env.example) is the template, with a comment on each setting, and
[server/config.ts](../server/config.ts) reads and checks them. A setting left empty counts as
unset. Keep keys and secrets out of source control and out of browser `VITE_*` variables.

## Required settings {#required}

The app refuses to start without these, and its log names what is missing:

- `TOOLPATH_API_KEY`: your organization's Toolpath API key. Every request is checked with Toolpath,
  so a revoked key stops working at once.
- A way to sign in: the `OIDC_*` settings with `APP_URL`, or `QUOTING_OPEN_ACCESS=true`, not both.
  See [Sign in to your own copy](sign-in.md).
- `ARTIFACT_URL_SECRET`, with files on disk (the default storage).
- `S3_BUCKET`, with `STORAGE_DRIVER=s3`.
- `POSTMARK_SERVER_TOKEN` and `EMAIL_FROM`, with `EMAIL_DRIVER=postmark`.
- Both `STRIPE_SECRET_KEY` and `STRIPE_PUBLISHABLE_KEY`, or neither.

Not required, but needed in practice: `APP_URL`, so links you send customers open
([Before you go live](deployment.md#before-you-go-live)).

The app serves one organization from one database. It refuses to start on a database that holds
more than one shop's data: give it a database of its own.

## What each feature needs {#features}

| To                                                    | Set                                                                                                    |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Email quotes to customers                             | `EMAIL_DRIVER=postmark`, `POSTMARK_SERVER_TOKEN` and a verified `EMAIL_FROM` ([Email](#email))         |
| Give customers links that open                        | `APP_URL` ([Address and port](#address))                                                               |
| Take card payments                                    | `STRIPE_SECRET_KEY` and `STRIPE_PUBLISHABLE_KEY`, from your own Stripe account ([Payments](#payments)) |
| Record payments whose browser closed as they finished | `STRIPE_WEBHOOK_SECRET`, and the webhook in Stripe ([Payments](#payments))                             |

With the default `EMAIL_DRIVER=console`, no email leaves the server. Without Stripe, customers
order by purchase order.

## Toolpath {#toolpath}

| Setting                   | Default                    | What it does                                                                                                                      |
| ------------------------- | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `TOOLPATH_API_KEY`        | none: required             | The organization the app serves. Analyzing and planning parts is billed to it. The browser never sees it.                         |
| `TOOLPATH_API_URL`        | `https://api.toolpath.com` | The Toolpath API's address, without `/v1`.                                                                                        |
| `TOOLPATH_API_RATE_LIMIT` | `100`                      | Requests a minute Toolpath allows one key. The app keeps to 90% of it. With several app servers on one key, divide it among them. |

## Signing in {#signing-in}

How to set these up is in [Sign in to your own copy](sign-in.md).

| Setting                                                              | Default                | What it does                                                                            |
| -------------------------------------------------------------------- | ---------------------- | --------------------------------------------------------------------------------------- |
| `QUOTING_OPEN_ACCESS`                                                | unset                  | Exactly `true`: no sign-in ([Open access](sign-in.md#open-access)).                     |
| `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`                | none                   | Your OpenID Connect provider and the client it gave you. Any one turns OIDC on.         |
| `OIDC_SCOPES`                                                        | `openid email profile` | The scopes asked of the provider, space-separated.                                      |
| `OIDC_ALLOWED_EMAILS`, `OIDC_ALLOWED_DOMAINS`, `OIDC_ALLOW_ANY_USER` | none, none, `false`    | Who may sign in ([Who may sign in](sign-in.md#who)). One of them is required with OIDC. |
| `OIDC_PROVIDER_NAME`                                                 | unset                  | The name on the sign-in button: `Google` shows "Sign in with Google". Unset, "Sign in". |

## Address and port {#address}

| Setting        | Default                                            | What it does                                                                                                                                                             |
| -------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `APP_URL`      | unset; Docker Compose uses `http://localhost:3000` | Where people and customers reach the app, such as `https://quotes.yourshop.com`. Links in emails and customer links are built on it, and so is the sign-in redirect URI. |
| `PORT`         | `3000`                                             | The port the server listens on (`pnpm start`). Development uses Vite's port.                                                                                             |
| `QUOTING_PORT` | `3000`                                             | With Docker Compose: the port on this computer.                                                                                                                          |

## Database {#database}

| Setting                                                                                     | Default                                                | What it does                                                             |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------ |
| `DATABASE_URL`                                                                              | unset                                                  | A Postgres connection string. When set, it wins over the settings below. |
| `DATABASE_HOST`, `DATABASE_PORT`, `DATABASE_USERNAME`, `DATABASE_PASSWORD`, `DATABASE_NAME` | `localhost`, `5434`, `postgres`, `postgres`, `quoting` | The app's Postgres. Docker Compose runs one and sets these itself.       |
| `DATABASE_SSL`, `DATABASE_SSL_CA_FILE`                                                      | `false`, unset                                         | TLS, for a managed Postgres, and the provider's CA bundle to verify it.  |
| `DATABASE_LOGGING`                                                                          | `false`                                                | Log every SQL statement.                                                 |

## Email {#email}

| Setting                 | Default            | What it does                                                                                                            |
| ----------------------- | ------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| `EMAIL_DRIVER`          | `console`          | `console` sends nothing: it writes each email to the log. `postmark` sends through [Postmark](https://postmarkapp.com). |
| `POSTMARK_SERVER_TOKEN` | none               | Your Postmark server token. Required with `postmark`.                                                                   |
| `EMAIL_FROM`            | `quotes@localhost` | The address emails are sent from. With `postmark`, required, and a sender Postmark has verified.                        |

With `console`, quotes can't be emailed to customers ([The email never arrived](troubleshooting.md#email-not-delivered)).

## Storage {#storage}

Where the app keeps CAD files, toolpaths and purchase orders. See
[Storage and deployment](deployment.md#choose-storage) for which to choose.

| Setting                                    | Default        | What it does                                                                                   |
| ------------------------------------------ | -------------- | ---------------------------------------------------------------------------------------------- |
| `STORAGE_DRIVER`                           | `fs`           | `fs`: files on disk. `s3`: an S3 bucket, or a service that works like one.                     |
| `STORAGE_LOCAL_DIR`                        | `./.storage`   | With `fs`: the folder. In the Docker image it is `/data`.                                      |
| `ARTIFACT_URL_SECRET`                      | none           | With `fs`, required: signs the links the browser opens files with. Use `openssl rand -hex 32`. |
| `S3_BUCKET`                                | none           | With `s3`, required: the bucket.                                                               |
| `S3_REGION`                                | `us-east-1`    | The bucket's region.                                                                           |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | unset          | Leave unset on AWS to use the server's own credentials.                                        |
| `S3_ENDPOINT`, `S3_FORCE_PATH_STYLE`       | unset, `false` | Only for S3-compatible services such as MinIO.                                                 |

## Payments {#payments}

| Setting                                       | Default | What it does                                                                                                                                                   |
| --------------------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY` | unset   | Your Stripe account's keys. Set both to let customers pay by card; quotes are paid into your account. Unset, customers order by purchase order only.           |
| `STRIPE_WEBHOOK_SECRET`                       | unset   | Optional. The signing secret of the webhook below, which records payments the customer's browser never reported, such as a tab closed as the payment finished. |

To record payments a browser never reported, add a webhook in the Stripe Dashboard:

| Endpoint                        | Event                        | Signing secret          |
| ------------------------------- | ---------------------------- | ----------------------- |
| `${APP_URL}/api/stripe/webhook` | `checkout.session.completed` | `STRIPE_WEBHOOK_SECRET` |

The app answers that address only while `STRIPE_WEBHOOK_SECRET` is set. Card details go to Stripe,
never to the app. The app checks each payment with Stripe before it records it, and refunds a
payment for a quote that changed while the customer paid, or was already paid.

## Imports {#imports}

Limits on files sent to `POST /api/imports` without an API key, which wait until someone opens
them in the app.

| Setting                           | Default               | What it does                                                                                         |
| --------------------------------- | --------------------- | ---------------------------------------------------------------------------------------------------- |
| `PENDING_IMPORT_MAX_BYTES`        | `2147483648` (2 GiB)  | The most such files may hold in all. Past it, they are refused until some are opened or expire.      |
| `PENDING_IMPORT_CLIENT_MAX_BYTES` | `134217728` (128 MiB) | The most one sender may hold. Behind a web server, the sender is the last `X-Forwarded-For` address. |
