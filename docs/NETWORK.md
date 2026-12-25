# Network requirements

What has to reach what, and which optional features go to the internet. Use it for
the firewall request and for the security review. Everything not listed can stay
closed.

## Hostnames

Decide the hostnames before you install. Callman needs **two**, a **third** is
recommended, and two more are optional. Fix them before users start: they end up
in the desktops' server profiles, in the IT files and connect links the admin
panel generates, in the desktop update feed and in every published mock URL.
Changing one later means touching all of those.

| Host | Example | Who reaches it | Needed | Helm values | Compose / your proxy |
| --- | --- | --- | --- | --- | --- |
| **Callman** (backend API) | `callman.corp.internal` | Desktops, the `callme` CLI, `callman-mcp`, CI agents, Grafana; desktops download their updates from it | **Yes** | `backend.ingress.host` (`backend.publicApiBaseUrl` is derived from it) | Host → `:8080`, `PUBLIC_API_BASE_URL` |
| **Admin panel** | `callman-admin.corp.internal` | Callman administrators' browsers only; desktop installer uploads (up to 2 GB) go here | **Yes** | `admin.ingress.host` | Host → `:5100` |
| **Mock server** | `callman-mock.corp.internal` | Applications under test, CI, load generators; mocks are called **anonymously** | Recommended | `mock.ingress.host` | Host → `:8082`, `MOCK_PUBLIC_BASE_URL`, `MOCK_SERVE_ON_API=false` |
| Public API (integrations) | `callman-api.corp.internal` | Only the monitoring / SIEM network, only `/api/public` ([PUBLIC_API.md](PUBLIC_API.md)) | Optional | `publicApi.ingress.host` | Host → `:8080`, `/api/public/` only |
| Storage gateway | none: path `/storage` on the Callman host | Desktops and CI that upload or download large files ([STORAGE.md](STORAGE.md)) | With the storage gateway (on by default in Helm) | none: it joins `backend.ingress.host` on `/storage`, and `storage.publicUrl` is derived | `/storage/` on the Callman host → `:8081`, `CALLMAN_STORAGE_PUBLIC_URL` |

The worker, AI worker, UI-test runner, MongoDB and Redis need no hostname: nothing
outside the cluster or host calls them. On OpenShift use the same keys under
`route` instead of `ingress`.

**Why separate hosts.**

- **The admin panel has a host of its own** so that you can keep it reachable only
  from the admins' network or VPN while desktops still reach the API.
- **Mocks get a host of their own** so that anonymous traffic from the systems under
  test stays off the API's hostname and can have its own firewall, WAF and TLS
  policy. Without a mock host, the chart serves mocks on
  `callman.corp.internal/mock/…`, which works too ([MOCK-SERVER.md](MOCK-SERVER.md)).
  Moving to a mock host later changes every mock URL. Old URLs get a `307`
  redirect, but not every client follows redirects.

**How to name them.**

- **One prefix and one level: `callman`, `callman-admin`, `callman-mock`.** A
  company wildcard certificate for `*.corp.internal` then covers all of them.
  Nested names such as `admin.callman.corp.internal` need a certificate of their
  own for `*.callman.corp.internal`.
- **Keep the main host short and leave `api` out of it.** Users type it into the
  desktop's first-run screen.
- **For test and production side by side, put the environment right after the
  product:** `callman-test`, `callman-test-admin`, `callman-test-mock`.
- **Use HTTPS on every host.** The macOS updater refuses `http://`. If the
  certificates come from an internal CA, the workstations must trust that CA
  (MDM / GPO).
- **On OpenShift, set the Route hosts to these names** rather than the generated
  `*.apps.<cluster-domain>` ones, so that moving to another cluster does not
  change them.

Helm example with ingress-nginx:

```yaml
backend:                        # publicApiBaseUrl is derived from this host
  ingress:
    enabled: true
    className: nginx
    host: callman.corp.internal
    tls: [{ hosts: [callman.corp.internal], secretName: callman-tls }]
admin:
  ingress:
    enabled: true
    className: nginx
    host: callman-admin.corp.internal
    tls: [{ hosts: [callman-admin.corp.internal], secretName: callman-admin-tls }]
mock:
  ingress:                      # enabled follows backend.ingress
    host: callman-mock.corp.internal
    tls: [{ hosts: [callman-mock.corp.internal], secretName: callman-mock-tls }]
# storage: nothing to set — its Ingress joins callman.corp.internal on /storage
```

