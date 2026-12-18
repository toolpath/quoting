# Sign in to your own copy

A copy of the app you run yourself serves one organization: the one its `TOOLPATH_API_KEY` belongs
to. Everyone who signs in works in that organization, and its Toolpath use is billed to it.

## Choose how people sign in {#choose}

The app refuses to start until you choose one:

- **OIDC sign-in**: people sign in through your own OpenID Connect provider, such as Google,
  Microsoft Entra ID, Okta or Keycloak. The app has the sign-in page, the session and sign-out.
  Use this for any copy on a network.
- **Open access** (`QUOTING_OPEN_ACCESS=true`): no sign-in. For a copy on your own computer, or
  behind access control of your own.

Choosing both also refuses to start.

## Set up OIDC sign-in {#oidc}

1. At your provider, register a web application (a confidential client). Give it this redirect
   URI, where `APP_URL` is the address your people open:

   ```
   ${APP_URL}/api/auth/callback
   ```

   Keep the client ID and client secret the provider gives you.

2. Set these in the app's environment (`.env`):

   ```sh
   TOOLPATH_API_KEY=tp_...            # your organization's key
   APP_URL=https://quotes.shop.example
   OIDC_ISSUER=https://accounts.google.com
   OIDC_CLIENT_ID=...
   OIDC_CLIENT_SECRET=...
   OIDC_ALLOWED_DOMAINS=shop.example  # or OIDC_ALLOWED_EMAILS=ada@shop.example,bo@shop.example
   OIDC_PROVIDER_NAME=Google          # optional: the button says "Sign in with Google"
   ```

3. Restart the app. It checks the provider as it starts and logs `OIDC provider found`.

Setting any one of `OIDC_ISSUER`, `OIDC_CLIENT_ID` or `OIDC_CLIENT_SECRET` turns OIDC sign-in on,
and the app names any setting still missing. The flow is the authorization code flow with PKCE.

## Who may sign in {#who}

Nobody gets in until you say who may:

- `OIDC_ALLOWED_EMAILS` and `OIDC_ALLOWED_DOMAINS` (comma-separated) match the email address your
  provider says is verified.
- `OIDC_ALLOW_ANY_USER=true` lets in everyone your provider signs in. Use it only where the
  provider itself limits who that is.

Everyone who signs in can do everything in the app: send quotes, issue refunds, change the business
details. The app has one level of access, so the allowlist is the whole access control.

A session lasts at most 24 hours, and ends after 8 hours unused. **Sign out** is in the top bar.

## Providers {#providers}

- **Google:** in the Google Cloud console, open _APIs & Services → Credentials_, create an _OAuth
  client ID_ of type _Web application_, and add the redirect URI. The issuer is
  `https://accounts.google.com`. With Google Workspace, an _Internal_ consent screen limits sign-in
  to your company's accounts; still set `OIDC_ALLOWED_DOMAINS` to your domain.
- **Microsoft Entra ID:** the issuer is `https://login.microsoftonline.com/<tenant-id>/v2.0`. Entra
  does not say whether an address is verified, so the allowlist matches nobody: assign the app
  registration to the right users and set `OIDC_ALLOW_ANY_USER=true`.
- **Okta, Keycloak and others:** the issuer is the address under which the provider serves
  `/.well-known/openid-configuration`.

The issuer must be https. A plain-http issuer is accepted only beside a plain-http `APP_URL`, for
local development.

## Open access {#open-access}

With `QUOTING_OPEN_ACCESS=true` (exactly `true`) there is no sign-in and no **Sign out**: whoever
can reach the app uses it, and spends on your Toolpath key.

- It answers only requests sent to `APP_URL`'s address or to `localhost` (`127.0.0.1`, `[::1]`).
  Opened at any other address, it shows "Open the app at its own address: the one APP_URL names, or
  localhost." ([what to do](troubleshooting.md#open-access-address)).
- It takes changes only from its own pages, so another site can't use it through your browser.
- Behind a web server, set `APP_URL` and pass the browser's `Host` header through, or have the web
  server send a `localhost` one.

[Docker Compose](getting-started.md#run-with-docker-compose) starts the app this way, listening on
this computer only.

## Scripts and API keys {#scripts}

A script that sends files into the app (`POST /api/imports`) sends a Toolpath API key as a bearer
token. The key must belong to the app's organization; a key of another organization is refused
with 403 `forbidden`.

## Set up sign-in in code {#in-code}

The same setup can be written in `server/index.ts`, where the app builds its server:

```ts
import './env'
import { createQuotingServer } from './app'
import { oidcSignIn } from './auth/setup'
import { singleWorkspace } from './auth/single-workspace'

export default createQuotingServer({
  auth: {
    access: singleWorkspace(process.env.TOOLPATH_API_KEY!),
    signIn: oidcSignIn({
      appUrl: 'https://quotes.shop.example',
      issuer: 'https://accounts.google.com',
      clientId: process.env.GOOGLE_CLIENT_ID!,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
      allowedDomains: ['shop.example'],
      providerName: 'Google',
    }),
  },
})
```

This replaces `createQuotingServer(optionsFromEnv())`, which builds the same options from the
environment. The settings are checked the same way. One server runs per process.

`access` says which workspace each request works in and which Toolpath key pays for it.
`singleWorkspace` is the app's own: one workspace. A deployment can bring its own: any object that
meets the `WorkspaceAccess` interface in `server/auth/workspace-access.ts`.

## When it does not work {#when-it-does-not-work}

The app checks the provider when it starts and logs `OIDC provider found`, or a warning. The
messages people see on the sign-in page are in [Troubleshooting](troubleshooting.md#sign-in-failed).

| What you see                                            | What to check                                                                                                              |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| The app does not start                                  | The error names the missing or wrong setting.                                                                              |
| `OIDC provider not reachable at startup`                | `OIDC_ISSUER`. In the `OIDC discovery failed` line, `causeCode: ENOTFOUND` is a wrong host and `status: 404` a wrong path. |
| "The sign-in could not be checked"                      | The log line `OIDC sign-in refused`. `providerError: invalid_client` is a wrong client ID or secret.                       |
| The provider shows a redirect URI error                 | The redirect URI registered at the provider must be exactly `${APP_URL}/api/auth/callback`.                                |
| "This account may not use this app"                     | The allowlist, and whether the provider marks the address verified. The log says `OIDC sign-in not on the allowlist`.      |
| "The API key this app is configured with does not work" | `TOOLPATH_API_KEY`: create a working key and restart the app.                                                              |
