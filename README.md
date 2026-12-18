<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/logo-dark.svg">
    <img src="docs/images/logo-light.svg" alt="Toolpath Quoting" width="456">
  </picture>
</p>

<p align="center">
  <strong>CNC parts quoting from CAD files</strong><br>
  An open-source quoting app for machine shops, built on the
  <a href="https://developers.toolpath.com/">Toolpath API</a>.
</p>

<p align="center">
  <a href="#run-with-docker-compose">Quick start</a> ·
  <a href="#what-it-does">What it does</a> ·
  <a href="#documentation">Documentation</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/plan-dark.png">
    <img src="docs/images/plan-light.png" alt="Planning a part in Toolpath Quoting: the 3D part, its setups, and the open setup's machine, tool crib and workholding" width="900">
  </picture>
</p>

## What it is

Toolpath Quoting turns a customer's CAD file into a priced quote they can accept and pay. Toolpath
analyzes each part, plans how to machine it and calculates the machining time. The app prices that
work at your shop's rates and sends the quote.

You run your own copy, for one shop: the app, its database and its files are yours, and it uses
your organization's Toolpath API key. It is the same app Toolpath hosts for its customers, open
source under the MIT license, so you can run it as it is or change it.

## What it does

- **Upload CAD.** STEP, Parasolid, IGES, SOLIDWORKS, CATIA, Inventor, Solid Edge, ACIS and Rhino.
  In a file with several bodies, you pick the shapes to quote; identical bodies count as copies.
- **Plan.** Toolpath proposes setups and the features each one machines. You set material, stock,
  machine and tools, adjust the plan, and approve it.
- **See it in 3D.** Setups, features and manufacturability findings on the part, toolpath playback
  with material removal, and exploded assemblies.
- **Estimate.** Machining, setup, material and other charges at your shop's rates, with quantity
  breaks and changes per part.
- **Quote.** PDF, email or CSV from your own templates, with revisions, lead times and expedited
  options.
- **Get the order.** The customer pays by card (Stripe, optional) or sends a purchase order.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/quote-dark.png">
    <img src="docs/images/quote-light.png" alt="A quote summary: the part with its machining time, material, setup cost and total" width="900">
  </picture>
</p>

## Run with Docker Compose

You need Docker and a Toolpath API key that can analyze parts and calculate toolpaths. Analyzing
and planning parts is billed to that key's organization.

```sh
cp .env.example .env        # set TOOLPATH_API_KEY, and ARTIFACT_URL_SECRET to `openssl rand -hex 32`
docker compose up --build
```

Open <http://localhost:3000> (`QUOTING_PORT` changes the port). Compose starts Postgres, runs the
migrations, then starts the app ([compose.yaml](compose.yaml), [Dockerfile](Dockerfile)). Back up
the `db` and `storage` volumes. To upgrade, get the new source and run the same command.

> [!WARNING]
> This setup has no sign-in, so it listens on `127.0.0.1` only. Before you open it to a network,
> set up [sign-in](docs/sign-in.md) (`OIDC_*` and `QUOTING_OPEN_ACCESS=false`), set `APP_URL` to its
> address, and serve it over https.

## Run locally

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

## Documentation

The guides are at **[toolpath.github.io/quoting](https://toolpath.github.io/quoting/)**: your
first quote, each screen and Settings page, troubleshooting, configuration, storage and
deployment, and development. Their source is in
[docs/](docs/), and [AGENTS.md](AGENTS.md) holds the rules of the code, for people and coding
agents.

## Contributing

Toolpath develops this app privately and publishes each release here, tagged `v<version>`. Pull
requests are closed without review, but issues for bugs and ideas are welcome.

## License

MIT. See [LICENSE](LICENSE). The piggy-bank icon in the logo is
[Phosphor](https://phosphoricons.com)'s PiggyBank, under the MIT license.
