# Installing Callman (on-prem)

A complete, copy-paste walkthrough. No prior Docker knowledge needed — follow
the steps in order. A first install takes about 15 minutes, most of it waiting
for downloads.

**What you will end up with:** the Callman API, a background worker, a web
admin panel, and (unless you bring your own) a MongoDB and Redis — all running
as containers on one server.

This guide describes Callman on-prem 1.1.0 — backend, admin panel and UI-test
runner 1.1.0, CLI (`callme-cli`) 1.17.0, MCP (`callman-mcp`) 0.21.0. The
desktop app is released on its own versions; see
[DESKTOP-APP.md](DESKTOP-APP.md).

---

> **Air-gapped host?** Build an offline bundle on a connected machine with
> `scripts/compose-airgap-bundle.sh` and load it with `scripts/compose-airgap-load.sh`;
> network needs are in [NETWORK.md](NETWORK.md), and the first hour after install is in
> [PILOT-QUICKSTART.md](PILOT-QUICKSTART.md).

## 0. Before you start

**A 64-bit Linux server** with:

- **Docker** and **Docker Compose v2.20 or newer**:
  ```bash
  docker --version
  docker compose version
  ```
  Both must print a version, and Compose must be **v2.20+**. If not, install
  Docker Engine and the Compose plugin from
  <https://docs.docker.com/engine/install/>.
- **4 GB RAM** and **5 GB free disk** for the all-in-one stack. 2 GB is enough
  only for a light trial: at the default `BULLMQ_WORKER_CONCURRENCY` (50) a busy
  worker alone can need more than 2 GB — give the host more memory, or lower
  the concurrency to 20 (see [ENVIRONMENT.md](ENVIRONMENT.md) and
  [SCALING.md](SCALING.md)). Enabling the optional **UI-test runner**
  (`ui-runner` profile — scheduled web UI tests in a headless browser) adds
  **~2 GB disk** for its image and **~2 GB RAM per replica** on top of that.
  The optional **storage gateway** (`storage` profile — large files, kept in
  storage you own) needs no extra image and ~100 MB RAM.
- Ports **8080** (API), **5100** (admin panel) and **8082** (mock server) free
  — all configurable — plus **8081** if you enable the storage gateway.
