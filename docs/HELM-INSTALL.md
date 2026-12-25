# Installing Callman with Helm (Kubernetes / OpenShift)

The Helm chart in [`helm/callman/`](../helm/callman/) is the second supported
deployment option, equivalent to the docker-compose stack: backend API,
scenario and AI workers, migrations, admin panel, UI-test runner, mock server,
storage gateway, and the bundled MongoDB/Redis (or your own). LDAP needs nothing here — it is configured
inside the admin panel (see [AUTH_SETUP.md](AUTH_SETUP.md)).

Works on vanilla Kubernetes (Ingress) and OpenShift (Route, restricted-v2
SCC) from the same chart.

This guide describes Callman on-prem 1.1.0 — Helm chart 1.1.0, backend, admin
panel and UI-test runner 1.1.0, CLI (`callme-cli`) 2.0.1, MCP (`callman-mcp`)
1.0.1. The desktop app is released on its own versions; see
[DESKTOP-APP.md](DESKTOP-APP.md).

---

## 0. Prerequisites

- Kubernetes 1.25+ or OpenShift 4.12+, `kubectl`/`oc`, Helm 3.12+.
- A default StorageClass (bundled Mongo 20Gi, Redis 5Gi, backups 10Gi).
- Access to `registry.meiksense.com` (private images and chart) with the user
  name and token we gave you — or the airgap bundle, section 7.
- Access to Docker Hub for the bundled `mongo:7` and `redis:7-alpine` images,
  unless `global.imageRegistry` points at a mirror that holds them (section 7)
  or you use your own MongoDB and Redis.
- Resource floor: 2 vCPU / 4 GB for the core tier; the UI-test runner (on by
  default) requests 1 GB more per replica, with a 4 GB limit.
