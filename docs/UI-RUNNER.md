# UI-test runner — scheduled web UI tests on your server

The **ui-runner** is the service that executes your team's **web UI test
flows** (authored in the Callman desktop app) on this server, in a headless
Chrome, on the schedules your team sets. Results — every step, the error, and
a screenshot of the failing page — appear in the desktop app's History and in
the admin panel under **Testing → UI tests**.

It ships as a **separate container image** (~2 GB — it carries a real
browser; the normal backend image cannot). It runs by default: on Docker
Compose through the `ui-runner` profile that `.env.example` turns on, in the
Helm chart through `uiRunner.enabled` (`false` leaves it out). With the runner
off, everything else works — users who try to create a UI-test schedule see
"UI runner unavailable".

## Requirements

- **~2 GB free disk** for the image, **~2 GB free RAM per replica**.
- Nothing else: it uses the same MongoDB, Redis and `.env` as the backend —
  bundled or your own, no difference. (Your Redis must already be
  `maxmemory-policy=noeviction`, which the worker requires anyway.)

## Check it on Docker Compose

On Helm there is nothing to set up; the values are `uiRunner.*`
([HELM-INSTALL.md](HELM-INSTALL.md)). On Compose, all steps happen in your
`mks-callman-deployment` folder.

```bash
# 1. The ui-runner service is defined in docker-compose.yml already; nothing to fetch.

# 2. In .env, keep "ui-runner" on the profiles line (.env.example has it):
#      bundled databases:  COMPOSE_PROFILES=bundled-mongo,bundled-redis,ui-runner,storage
#      your own databases: COMPOSE_PROFILES=ui-runner,storage
#    Optional tuning (defaults are fine):
#      UITEST_WORKER_CONCURRENCY=2        # browsers per replica (1–5)
#      UITEST_RUN_MAX_DURATION_MS=900000  # per-run limit, 15 min

# 3. Sanity-check the configuration (warns if RAM looks tight)
./scripts/preflight.sh

# 4. Pull the image and start everything
docker compose pull
docker compose up -d

# 5. Verify
docker compose ps            # ...-ui-runner-1 should become "healthy"
docker compose logs ui-runner | tail -5   # look for "UI-test runner ready"
```

That's it — from now on every normal version update
(new `CALLMAN_VERSION` → `pull` → `up -d`) updates the runner too.

To confirm end-to-end: in the desktop app open a **web** UI test flow →
**Schedules** tab → create a schedule (pick a time a few minutes ahead) →
after it fires, the run appears in the flow's **History** with a
"Scheduled" tag; a failed run carries a screenshot of the failing page.

## Day-2 operations

- **Scale under load:** `docker compose up -d --scale ui-runner=2` —
  parallel browser runs = replicas × `UITEST_WORKER_CONCURRENCY`. Budget
  ~2 GB RAM per replica. Full guidance: [SCALING.md](SCALING.md); every setting: [ENVIRONMENT.md](ENVIRONMENT.md).
- **Hygiene:** the runner image reaps crashed Chromium helper processes itself
  (`tini` as PID 1), so memory does not creep up over days; no nightly restart
  is needed.
- **Restarts and upgrades:** in-flight browser runs get `SHUTDOWN_TIMEOUT_MS`
  (120 s for this service in docker-compose.yml, `uiRunner.drainTimeoutMs` on
  Helm) to finish before the process exits — a run longer than that is
  reported as failed by the next boot.
- **Retention:** server run reports auto-delete after
  `UITEST_REPORT_RETENTION_DAYS` (default 90). Failure screenshots are
  size-capped by `UITEST_FAILURE_SCREENSHOT_MAX_BYTES` (`0` disables them).
- **Disable again:** remove `ui-runner` from `COMPOSE_PROFILES`, then
  `docker compose up -d --remove-orphans`. Already-created schedules stay
  stored and resume when you add the profile back.

## If something's off

| Symptom | Cause / fix |
|---|---|
| `docker compose pull` says `denied` / `manifest unknown` for `callman-ui-runner` | Your registry token may not cover the ui-runner package — re-run `docker login registry.meiksense.com` with the user name and token we gave you; if it persists, contact us so we grant the package to your token. |
| Desktop shows "No UI test runner is available…" (503) | The runner isn't running (profile not enabled, container down) or died >30 s ago. Check `docker compose ps` and `docker compose logs ui-runner`. |
| `ui-runner` is `unhealthy` or restarts | Usually RAM. Check `docker stats`; lower `UITEST_WORKER_CONCURRENCY` to `1`, scale replicas instead, or give the host more memory. Keep `NODE_OPTIONS=--max-old-space-size` (compose default 768) below the container's memory limit minus ~700 MB per concurrent browser. |
| Runs fail with a browser/sandbox launch error | The container ships with the correct flags (`CALLMAN_WEB_DRIVER_NO_SANDBOX=1` — which also adds `--disable-dev-shm-usage` — `UITEST_BROWSER_CHANNEL=bundled`, `shm_size: 1gb` are set in docker-compose.yml) — if you overrode compose settings, restore them. |
| A run is `failed` with "exceeded the … minute limit" | The flow ran longer than `UITEST_RUN_MAX_DURATION_MS` (or the schedule's own max-runtime). Raise the limit or split the flow. |

More general issues: [TROUBLESHOOTING.md](TROUBLESHOOTING.md).