- **Hostnames and TLS certificates** for real use: two (Callman and the admin
  panel), three with a mock domain. Which ones and how to name them:
  [NETWORK.md](NETWORK.md#hostnames).

**From us, before you begin:**

| What | Used for |
|---|---|
| **Access token** | Pulling the private images (step 2) |
| **Version number** | `CALLMAN_VERSION` (step 4) |
| **License certificate** | A single `CALLMAN-LICENSE-v1...` line, pasted into the admin panel (step 8). Not a secret, and it does not go in `.env`. |

---

## 1. Get the deployment files

```bash
git clone https://github.com/meiksense/mks-callman-deployment.git
cd mks-callman-deployment
git checkout v1.1.0          # the release you were told to install
```

This repository holds **only** deployment files — Docker Compose, a config
template and these docs. There is no application source; the images come from
our registry. Each release is a tag (`v1.1.0`); `main` may already hold files
for the next one, so always install from a tag.

Everything from here runs inside this folder. **Keep the clone: every update
starts here** — new releases change these deployment files too (new optional
services, compose/script fixes, docs), and those changes only arrive through
git.

> No git on the server? Download the release's archive instead:
> ```bash
> curl -L https://github.com/meiksense/mks-callman-deployment/archive/refs/tags/v1.1.0.tar.gz | tar xz
> cd mks-callman-deployment-1.1.0
> ```

---

## 2. Log in to the image registry (one time)

Our images are private. Authenticate Docker with the user name and token we
gave you. The user name starts with `robot$`: keep the single quotes, so the
shell leaves the `$` alone.

```bash
echo <ACCESS_TOKEN> | docker login registry.meiksense.com -u '<REGISTRY_USER>' --password-stdin
```

Expected output:

```
Login Succeeded
```

If you see `denied` or `unauthorized`, the token is wrong or expired — ask us
for a new one. See [TROUBLESHOOTING.md](TROUBLESHOOTING.md).

---

## 3. Choose your databases

By default Callman runs **its own MongoDB and Redis** — nothing to decide, skip
to step 4.

If your company already runs MongoDB and/or Redis and you want Callman to use
them, that is configured entirely in `.env` (you never edit
`docker-compose.yml`). Read
[EXTERNAL-DATABASES.md](EXTERNAL-DATABASES.md) first, then continue — the
settings go into the same file you are about to create.

---

## 4. Create your configuration

```bash
cp .env.example .env
chmod 600 .env        # it will hold passwords — keep it private
```

Open `.env` in an editor and fill in every `<CHANGE_ME...>` value:

- **`CALLMAN_VERSION`** — the version we told you to install (e.g. `1.1.0`).
  The backend, the workers, the UI runner and the admin panel all run it.
- **`MONGO_ROOT_PASSWORD`** and **`REDIS_PASSWORD`** — strong passwords for the
  bundled databases. (Skip whichever you replaced in step 3.)
- **`ADMIN_BOOTSTRAP_EMAIL`** / **`ADMIN_BOOTSTRAP_PASSWORD`** — the first
  admin-panel login. Use a **strong** password; you will change it after first
  login.
- **Six secrets** — generate a separate random value for **each**:

  ```bash
  openssl rand -hex 32    # run this 6 times, paste one result per secret
  ```

  Backend (all four must differ from each other):
  `JWT_SECRET`, `JWT_REFRESH_SECRET`, `SESSION_TOKEN_ENCRYPTION_SECRET`,
  `CONNECTION_ENCRYPTION_KEY`
  Admin panel (must differ from each other):
  `ADMIN_JWT_SECRET`, `ADMIN_JWT_REFRESH_SECRET`
- **`PUBLIC_API_BASE_URL`** — the address your users reach the API on, as they
  type it (scheme + host, no trailing slash, no `/api`), e.g.
  `https://callman.yourcompany.local`. Every desktop fetches its updates from
  it. `.env.example` ships `https://callman.example.com`; replace it (or comment
  it out for a first local test) — `preflight.sh` refuses the example value.

> The app **refuses to start** if a secret is shorter than 32 characters, or if
> any two of the four backend secrets are equal.

> **Keep a safe copy of `.env`.** Two of those secrets encrypt data *inside*
> the database — lose them and a restored backup cannot be decrypted. See
> [BACKUP.md](BACKUP.md).

Everything else has a safe default. Full reference:
[ENVIRONMENT.md](ENVIRONMENT.md).

---

## 5. Check your configuration

```bash
./scripts/preflight.sh
```

This reads your `.env` and the host and reports anything that would fail once
containers start — placeholders left in, secrets too short or duplicated, a
database that is unreachable, ports already taken. It changes nothing.

Expected ending:

```
✓ Ready to start.
```

Fix any `✗` lines and run it again before continuing.

---

## 6. Pull the images

```bash
docker compose pull
```

Downloads the backend and admin images for your configured versions, plus
MongoDB and Redis if you use the bundled ones. First time takes a few minutes.

---

## 7. Start everything

```bash
docker compose up -d
```

This starts the databases, runs the one-time migration, then starts the
backend, worker, mock server and admin panel.

### First-run checks

Run each command and compare with the expected result.

**a) All services up:**

```bash
docker compose ps
```

Expected — `callman-backend`, `callman-admin`, `callman-mock`,
`callman-worker-1` and (with the bundled databases) `callman-mongo`,
`callman-redis` all show **`running`**, and `healthy` once warmed up (the app
containers report `healthy` only once they reach MongoDB and Redis). With the
optional profiles you also see `callman-storage` and `callman-ui-runner-1`. `callman-migrate` shows **`Exited (0)`** — that is
correct, the migrator is a one-shot job that finishes and stops.

**b) Migration succeeded:**

```bash
docker compose logs migrate
```

Expected: ends with `Migrations applied` or
`No pending migrations — database is up to date`.

**c) API health** (replace 8080 if you changed `CALLMAN_PORT`):

```bash
curl http://localhost:8080/health
```