## Inbound (to the Callman host)

| Port | Service | Who connects | Notes |
| --- | --- | --- | --- |
| `8080` (`CALLMAN_PORT`) | Backend API | Desktops, the `callme` CLI, `callman-mcp`, CI agents | Put it behind your TLS proxy (443). Plain HTTP is published on all interfaces by default; bind or firewall it. |
| `5100` (`CALLMAN_ADMIN_PORT`) | Admin panel | Admin workstations | Restrict to an admin segment or VPN. The Swagger page (`/admin/docs`) is off in production unless `ADMIN_API_DOCS_ENABLED=true`. |
| `8081` (`CALLMAN_STORAGE_PORT`) | Storage gateway | Desktops, CI | Compose: only with the `storage` profile. Put it behind your proxy as `/storage/` on the API host. |
| `8082` (`CALLMAN_MOCK_PORT`) | Mock server (`/mock/*`) | Applications under test, CI, load generators — anything that calls a user's mock API | Public by design: mocks are called anonymously. Put it behind your proxy as its own domain or as `/mock/` on the API host ([MOCK-SERVER.md](MOCK-SERVER.md)). |

Keep these paths **off the user-facing proxy**: `/ops/*` and `/metrics` (no
authentication; `/ops/license` returns the licensee's name and seat counts) and
`/api/internal/*` (service to service). Let monitoring reach them on the internal
address. Example (nginx):

```nginx
location ~ ^/(ops|metrics|api/internal)(/|$) { return 404; }   # user-facing server block
```

Behind a proxy, raise the body-size and timeout limits for desktop installer uploads,
set `PUBLIC_API_BASE_URL` to the public address ([DESKTOP-APP.md](DESKTOP-APP.md)), and
set `PUBLIC_API_PROXY_HOPS` to the number of proxies in front of the backend
(`1` for one reverse proxy; [ENVIRONMENT.md](ENVIRONMENT.md#public-urls)).

### The MCP endpoint

AI tools (Claude Code, Cursor and others) can connect to Callman by URL, without
`callman-mcp`. The backend serves `POST /api/v1/mcp` (streamable HTTP, JSON
responses) and the OAuth sign-in the tools use, `/api/v1/oauth/*` and
`/.well-known/oauth-*`; the user approves the sign-in in the desktop app. These
paths go to the backend on the Callman host:

- do not block or rewrite them;
- keep the proxy's read timeout above 45 seconds: a tool that waits for a run
  answers within `MCP_TOOL_WAIT_CEILING_SECONDS` (45 by default,
  [ENVIRONMENT.md](ENVIRONMENT.md#mcp-endpoint-ai-tools));
- the sign-in needs `PUBLIC_API_BASE_URL` on `https://`.

The Helm chart's backend Ingress and Route already send these paths to the backend
with long timeouts.

## Outbound from the Callman host

| Destination | Why | Required? |
| --- | --- | --- |
| Your MongoDB, Redis (if external) | Data, queue | Yes |
| Your LDAP / AD on `636` | Sign-in | If LDAP is used |
| Your mail server on `25` / `465` / `587` | Email delivery: sign-in codes and the notifications an admin switches on — from the backend and the worker; the admin panel connects for **Save & connect** / **Send a test email** ([EMAIL.md](EMAIL.md)) | If email delivery is set up |
| Your identity provider over HTTPS (OIDC discovery, token and JWKS endpoints) | Single sign-on — the backend checks the sign-in with the IdP. SAML needs no outbound call: the browser carries the signed response ([AUTH_SETUP.md](AUTH_SETUP.md#9-single-sign-on-sso-oidc-and-saml-20)) | If OIDC SSO is used |
| The systems under test, Kafka brokers, Redis | Scenario and schedule runs execute **on the host** | Yes: this is the job. There is no allow-list in the product, restrict at the firewall. The backend refuses the cloud instance-metadata service (`169.254.169.254` & co., `OUTBOUND_DENY_CIDRS` in [ENVIRONMENT.md](ENVIRONMENT.md)) for HTTP calls; the UI runner's **browser** is not covered — on a cloud VM or managed Kubernetes, also deny `169.254.169.254` egress for the `callman-ui-runner` container / pod (firewall or NetworkPolicy) |
| The databases your tests query (Oracle, PostgreSQL, MySQL, SQL Server, MongoDB) | Server runs, schedules and UI-test database steps connect from the worker and the UI-test runner; the server side of every connection test from the backend | When teams test databases. Ports and every test message: [DATABASE-CONNECTIONS.md](DATABASE-CONNECTIONS.md) |
| Your object storage (S3 / MinIO / FileNet) | Large files, desktop installers | Once a provider is connected under **System → Storage** |
| The new Callman server's API address (HTTPS) | The admin panel's **Migration** page: the old server's backend pushes its copy there ([SERVER-MIGRATION.md](SERVER-MIGRATION.md)) | Only while moving to another server |
| `registry.meiksense.com` (or your registry) | Pulling the Callman images and the chart | Install and upgrade only; none with an air-gap bundle ([INSTALL.md](INSTALL.md)) |
| Docker Hub (`registry-1.docker.io`, `auth.docker.io`, `production.cloudflare.docker.com`) | Pulling the bundled `mongo:7` and `redis:7-alpine` images | Install and upgrade only, with the bundled databases; none when Helm's `global.imageRegistry` points at a mirror that holds them, or with an air-gap bundle |
| `api.telegram.org` | Error forwarding | Only if `TELEGRAM_ENABLED=true`; off by default |
| The AI providers on the server: the company key (**AI settings → Company AI**), your AI connections (**AI settings → Group connections**) and the providers of users' personal keys — `api.openai.com`, `api.anthropic.com`, `generativelanguage.googleapis.com`, `api.deepseek.com`, or an OpenAI-compatible server someone names | AI assistants, the AI node, and AI Testing steps that run on one of these (a screenshot and the page structure go with each step) | Only if configured; turn sources off in the AI policy ([AI-POLICY.md](AI-POLICY.md)) or switch the `ai*` flags off. To send all of it through your proxy / DLP instead of opening these hosts, set `AI_PROXY_URL` (and `AI_NO_PROXY` for model servers on your network) — [ENVIRONMENT.md](ENVIRONMENT.md#ai-calls-through-your-proxy) |
| Slack webhook | Notification connections | Only if someone creates one |
| An OpenAPI URL in **AI Knowledge** | The backend and worker fetch the definition (and re-fetch it daily if set so) | Only if an admin adds a source by URL; uploading the file instead needs no network ([AI-KNOWLEDGE.md](AI-KNOWLEDGE.md)) |
| `download.oracle.com` | Oracle Instant Client for Oracle 11g | Only when an admin clicks **Download from Oracle**; uploading the package instead needs no internet |
| `api.github.com`, `github.com`, `objects.githubusercontent.com`, `release-assets.githubusercontent.com` | **Check for updates** on the admin panel's Desktop app page: the list of our releases and the desktop installers | Only when an admin presses it; uploading the build folder instead needs no internet. Through a proxy: `DESKTOP_UPDATES_PROXY_URL` — [ENVIRONMENT.md](ENVIRONMENT.md#desktop-updates-from-github) |

## Outbound from a user's workstation (desktop app)

| Destination | Why |
| --- | --- |
| Your Callman backend | API, request history, crash reports, the hourly update check |
| The systems under test | Requests run on the workstation |
| The databases users test | Requests' database steps, the scenario builder's **Run**, UI tests run in the app, schema import and the desktop side of connection tests connect from the workstation ([DATABASE-CONNECTIONS.md](DATABASE-CONNECTIONS.md)) |
| `download.oracle.com` | The Oracle client for Oracle 11g, once per machine when a user installs it — only if your server has no package for that platform under **Desktop app → Database drivers** |
| Model providers, when a user picks an AI connection that runs on their computer: a subscription they signed in to in the app — Claude (`claude.com` for the sign-in page, `platform.claude.com` for its token, `api.anthropic.com`), ChatGPT (`auth.openai.com`, `chatgpt.com`), Gemini (`accounts.google.com`, `oauth2.googleapis.com`, `www.googleapis.com`, `cloudcode-pa.googleapis.com`) — an API key kept on the computer (`api.openai.com`, `api.anthropic.com`, `generativelanguage.googleapis.com`), or an AI CLI's own hosts. | AI features on that connection; for **AI Testing** a screenshot and the page structure go with each step. Connections on the Callman server (company key, AI connections, personal keys) go through the backend instead (row above). A model the user runs (Ollama) is reached at the address they set, `localhost:11434` by default |
| The Playwright CDN (`cdn.playwright.dev`) | Only for web UI tests and web **AI Testing** in **Firefox** or **Safari (WebKit)**, and Chrome tests on a workstation without Google Chrome (they run on Chrome for Testing): that engine (with FFmpeg for Firefox, and winldd on Windows) is downloaded once per machine (~100 MB) the first time a test picks it. Chrome runs on the installed Google Chrome download nothing. A build your Callman server hosts (**Desktop app → Modules → Browser engines for web tests**) comes from the server instead; only what it does not host comes from the CDN ([DESKTOP-APP.md §10](DESKTOP-APP.md#10-desktop-modules)) |
| `api.figma.com` | Figma import / visual compare, only with a Figma token |

AI Testing downloads nothing else: it runs in the desktop app's own code (no
Python runtime, no agent app). On an Android device it installs only a small
Callman keyboard to type with, which ships inside the desktop app.

**The mobile UI-test engine is part of the desktop app**, and the iOS
simulator driver is built on the Mac from the app's own sources: neither is
downloaded. **Browser engines can come from your Callman server**: an admin
uploads them under **Desktop app → Modules → Browser engines for web tests**
([DESKTOP-APP.md](DESKTOP-APP.md#10-desktop-modules)), and a desktop downloads
a hosted build from the backend over the user's session and keeps it only when
its SHA-256 matches.

**TLS inspection.** Behind a proxy that re-signs HTTPS with a company certificate,
the desktop's AI requests that fail the certificate check are retried through the
operating system's network stack, which verifies against the OS certificate store
and uses the system proxy — so a company root installed
there by IT is trusted with nothing else to configure. A certificate failure is
reported as one. To keep AI Testing
off, switch the **AI Testing** feature flag off in the admin panel (**System → Feature flags**); it
hides the studio in the desktop app.

The desktop sends each run's resolved request and response to your backend as
request history. Switch the `history` feature flag off if that is not acceptable, and
keep production secrets in environment values and managed connections.

## From CI agents and engineers' laptops

| Tool | Reaches |
| --- | --- |
| `callme` | The Callman API address you set (`CALLME_API_URL`) and, for `callme run` / `perf run`, the systems under test — for `callme run`, also the databases its DB steps query |
| `callman-mcp` | The Callman API address (`CALLMAN_API_URL`); tool output, including response-body previews, goes to the language model of the AI tool in use |
| An AI tool connected by URL | The server's MCP endpoint, `<Callman host>/api/v1/mcp`, and its OAuth sign-in on the same host ([above](#the-mcp-endpoint)); tool output goes to the tool's language model |

Both CLIs need the address set: `callme` stops with a usage error without
`--api-url` / `CALLME_API_URL`, and `callman-mcp` does not start without
`CALLMAN_API_URL`.
The CLI has no proxy or CA flags; use Node.js's (`NODE_EXTRA_CA_CERTS=/path/ca.pem`
for a private CA).

## Air-gapped installs

Compose: `scripts/compose-airgap-bundle.sh` on an internet-connected host builds one
tarball (images plus deployment files); `scripts/compose-airgap-load.sh` loads it on
the isolated host. Helm: `scripts/helm-airgap-bundle.sh` / `helm-airgap-load.sh`
([HELM-INSTALL.md](HELM-INSTALL.md)). The `callme-cli` and `callman-mcp` packages can
be carried the same way with `npm pack`.
