# Storage and deployment

The app keeps quotes in **Postgres** and files (CAD, toolpaths, purchase orders) in **storage**.
Pick a storage type, then run the app with Docker or without it.

## 1. Choose storage {#choose-storage}

|              | Files on disk (default)                | S3 or S3-compatible                       |
| ------------ | -------------------------------------- | ----------------------------------------- |
| Good for     | One server, trying it out              | Cloud, or more than one app server        |
| Files live   | In a folder on the server              | In a bucket                               |
| The browser… | gets signed links from the app         | gets presigned links from S3              |
| You must     | keep the folder on a persistent volume | let users' browsers reach the S3 endpoint |

### Files on disk {#files-on-disk}

The default (`STORAGE_DRIVER=fs`). Files go to `STORAGE_LOCAL_DIR`, `/data` in the Docker image:
keep that folder on a persistent volume.

The browser opens these files with no sign-in, so the app signs each link with
`ARTIFACT_URL_SECRET`, which is required. Anyone with the secret can make links: keep it secret.
More than one app server must share the folder and the secret.

### S3 {#s3}

Set `STORAGE_DRIVER=s3` and `S3_BUCKET`. On AWS, leave the access keys unset to use the server's
own credentials; for MinIO and other S3-compatible services, set `S3_ENDPOINT` and
`S3_FORCE_PATH_STYLE=true`.

The browser downloads files straight from S3, so users' browsers must be able to reach the bucket
(or `S3_ENDPOINT`, where you set one).

Every storage setting, with its default, is in [configuration](configuration.md#storage).

### Back up {#back-up}

Back up **both** Postgres and storage. The app copies toolpaths and other results from Toolpath
into storage the first time it reads them. Toolpath does not keep them forever, so a result the
app never copied cannot come back.

## 2. Run it {#run-it}

### With Docker {#with-docker}

The [Dockerfile](../Dockerfile) builds the app from this folder. It needs no credentials: the
`@toolpath` packages come from npm at the versions in `pnpm-lock.yaml`.

```sh
docker build --tag toolpath-quoting .     # or: docker compose build
```

The image:

- serves the app on port `3000`, as a user without admin rights;
- keeps files in `/data` (mount a volume there);
- runs migrations with `node_modules/.bin/tsx server/data/migrate.ts`.

[compose.yaml](../compose.yaml) shows every setting the image needs.

### Without Docker {#without-docker}

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm migrate     # before each new version: the app does not run migrations by itself
pnpm start       # serves the app and /api/* on PORT (default 3000)
```

The server runs TypeScript with `tsx` and reads code from `src/`. So copy all of these to the
server, not only `dist/`: `dist/`, `server/`, `src/`, `tsconfig.json`, `package.json` and the
installed dependencies.

## 3. Before you go live {#before-you-go-live}

Check each of these before customers use the app:

1. **Settings.** Point the app at its Toolpath key, database and storage
   ([configuration](configuration.md#required)).
2. **`APP_URL`** is the address customers reach, such as `https://quotes.yourshop.com`. Links in
   emails and customer links are built on it, so without it customers can't open them.
3. **Email.** Set `EMAIL_DRIVER=postmark`, `POSTMARK_SERVER_TOKEN` and `EMAIL_FROM` (a sender
   Postmark has verified). With the default, `console`, no email leaves the server.
4. **Sign-in.** Set up [sign-in](sign-in.md), or put your own access control in front of the app.
5. **HTTPS.** Serve the app over https.
6. **Live updates.** The web server in front of the app must not buffer `/api/events`: the app
   streams part progress there, and buffered, parts look stuck until a reload. Keep its idle
   timeout above 15 seconds; the stream sends something every 15 seconds.
7. **Uploads.** The web server must accept request bodies a little over 100 MB: CAD files and tool
   libraries can be 100 MB.
8. **Managed Postgres.** Set `DATABASE_SSL=true` and `DATABASE_SSL_CA_FILE` to your provider's CA
   bundle.
9. **Migrations.** Run them against the right database **before** you start a new version.
10. **Backups.** Back up Postgres and storage.

With nginx in front, for example:

```nginx
client_max_body_size 110m;

location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
}

location /api/events {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_buffering off;
    proxy_read_timeout 1h;
}
```

The app answers `GET /api/health` when it is up, for your load balancer or monitoring.