Expected: HTTP 200 and JSON like:

```json
{"success":true,"data":{"status":"ok","version":"1.1.0","gitSha":"<sha>","edition":"onprem","queue":{...}}}
```

**d) Dependencies reachable:**

```bash
curl http://localhost:8080/health/ready
```

Expected: HTTP 200, `{"status":"ok","checks":{"mongo":true,"redis":true}}`.
A **503** here names which database failed.

**e) Admin panel:**

```bash
curl http://localhost:5100/health
```

Expected: HTTP 200.

If all five pass, the stack is up. One step left — the license.

To watch logs live:

```bash
docker compose logs -f backend worker
```

---

## 8. Activate your license

Callman starts **read-only** until a license is installed: everything is
readable, but nothing can be saved. Activating takes about ten seconds.

1. Open the admin panel at `http://<this-host>:5100` (or your
   `CALLMAN_ADMIN_PORT`).
2. Log in with the `ADMIN_BOOTSTRAP_EMAIL` / `ADMIN_BOOTSTRAP_PASSWORD` you set
   in step 4.
3. A **license activation** dialog appears (also reachable any time at
   **On-Prem → License**).
4. Paste the `CALLMAN-LICENSE-v1...` certificate we sent you and press
   **Activate license**.

The panel verifies the signature locally — **no internet connection is used or
required**. Callman picks up the new license within a minute; nothing to
restart.

Verify from the API if you like:

```bash
curl -H "Authorization: Bearer <your token>" \
  http://localhost:8080/api/license
# → {"licensed":true,"status":"active","companyName":"...","seatsUsed":3,"seatsMax":50,...}
```

**Renewing later** is the same flow: paste the new certificate over the old
one. The panel warns you 30 days before expiry, and Callman keeps working for
14 days after it (the grace period) before going read-only.

---

## 9. Choose how people sign in (optional)

By default users sign in to Callman with an email and password and can create
their own accounts.

To use your **corporate LDAP / Active Directory** instead, or to stop people
self-registering, go to the admin panel → **On-Prem → Authentication**. You
can test the directory connection before saving, and changes apply within
about 30 seconds — nothing to restart, and no `.env` edit.

Full guide: [AUTH_SETUP.md](AUTH_SETUP.md).

---

## 10. Secure the install

Do these before handing the system to users.

- **Change the bootstrap admin password.** Create your own admin account in the
  panel and disable the bootstrap one. It can read all Callman data.
- **Do not expose the admin panel to the internet.** Put it behind your VPN or
  a reverse proxy with authentication. Its API documentation page
  (`/admin/docs`) is off in production; leave `ADMIN_API_DOCS_ENABLED` unset —
  when turned on, that page is readable by anyone who can reach the port.
- **Keep `CALLMAN_DB_WRITE_ENABLED=false`** (the default) so the admin panel can
  read Callman data but never modify it.
- **`chmod 600 .env`**, and keep it out of any repository.
- **Bind to an internal interface** if the server has a public IP. In `.env`,
  a `CALLMAN_PORT` of `8080` publishes on all interfaces; restrict it with your
  firewall.
- **Set up backups** — [BACKUP.md](BACKUP.md).

### TLS and the reverse proxy