- Hostnames and TLS certificates for Callman and the admin panel, plus one for
  the mock server if it gets a domain of its own: which ones and how to name
  them, [NETWORK.md](NETWORK.md#hostnames).

## 1. Namespace and registry access

```bash
kubectl create namespace callman
kubectl -n callman create secret docker-registry callman-pull \
  --docker-server=registry.meiksense.com --docker-username='<REGISTRY_USER>' \
  --docker-password=<ACCESS_TOKEN>
helm registry login registry.meiksense.com -u '<REGISTRY_USER>'   # asks for the token
```

The user name starts with `robot$`: keep the single quotes.

## 2. Secrets

The chart never generates secrets. Create one Secret whose keys are the exact
env names (recommended — works with Vault/SealedSecrets pipelines):

```bash
# The database passwords go into shell variables first, so the same value
# lands in the password and in the URIs without being printed.
MONGO_PW=$(openssl rand -hex 24)
REDIS_PW=$(openssl rand -hex 24)
FULLNAME=callman                 # <fullname>, see below
kubectl -n callman create secret generic callman-secrets \
  --from-literal=JWT_SECRET=$(openssl rand -hex 32) \
  --from-literal=JWT_REFRESH_SECRET=$(openssl rand -hex 32) \
  --from-literal=SESSION_TOKEN_ENCRYPTION_SECRET=$(openssl rand -hex 32) \
  --from-literal=CONNECTION_ENCRYPTION_KEY=$(openssl rand -hex 32) \
  --from-literal=ADMIN_JWT_SECRET=$(openssl rand -hex 32) \
  --from-literal=ADMIN_JWT_REFRESH_SECRET=$(openssl rand -hex 32) \
  --from-literal=ADMIN_BOOTSTRAP_EMAIL=admin@example.com \
  --from-literal=ADMIN_BOOTSTRAP_PASSWORD='<strong password>' \
  --from-literal=MONGO_ROOT_PASSWORD="$MONGO_PW" \
  --from-literal=REDIS_PASSWORD="$REDIS_PW" \
  --from-literal=MONGODB_URI="mongodb://callman:${MONGO_PW}@${FULLNAME}-mongo:27017/callman?authSource=admin" \
  --from-literal=REDIS_URL="redis://:${REDIS_PW}@${FULLNAME}-redis:6379" \
  --from-literal=CALLMAN_MONGODB_URI="mongodb://callman:${MONGO_PW}@${FULLNAME}-mongo:27017/callman?authSource=admin"
unset MONGO_PW REDIS_PW
```

`<fullname>` is the prefix of every resource the chart creates: the release name
when it contains `callman` (release `callman` → `callman-mongo`), otherwise
`<release>-callman` (release `prod` → `prod-callman-mongo`), or
`fullnameOverride` when you set it.

Rules (the same ones `preflight.sh` enforces for compose):

- every `*_SECRET`/`*_KEY` ≥ 32 characters;
- the four backend secrets must be four **different** values;
- `CONNECTION_ENCRYPTION_KEY` is shared by backend and admin panel — one key;
- with an external Mongo/Redis put their URIs in `MONGODB_URI` / `REDIS_URL`
  (syntax and TLS options: [EXTERNAL-DATABASES.md](EXTERNAL-DATABASES.md);
  `host.docker.internal` does not apply in-cluster).

Alternative: inline values under `secrets.values.*` — then the chart renders
the Secret itself and validates all of the above at `helm template` time.

## 3. values file

```yaml
# my-values.yaml
global:
  imagePullSecrets: [callman-pull]
secrets:
  existingSecret: callman-secrets

mongo:  { enabled: true }      # or false + externalMongo.uri
redis:  { enabled: true }      # or false + externalRedis.url
# The UI-test runner, the mock server and the storage gateway are on by
# default; `uiRunner: { enabled: false }` (or storage, mock) leaves one out.

# Kubernetes: an Ingress for the API and one for the admin panel.
backend:
  ingress:
    enabled: true
    className: nginx
    host: callman.example.com
    annotations: { cert-manager.io/cluster-issuer: letsencrypt }
    tls: [{ hosts: [callman.example.com], secretName: callman-tls }]
  # Optional: derived from the host above (https:// with tls). Set it only when
  # users reach the API on another address, e.g. TLS ends at a load balancer.
  # publicApiBaseUrl: https://callman.example.com
admin:
  ingress:
    enabled: true
    className: nginx
    host: callman-admin.example.com
    annotations: { cert-manager.io/cluster-issuer: letsencrypt }
    tls: [{ hosts: [callman-admin.example.com], secretName: callman-admin-tls }]

# OpenShift: Routes instead of the two Ingresses above.
# backend:
#   route: { enabled: true, host: callman.apps.<cluster-domain> }
# admin:
#   route: { enabled: true, host: callman-admin.apps.<cluster-domain> }
```

The mock server and the storage gateway need no values of their own: their
Ingress (or Route) joins the backend's host on `/mock` and `/storage`.

Neither Route nor Ingress is required — with both off, use
`kubectl port-forward` (the chart prints the commands after install) and set
`backend.publicApiBaseUrl` and `storage.publicUrl` to the addresses users
reach. With them on, the hosts for the backend, the admin panel and the mock
server, and a complete Ingress example, are in [NETWORK.md](NETWORK.md#hostnames).

### Public API on a host of its own (optional)

The Public API (`/api/public/v1`, [PUBLIC_API.md](PUBLIC_API.md)) is served by the
backend Ingress / Route like every other `/api` path — nothing to enable. To expose
**only** `/api/public` on an integrations hostname (for the Grafana / SIEM network,
while the main host stays internal), set `publicApi.ingress` (or `publicApi.route`
on OpenShift): `enabled: true`, `host`, and e.g.
`nginx.ingress.kubernetes.io/whitelist-source-range` in `annotations`.

## 4. Install

```bash
helm install callman oci://registry.meiksense.com/callman/charts/callman \
  --version 1.1.0 -n callman -f my-values.yaml
```

What happens: a `callman-migrate-1` Job runs the schema migrations (with a
pre-migration `mongodump` into the `backups` PVC); app pods may
CrashLoopBackOff for a minute until it completes — **that is the migration
gate, not an error**. Then:

```bash
kubectl -n callman get pods           # everything Running/Completed
helm test callman -n callman          # backend + admin /health/ready
```

Then go through [After the install](#after-the-install): the platform is
read-only until the license is in.

With Argo CD or another GitOps tool, point it at the OCI chart
`registry.meiksense.com/callman/charts/callman`, version `1.1.0`, or at this
repository (path `helm/callman`, revision `v1.1.0`).

### Worth knowing before you install

- **`backend.publicApiBaseUrl`.** The address every desktop fetches its
  updates from, the one AI tools sign in on (MCP), and the one the admin
  panel's **Connect desktops** card writes into the IT files and the connect
  link. Empty, the chart derives it from `backend.ingress.host` or
  `backend.route.host` (`https://` when the Ingress has `tls`; a Route always
  has TLS). Set it — scheme and host, no trailing slash, no `/api` — when TLS
  ends in front of the Ingress: the derived `http://` address is refused by
  the macOS updater and the MCP sign-in, and the install notes warn about it.
- **Proxy limits are set for you.** The backend Ingress accepts request
  bodies up to 16 MB (`nginx.ingress.kubernetes.io/proxy-body-size: 16m`:
  imports, fixture files, MCP calls); the admin and storage Ingresses have no
  body limit, for installer and build uploads. All of them, and the Routes,
  carry long timeouts (an OpenShift router otherwise cuts a transfer off after
  30 seconds); the mock Ingress allows 2 MB and 120 seconds. Your own
  `*.route.annotations` / `*.ingress.annotations` win.
  `backend.httpRequestTimeoutMs` defaults to 30 minutes for the same reason.
- **Public API proxy hops.** With an Ingress or a Route in front of the API the
  chart sets `PUBLIC_API_PROXY_HOPS` to 1, so the Public API IP allowlist reads
  the caller's address from `X-Forwarded-For`. With one more proxy in front
  (an L7 load balancer before the ingress controller), set `backend.proxyHops: 2`
  ([PUBLIC_API.md](PUBLIC_API.md)).
- **Mock server.** `<fullname>-mock` serves the public `/mock/*` surface, so
  mock traffic never shares the API's pods. With a backend Ingress, or an
  OpenShift Route with a host, the mock Ingress/Route joins that host on
  `/mock`; for a mock domain of its own set `mock.ingress.host` /
  `mock.route.host`. Without either the mock pods run idle and the API serves
  mocks itself — the NOTES say so ([MOCK-SERVER.md](MOCK-SERVER.md)).
- **UI-test runner.** `<fullname>-ui-runner` runs web UI tests on the server
  (schedules, CI, **Run on server**). On by default; with
  `uiRunner.enabled: false` UI tests run only on testers' desktops
  ([UI-RUNNER.md](UI-RUNNER.md)).
- **Storage gateway.** `<fullname>-storage` serves large files: mobile builds,
  recordings, desktop installers. On by default; it starts without a provider
  and serves files once one is connected under **System → Storage** in the admin panel.
  Its Ingress/Route joins the backend's host on `/storage`, and
  `storage.publicUrl` is derived from that host (see
  [Storage gateway](#storage-gateway)).
- **AI worker.** `<fullname>-ai-worker` runs AI assistant tests
  ([AI-ASSISTANT-TESTS.md](AI-ASSISTANT-TESTS.md)), which can take hours, away
  from the regular workers. One replica by default (100m CPU / 256 Mi
  requested, 1536 Mi limit); values `aiWorker.*`. With
  `aiWorker.enabled: false`, AI assistant test runs answer 503.
- **`INTERNAL_API_SECRET` (recommended).** The admin panel calls the
  backend's internal API with it; without it both use
  `CONNECTION_ENCRYPTION_KEY`. Add it to your Secret (or
  `secrets.values.INTERNAL_API_SECRET`): at least 32 characters, different
  from the four backend secrets. Key rotation and secrets from Vault or a key
  manager: [ENVIRONMENT.md](ENVIRONMENT.md#secrets-from-vault-or-a-cloud-key-manager).
- **Pre-migration dumps.** `migrate.backup.keepCount` and
  `migrate.backup.keepDays` default to `0`, which keeps every dump. We
  recommend 10 dumps and 30 days ([BACKUP.md](BACKUP.md)).
- **Data retention.** `retention.*` (`scenarioReportDays`, `uiTestReportDays`,
  `uiTestResultDays`, `notificationDays`, `workspaceEventDays`) reach the
  migrate Job, the API and the workers alike; `null` keeps the built-in
  windows. Every window in one table:
  [ENVIRONMENT.md](ENVIRONMENT.md#data-retention--every-window-in-one-table).
  Request history retention is set in the admin panel (**Retention** card).
- **Database connection pooling.** Scenario database steps reuse pooled
  connections per pod (`dbPool.*`, on, `maxPerConnection: 10`). Keep
  `pods × dbPool.maxPerConnection` under each test database's connection
  limit (Oracle `PROCESSES`/`SESSIONS`, `max_connections` elsewhere);
  `dbPool.enabled: false` opens one connection per step.
- **Live updates.** Desktops keep one server-sent-events request open
  (`GET /api/realtime/stream`); the backend pods fan events out through Redis
  (`backend.realtimeEnabled`, default `true`). ingress-nginx and OpenShift
  Routes pass the stream as they are; a load balancer in front of the ingress
  must not buffer `/api/realtime/` — check with `scripts/check-realtime.sh`
  ([REALTIME.md](REALTIME.md)). More backend replicas need no sticky sessions.
- **Kafka from the server.** The desktop's Kafka request can publish and
  listen through the backend; then the backend pods need to reach your Kafka
  brokers, as scenario runs already do. Limits: `KAFKA_LISTENER_MAX_*` in
  `backend.extraEnv` ([ENVIRONMENT.md](ENVIRONMENT.md)).
- **Old Oracle (11g).** The Oracle client is installed from the admin panel
  ([ENVIRONMENT.md](ENVIRONMENT.md#connecting-to-old-oracle-databases)), not
  from the chart. After **Apply now** the backend, worker and ui-runner pods
  exit one by one and Kubernetes starts them again, so their restart count goes
  up by one — expected, not a crash loop. No PVC is needed; on OpenShift the
  client directory is writable by the assigned UID.
- **Local storage volume.** `storage.localVolume.enabled` asks for a
  `ReadWriteMany` volume (`storage.localVolume.accessModes`, the default): the
  backend writes and serves desktop installers from it as well as the storage
  gateway, so both mount it. The chart refuses the volume without
  `ReadWriteMany`. Without a StorageClass that offers it, connect S3 or MinIO in
  the admin panel instead; they need no volume ([STORAGE.md](STORAGE.md)).
- **`AUTH_REQUIRE_SESSION_PROOF` (optional, off).** With it on in
  `backend.extraEnv`, a resumed session must be proven with its refresh token,
  not only the device id. Every 1.1.0 desktop supports it.

### After the install

In this order:

1. **License.** Open the admin panel, sign in with the bootstrap credentials,
   change the password, and paste the license certificate under
   **System → License**. Callman is read-only until then.
2. **Storage.** Under **System → Storage**, connect S3 or MinIO — or use the
   *Local volume* provider on a `ReadWriteMany` volume (above). Desktop
   installers are kept there, so no desktop version can be published before
   it ([STORAGE.md](STORAGE.md)).
3. **A desktop version.** **Desktop app → Get a new version**: **Check for
   updates** (or **Upload a build** on a server without internet), then
   **Publish** ([DESKTOP-APP.md](DESKTOP-APP.md)).
4. **The computers.** **Desktop app → Install and connect**: the installers'
   download links, and the **Connect desktops** card, which points every
   computer at this server (IT files, or a link to send people).
5. **Sign-in.** **System → Authentication**: LDAP / Active Directory, single
   sign-on, self-registration ([AUTH_SETUP.md](AUTH_SETUP.md)).
6. **Proxy hops.** With more than one proxy in front of the API, set
   `backend.proxyHops` to their number (above).

## 5. Upgrade / rollback

```bash
helm upgrade callman oci://registry.meiksense.com/callman/charts/callman \
  --version <new chart version> -n callman -f my-values.yaml
```

- Each revision runs a fresh migrate Job (idempotent, redlock-serialized).
- Backend/admin roll with `maxUnavailable: 0` — no downtime.
- **Migrations are irreversible.** `helm rollback callman` restores the
  previous images, but if the upgrade applied a migration you must also
  restore the automatic pre-upgrade dump (the migrate Job writes one to the
  `<fullname>-backups` PVC before it migrates). A restore replaces the current
  data — take a fresh dump first if anything since the upgrade matters.

```bash
NS=callman
REL=callman                                  # your Helm release name
FULL=$(kubectl -n $NS get deploy -l app.kubernetes.io/instance=$REL,app.kubernetes.io/component=backend \
         -o jsonpath='{.items[0].metadata.name}'); FULL=${FULL%-backend}
# Run the restore with the image, pull secret and Secret your pods already use
# (in an air-gapped cluster that is your internal registry, not Docker Hub).
IMAGE=$(kubectl -n $NS get deploy $FULL-backend -o jsonpath='{.spec.template.spec.containers[0].image}')
PULL=$(kubectl -n $NS get deploy $FULL-backend -o jsonpath='{.spec.template.spec.imagePullSecrets[0].name}')
PULLS="[]"; [ -n "$PULL" ] && PULLS="[{name: $PULL}]"
SECRET=$(kubectl -n $NS get deploy $FULL-backend -o jsonpath='{.spec.template.spec.containers[0].envFrom[?(@.secretRef)].secretRef.name}')

# 1. Stop everything that writes. Note the replica counts first.
kubectl -n $NS get deploy -l app.kubernetes.io/instance=$REL
kubectl -n $NS scale deploy -l app.kubernetes.io/instance=$REL --replicas=0

# 2. A throwaway pod with the backups PVC and the real MONGODB_URI.
#    On OpenShift delete the runAsUser and fsGroup lines (the SCC assigns them).
kubectl -n $NS apply -f - <<YAML
apiVersion: v1
kind: Pod
metadata:
  name: callman-restore
spec:
  restartPolicy: Never
  imagePullSecrets: $PULLS
  securityContext:
    runAsNonRoot: true
    runAsUser: 1000
    fsGroup: 1000
    seccompProfile: { type: RuntimeDefault }
  containers:
    - name: restore
      image: $IMAGE
      command: ["sleep", "3600"]
      env:
        - name: MONGODB_URI
          valueFrom: { secretKeyRef: { name: $SECRET, key: MONGODB_URI } }
      securityContext:
        allowPrivilegeEscalation: false
        capabilities: { drop: [ALL] }
      volumeMounts: [{ name: backups, mountPath: /backups }]
  volumes:
    - name: backups
      persistentVolumeClaim: { claimName: $FULL-backups }
YAML
kubectl -n $NS wait --for=condition=Ready pod/callman-restore --timeout=5m

# 3. Pick the dump taken just before the upgrade and restore it.
kubectl -n $NS exec callman-restore -- ls -l /backups
kubectl -n $NS exec callman-restore -- sh -c \
  'mongorestore --uri="$MONGODB_URI" --archive=/backups/callman-backup-<stamp>.archive.gz --gzip --drop'
kubectl -n $NS delete pod callman-restore

# 4. Roll the release back (it brings the Deployments back to their replica
#    counts), then scale up anything still at 0 — e.g. an HPA-managed worker.
helm -n $NS history $REL
helm -n $NS rollback $REL <previous revision>
kubectl -n $NS get deploy -l app.kubernetes.io/instance=$REL
```

  If the pod stays `Pending` with a `Multi-Attach` error, the ReadWriteOnce
  backups volume is still attached to a finished migrate Job's node: delete
  that Job (`kubectl -n $NS delete job -l app.kubernetes.io/instance=$REL,app.kubernetes.io/component=migrate`)
  and the pod schedules.

The `backups` PVC carries `helm.sh/resource-policy: keep` — it survives even
`helm uninstall`.

## 6. Scaling

| compose | helm |
| --- | --- |
| `docker compose up -d --scale worker=3` | `--set worker.replicaCount=3` |
| `scripts/autoscale-worker.sh` (cron) | `worker.keda.enabled=true` (queue-based, needs KEDA) or `worker.hpa.enabled=true` (CPU-based) |
| ui-runner replicas | `uiRunner.replicaCount` / `uiRunner.hpa.enabled` |
| storage gateway replicas | `storage.replicaCount` (stateless — no shared volume needed) |
| `BULLMQ_WORKER_CONCURRENCY` | `worker.concurrency` |

Worker scale-out is safe (shared BullMQ queue + per-schedule redlock — see
[SCALING.md](SCALING.md)). `admin.replicaCount > 1` additionally requires
`admin.extraEnv.RELEASE_REMINDERS_ENABLED: "false"` (the chart enforces it).
The team-KPI engine needs nothing: replicas share a lease in MongoDB, so only
one computes at a time.
UI-runner: budget ~4 GiB memory per replica at concurrency 2 (the chart
default limit); its in-memory `/dev/shm` (`uiRunner.shmSize`, default 1Gi)
counts against the container memory limit.

Memory knobs: every Node container gets a V8 heap cap from
`backend.heapMb` / `worker.heapMb` / `uiRunner.heapMb` (rendered as
`NODE_OPTIONS=--max-old-space-size`) — keep it ~25% under the container's
memory limit — and a per-replica Mongo pool from `*.mongoPool`. The worker
runs at `worker.concurrency: 20` by default; raise it together with
`worker.heapMb` and the memory limit. `worker.shutdownTimeoutMs` (120 s) and
`uiRunner.drainTimeoutMs` (120 s, up to 900000) are the
rollout drain budgets — the pods' `terminationGracePeriodSeconds` derive from
them. The backend pods read the same shared `SHUTDOWN_TIMEOUT_MS` as the worker,
so their grace period is at least `worker.shutdownTimeoutMs` + 15 s;
`backend.terminationGracePeriodSeconds` (45) only acts as a floor.

Every app Deployment carries `checksum/config` (and, when the chart renders the
Secret, `checksum/secret`) pod annotations, so a `helm upgrade` that changes a
value or an inline secret rolls the pods onto it. With `secrets.existingSecret`
the chart cannot see the Secret's content: after rotating a key there, run
`kubectl -n callman rollout restart deployment`.

The bundled MongoDB and Redis request `100m`/`256Mi` and `50m`/`64Mi`
(`mongo.resources`, `redis.resources`) and set no limits; size the requests for
your data, or set them to `null` to drop them.

### Storage gateway

The gateway is stateless, so `storage.replicaCount` scales without any shared
volume — the one exception being the *Local volume* provider, where every
replica and the backend mount the same PVC, so
`storage.localVolume.accessModes` must include `ReadWriteMany` (the chart
refuses anything else).

It is on by default and needs no exposure values. With no
`storage.ingress.host` of its own, its Ingress joins the backend's host on
`/storage`: `storage.ingress.enabled: ""` follows `backend.ingress.enabled`,
and the class, host and TLS default to the backend's. On OpenShift
`storage.route` follows `backend.route` the same way (the chart rejects an
Ingress and a Route at once). `storage.publicUrl` is derived from that host —
`https://` when the Ingress has TLS, or for a Route. The chart sets the
annotations large files need (nginx: no body limit, no request buffering,
30-minute timeouts; OpenShift: `haproxy.router.openshift.io/timeout: 1h`);
your own `storage.ingress.annotations` / `storage.route.annotations` win.

A host of its own:

```yaml
storage:
  ingress:
    host: files.callman.example.com
    tls: [{ hosts: [files.callman.example.com], secretName: callman-files-tls }]
```

Set `storage.publicUrl` only when clients reach the gateway on another address
(TLS ends at a load balancer, say). With no address at all the download links
are relative, desktops and CI cannot use them, and the install notes say so.
`storage.enabled: false` leaves the gateway out.

Where the files actually go is **not** chart configuration: connect your S3 /
MinIO / FileNet in the admin panel under **System → Storage**. See
[STORAGE.md](STORAGE.md).

## 7. Airgap installation

On an internet host with docker, helm and cosign, logged in to
registry.meiksense.com (`docker login` and `helm registry login`), in a checkout
of the release tag:

```bash
scripts/helm-airgap-bundle.sh --platform linux/amd64
# -> dist/callman-helm-airgap-<version>.tar.gz
```

The script checks the three Callman images and the chart against
`cosign.pub` before it packs them, and pulls the signed chart from
`oci://registry.meiksense.com/callman/charts/callman`.

Inside your network:

```bash
mkdir -p bundle
tar -xzf callman-helm-airgap-<version>.tar.gz -C bundle && cd bundle
./helm-airgap-load.sh registry.corp.internal     # verifies checksums, loads, retags, pushes
helm install callman ./callman-<version>.tgz -n callman --create-namespace \
  --set global.imageRegistry=registry.corp.internal -f my-values.yaml
```

`global.imageRegistry` re-points **every** image (app + bundled mongo/redis)
at the internal registry. Telegram error reporting stays disabled by default,
so no outbound internet is needed.

## 8. OpenShift notes

- The chart runs under the default **restricted-v2 SCC**: no pinned UIDs, no
  privilege escalation, all capabilities dropped. App images already run as
  non-root users.
- Bundled Mongo/Redis run under an SCC-assigned arbitrary UID with the
  SCC-injected `fsGroup` making the data volumes writable. If your cluster
  policy blocks that, either grant `anyuid` to the release ServiceAccount or
  (the usual posture in regulated environments) use external databases.
- TLS: `route.tls.termination: edge` (default) terminates at the router;
  `reencrypt`/`passthrough` are available if you front the pods with your own
  certs.

## 9. Private CA certificates

Compose's `./certs` directory maps to:

```yaml
certs:
  files:
    mongo-ca.pem: |
      -----BEGIN CERTIFICATE-----
      ...
```

(or `certs.existingConfigMap`). Mounted read-only at `/certs` in every app
container, so URIs like `...&tls=true&tlsCAFile=/certs/mongo-ca.pem` work
exactly as documented in [EXTERNAL-DATABASES.md](EXTERNAL-DATABASES.md).

## 10. `.env` → values mapping

| compose `.env` | chart values |
| --- | --- |
| `CALLMAN_VERSION` | chart `appVersion` (override: `backend.image.tag`) |
| `CALLMAN_ADMIN_VERSION` (optional) | `admin.image.tag` (empty = `appVersion`) |
| `CALLMAN_PORT` | `backend.port` |
| `COMPOSE_PROFILES=bundled-mongo` | `mongo.enabled: true` |
| `COMPOSE_PROFILES=bundled-redis` | `redis.enabled: true` |
| `COMPOSE_PROFILES=ui-runner` | `uiRunner.enabled: true` (the default) |
| `COMPOSE_PROFILES=storage` | `storage.enabled: true` (the default) |
| `MONGO_ROOT_USERNAME` | `mongo.auth.rootUsername` |
| `MONGO_ROOT_PASSWORD` | Secret key `MONGO_ROOT_PASSWORD` |
| `REDIS_PASSWORD` | Secret key `REDIS_PASSWORD` |
| `MONGODB_URI` | `externalMongo.uri` or Secret key `MONGODB_URI` |
| `REDIS_URL` | `externalRedis.url` or Secret key `REDIS_URL` |
| `JWT_SECRET`, `JWT_REFRESH_SECRET`, `SESSION_TOKEN_ENCRYPTION_SECRET`, `CONNECTION_ENCRYPTION_KEY` | Secret keys, same names |
| `ADMIN_JWT_SECRET`, `ADMIN_JWT_REFRESH_SECRET` | Secret keys, same names |
| `ADMIN_BOOTSTRAP_EMAIL` / `ADMIN_BOOTSTRAP_PASSWORD` | Secret keys, same names |
| `CALLMAN_ADMIN_PORT` | fixed 5100 in-cluster (expose via Route/Ingress) |
| `CALLMAN_BACKEND_API_URL` | `admin.backendApiUrl` (default: in-cluster backend service — leave empty) |
| `CALLMAN_MONGODB_URI` | `admin.mongodbUri` (default: backend's URI) |
| `CALLMAN_DB_WRITE_ENABLED` | `admin.dbWriteEnabled` |
| `CORS_ORIGINS` | `admin.corsOrigins` |
| `RATE_LIMIT_MAX` | `admin.rateLimitMax` |
| `BULLMQ_WORKER_CONCURRENCY` | `worker.concurrency` |
| `WORKER_HEALTH_PORT` | `worker.healthPort` |
| `SHUTDOWN_TIMEOUT_MS` | `worker.shutdownTimeoutMs` (worker grace period derives from it); `uiRunner.drainTimeoutMs` for the ui-runner; `storage.drainTimeoutMs` for the gateway; `mock.drainTimeoutMs` for the mock server |
| `NODE_OPTIONS` (`--max-old-space-size`) | `backend.heapMb` / `worker.heapMb` / `uiRunner.heapMb` / `storage.heapMb` / `mock.heapMb` |
| `MONGODB_MAX_POOL_SIZE` / `MONGODB_MIN_POOL_SIZE` | `backend.mongoPool` / `worker.mongoPool` / `uiRunner.mongoPool` / `storage.mongoPool` / `mock.mongoPool` |
| `RATE_LIMIT_STORE` | fixed `redis` (Redis is always present) |
| `UV_THREADPOOL_SIZE` | fixed `8` |
| `BULLMQ_LOCK_DURATION_MS` | fixed `120000` |
| `UITEST_WORKER_CONCURRENCY` | `uiRunner.concurrency` |
| `UITEST_RUN_MAX_DURATION_MS` | `uiRunner.runMaxDurationMs` |
| `UITEST_BROWSER_CHANNEL` | fixed `bundled` on the ui-runner |
| `CALLMAN_STORAGE_PORT` | `storage.port` |
| `CALLMAN_STORAGE_HEALTH_PORT` | `storage.healthPort` |
| `CALLMAN_STORAGE_PUBLIC_URL` | `storage.publicUrl`; derived from the storage Ingress/Route host when empty |
| `STORAGE_MAX_UPLOAD_BYTES` | `storage.maxUploadBytes` |
| `METRICS_ENABLED` | `backend.metricsEnabled` |
| `REALTIME_ENABLED` | `backend.realtimeEnabled` |
| `CLIENT_ORIGIN` | `backend.clientOrigin` |
| `PUBLIC_API_BASE_URL` | `backend.publicApiBaseUrl`; derived from the backend Ingress/Route host when empty |
| `PUBLIC_API_PROXY_HOPS` | `backend.proxyHops`; `1` when the backend has an Ingress or a Route, else `0` |
| `MOCK_PUBLIC_BASE_URL` | `mock.publicUrl` (`backend.mockPublicBaseUrl` means the same; `mock.publicUrl` wins); derived from the mock Ingress/Route host when unset |
| `MOCK_SERVE_ON_API` | derived: `false` when an Ingress/Route sends `/mock/*` to the mock pods |
| `CALLMAN_MOCK_PORT` / `CALLMAN_MOCK_HEALTH_PORT` | `mock.port` / `mock.healthPort` |
| `MOCK_IP_RATE_LIMIT_PER_SECOND` | `mock.ipRateLimitPerSecond` |
| `MOCK_MAX_RESOURCES_PER_MOCK` | `mock.limits.maxResourcesPerMock` |
| `MOCK_MAX_RECORDS_PER_RESOURCE` / `MOCK_MAX_RECORDS_PER_NAMESPACE` | `mock.limits.maxRecordsPerResource` / `mock.limits.maxRecordsPerNamespace` |
| `MOCK_MAX_RECORD_BYTES` / `MOCK_MAX_SEED_BYTES` | `mock.limits.maxRecordBytes` / `mock.limits.maxSeedBytes` |
| `MOCK_MAX_SESSIONS_PER_MOCK` / `MOCK_SESSION_IDLE_TTL_MINUTES` | `mock.limits.maxSessionsPerMock` / `mock.limits.sessionIdleTtlMinutes` |
| `MOCK_MAX_DATA_OPS_PER_REQUEST` / `MOCK_DATA_QUERY_TIMEOUT_MS` | `mock.limits.maxDataOpsPerRequest` / `mock.limits.dataQueryTimeoutMs` |
| `MOCK_MAX_IMPORT_BYTES` | `mock.limits.maxImportBytes` |
| `SCENARIO_REPORT_RETENTION_DAYS` / `UITEST_REPORT_RETENTION_DAYS` / `UITEST_RESULT_RETENTION_DAYS` / `NOTIFICATION_RETENTION_DAYS` / `WORKSPACE_EVENT_RETENTION_DAYS` | `retention.scenarioReportDays` / `retention.uiTestReportDays` / `retention.uiTestResultDays` / `retention.notificationDays` / `retention.workspaceEventDays` (shared env, so the migrate Job applies them; `null` = backend default). A window set only in `backend.extraEnv` does not reach the migrate Job, which is what applies it. All windows: [ENVIRONMENT.md § Data retention](ENVIRONMENT.md#data-retention--every-window-in-one-table) |
| `SKIP_MIGRATION_BACKUP` | `migrate.backup.enabled: false` |
| `MONGODB_BACKUP_DIR` | fixed `/backups` on the backups PVC |
| any other [ENVIRONMENT.md](ENVIRONMENT.md) var | `backend.extraEnv` / `worker.extraEnv` / `aiWorker.extraEnv` / `uiRunner.extraEnv` / `storage.extraEnv` / `mock.extraEnv` / `admin.extraEnv` |

## 11. Troubleshooting quick hits

- **Pods CrashLoopBackOff right after install/upgrade** — check
  `kubectl logs job/<fullname>-migrate-<revision>`; the apps gate on it.
- **`/health/ready` 503** — Mongo or Redis unreachable; the response body
  names the failing check.
- **Bundled Mongo auth failures after changing the password** — root
  credentials only apply to an **empty** volume (same drift as compose, see
  [TROUBLESHOOTING.md](TROUBLESHOOTING.md)); fix the URI or reset the PVC.
- **UI-runner OOMKilled** — raise `uiRunner.resources.limits.memory`
  (remember `/dev/shm` counts against it) or lower `uiRunner.concurrency`.
- **Worker / ui-runner restarts with nothing in the logs** — that is the
  kernel OOM killer: check `kubectl describe pod` for `OOMKilled`, then raise
  the memory limit AND the matching `heapMb` (or lower `worker.concurrency`).
  A restart with `Uncaught exception` / `shutdown timed out` in the logs is a
  code path, not memory — file it with the log line.
- **Image pull errors on OpenShift** — confirm the pull secret is in the
  release namespace and listed under `global.imagePullSecrets`.
