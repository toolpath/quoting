# Getting started

Toolpath Quoting turns a customer's CAD file into a priced quote they can accept and pay. Toolpath
analyzes each part, plans how to machine it and calculates the machining time. The app prices that
work at your shop's rates and sends the quote. You run your own copy, for one shop.

To use the app without running it, see [Toolpath's hosted app](hosted.md).

## Run with Docker Compose {#run-with-docker-compose}

You need Docker and a Toolpath API key that can analyze parts and calculate toolpaths. Analyzing
and planning parts is billed to that key's organization.

```sh
cp .env.example .env        # set TOOLPATH_API_KEY, and ARTIFACT_URL_SECRET to `openssl rand -hex 32`
docker compose up --build
```

Open <http://localhost:3000> (`QUOTING_PORT` changes the port). Compose starts Postgres, runs the
migrations, then starts the app ([compose.yaml](../compose.yaml), [Dockerfile](../Dockerfile)). Back up
the `db` and `storage` volumes. To upgrade, get the new source and run the same command.

> [!WARNING]
> This setup has no sign-in, so it listens on `127.0.0.1` only. Before you open it to a network,
> set up [sign-in](sign-in.md) (`OIDC_*` and `QUOTING_OPEN_ACCESS=false`), set `APP_URL` to its
> address, and serve it over https.

## Run locally {#run-locally}

You need Node and pnpm at the versions in `package.json` (`corepack enable` gets that pnpm),
Postgres, and the same API key.

```sh
pnpm install
cp .env.example .env   # set TOOLPATH_API_KEY, ARTIFACT_URL_SECRET and QUOTING_OPEN_ACCESS=true
pnpm migrate
pnpm dev:host          # http://localhost:5173
```

By default the app uses Postgres at `localhost:5434` (database `quoting`, user and password
`postgres`) and Toolpath's production API. Change them with `DATABASE_*` and `TOOLPATH_API_URL`
(the origin, without `/v1`). Files go to `.storage/`, emails print to the console, and Stripe is
optional.

## Next steps {#next-steps}

- [Your first quote](first-quote.md): from a CAD file to a quote the customer can order.
- [Configuration](configuration.md): every setting, and which are required.
- [Sign in to your own copy](sign-in.md): sign-in through your OpenID Connect provider.
- [Storage and deployment](deployment.md): file storage, and what to check before you go live.
- [Troubleshooting](troubleshooting.md): what each message means and what to do.
- [Development](development.md): commands, tests and where the code is.