The containers speak plain HTTP. For real use, put your own reverse proxy
(nginx, HAProxy, F5, …) with your TLS certificate in front of them; Callman
needs no certificate itself. The hostnames to create and how to name them are
in [NETWORK.md](NETWORK.md#hostnames). What goes where:

| Upstream | Proxy route | Must-have settings | Details |
|---|---|---|---|
| API `:8080` | your Callman host, `/` | Forward `Host` and `X-Forwarded-Proto`; set `PUBLIC_API_BASE_URL` to the `https://` address; return 404 for `/ops`, `/metrics` and `/api/internal`; long timeouts, since desktops download their installers here; do not buffer responses on `/api/realtime/` (nginx already doesn't — check with `scripts/check-realtime.sh`) | [NETWORK.md](NETWORK.md), [DESKTOP-APP.md](DESKTOP-APP.md) §2, [REALTIME.md](REALTIME.md) |
| Admin panel `:5100` | its own host, admin network / VPN only | Body limit off and long timeouts for installer uploads (nginx: `client_max_body_size 0; proxy_request_buffering off; proxy_read_timeout 1800s;`) | [DESKTOP-APP.md](DESKTOP-APP.md) §2 |
| Mock server `:8082` | its own domain, or `/mock/` on the API host | 2 MB body limit, 120 s read timeout; then `MOCK_SERVE_ON_API=false` | [MOCK-SERVER.md](MOCK-SERVER.md) |
| Storage gateway `:8081` *(storage profile)* | `/storage/` on the API host | Body limit off, buffering off, long timeouts; set `CALLMAN_STORAGE_PUBLIC_URL` | [STORAGE.md](STORAGE.md) |

Once the proxy is in place, firewall the published container ports so that
only the proxy (and your monitoring) reaches them. A private CA for the
databases goes in `certs/` ([EXTERNAL-DATABASES.md](EXTERNAL-DATABASES.md));
desktops and the CLI need your CA trusted on the workstation
([NETWORK.md](NETWORK.md#from-ci-agents-and-engineers-laptops)).

---

## Updating

When we publish a new version:

1. Take the new release's deployment files — **always, before anything
   else**:
   ```bash
   git fetch --tags
   git checkout v<new version>
   ```
   Releases change this repository too (compose services, scripts, docs);
   without it only the app images update and new capabilities never appear.
2. Edit `.env` and set the new `CALLMAN_VERSION`. Compare your `.env` with the
   new `.env.example` for settings the release adds; each one is described in
   [ENVIRONMENT.md](ENVIRONMENT.md).
3. Pull and restart:
   ```bash
   docker compose pull
   docker compose up -d
   ```

The `migrate` service runs first (taking a backup), applies the new schema
migrations automatically, and only then do the backend, worker and admin panel
start on the new version. A migration that builds new indexes on a large
database takes longer than usual — let it finish
(`docker compose logs -f migrate`); the backend waits for it by design.
Confirm with `curl http://localhost:8080/version`.

### Coming from on-prem 1.0.x

On-prem 1.1.0 is a **new installation, not an upgrade** of 1.0.x. The images
(`registry.meiksense.com`), this repository and the desktop app are new, and
every part of the stack carries one version.

1. Ask us for a user name and token for `registry.meiksense.com`; the old
   registry token does not work there.
2. Back up the old installation — its database and its `.env`
   ([BACKUP.md](BACKUP.md)) — and keep the backup until you no longer need it.
3. Stop the old stack in its own folder (`docker compose down`). Keep its
   volumes until you are sure you do not need them.
4. Install 1.1.0 from this repository, from step 1 of this guide, with a new
   `.env` made from this release's `.env.example`.
5. Users uninstall the old desktop app and install the new one
   ([DESKTOP-APP.md](DESKTOP-APP.md#5-the-first-install)).

### Rollback note

To roll back, set the previous `CALLMAN_VERSION` and `docker compose up -d`
again. **Important:** database migrations are **not** automatically reversed —
rolling the app back does not undo schema changes. Before every update the
`migrate` service writes a `mongodump` into the `backups` volume; restore from
there if you need to fully revert data ([BACKUP.md](BACKUP.md)). Always take
your own backup before a major upgrade.

---

## Stopping / removing

```bash
docker compose stop         # pause everything, keep containers and data
docker compose down         # remove containers (your DATA is preserved)
docker compose down -v      # remove containers AND DELETE all data, backups included (destructive!)
```

---

## Where to go next

| Task | Guide |
|---|---|
| Every `.env` setting explained | [ENVIRONMENT.md](ENVIRONMENT.md) |
| Use your own MongoDB / Redis | [EXTERNAL-DATABASES.md](EXTERNAL-DATABASES.md) |
| Back up and restore | [BACKUP.md](BACKUP.md) |
| Corporate LDAP / Active Directory login | [AUTH_SETUP.md](AUTH_SETUP.md) |
| Handle heavy load | [SCALING.md](SCALING.md) |
| Something is wrong | [TROUBLESHOOTING.md](TROUBLESHOOTING.md) |
