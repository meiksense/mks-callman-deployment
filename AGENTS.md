# Agent instructions — mks-callman-deployment

The deployment files for Callman on-prem: Docker Compose, the Helm chart,
config templates, scripts, Grafana dashboards and the documentation customers
install from. No application source; the images are built in the private
application repository and pulled from `registry.meiksense.com`.

## This repository is public

Anyone can read it, and git history keeps:

- every file;
- commit messages, author names and author emails;
- branch names, PR titles and descriptions;
- release notes and release assets.

Write each of them as if a stranger will read it, because one will.

### No customer specifics, ever

Nothing here may identify a customer, a pilot, or the people and systems
behind an installation:

- **Who they are:** a customer's organisation, brand or subsidiary names; the
  ticket keys of their trackers.
- **Their systems:** hostnames, domains and IP addresses; cluster, namespace
  and registry project names; certificate file names.
- **Their email addresses**, including a commit's author email.
- **Their data:** database, backup and file sizes; user and seat counts;
  licence terms.
- **Their people:** names and staff ids.
- **Anything that points to one installation:** its region or time zone;
  wording that gives the customer or their sector away.

Use neutral placeholders: `Example Corp`, `example.com`, `*.corp.internal`,
`admin@corp.internal`, `qa.user@corp.internal`, round example numbers.

A lesson from a real installation is written as the general case, without
that installation's names or numbers.

### Commit identity

Commit as `memmedov-karim <71795994+memmedov-karim@users.noreply.github.com>`,
set with `git config --local`. Never commit with a corporate address. Before
the first commit in a clone, check `git config user.email`.

### Before every commit and push

- Read `git diff --cached` and the commit message as a stranger would.
- The clone may have a local term check (`.git/hooks/pre-commit`,
  `.git/hooks/commit-msg`). Never bypass it with `--no-verify`. If it fires,
  rewrite the text.
- PR descriptions and release notes follow the same rule.

## Layout

| Path | What it is |
| --- | --- |
| `docker-compose.yml`, `.env.example` | Option A: the Compose stack and its one config file |
| `helm/callman/` | Option B: the Helm chart; `ci/*.yaml` are the values files CI renders |
| `docs/` | Customer documentation, one file per topic |
| `scripts/` | Customer scripts (preflight, airgap bundles, autoscaler, realtime check) |
| `scripts/check-versions.mjs` | CI: chart and doc version headers match `release-manifest.json` |
| `scripts/set-version.mjs` | Moves the manifest, the chart and the doc headers to a new version |
| `scripts/ci/` | Release automation, not for customers |
| `grafana/` | Dashboards (JSON) and the generators that write them |
| `release-manifest.json` | The one list of what a release contains |
| `cosign.pub` | Public key of the image and chart signatures; customers verify with it. Replace it only together with the `COSIGN_*` secrets of both repositories |
| `release-signing.pub` | Public key (Ed25519) of the `release.json` signatures. The backend carries the same key for "Check for updates"; replace it only together with `RELEASE_SIGNING_KEY` in the application repository and the key in its backend |

## Versions and releases

- `main` holds the release being prepared. `release-manifest.json` names it;
  `helm/callman/Chart.yaml` (`version` and `appVersion`) and the "This guide
  describes" headers in `README.md`, `docs/INSTALL.md`, `docs/HELM-INSTALL.md`
  and `docs/POC-EVALUATION-GUIDE.md` must agree with it.
  `node scripts/check-versions.mjs` checks; `node scripts/set-version.mjs
  <onprem> [--cli x.y.z] [--mcp x.y.z]` moves them together.
- Two kinds of release, each with its own versions:
  - the **backend stack** `v<version>`: the chart, the backend family, the UI
    runner and the admin panel, always together under one version, even when
    only one of them changed. No desktop.
  - the **desktop app** `desktop-v<version>`, on the desktop's own versions
    (the same line as the cloud desktop). It names the oldest backend stack it
    works with (`minServerVersion` in its `release.json`), so it can be far
    ahead of the stack or behind it. It changes nothing on `main` here, and
    no header or manifest entry here names a desktop version.
- A release candidate is built by the application repository from `main` here
  and published as a pre-release `v<version>-rc.N`.
- Promoting a candidate pushes branch `release/v<version>` here and opens a
  draft release `v<version>` on it. Publishing that release creates the tag;
  `.github/workflows/chart.yml` then pushes the chart to
  `oci://registry.meiksense.com/callman/charts/callman` and deletes the
  branch. Customers install from the tag.
- A desktop release is a draft `desktop-v<version>` on `main`, opened by
  the application repository (`npm run onprem:desktop:prod` there).
  Publishing it creates the tag; `chart.yml` publishes no chart for it and
  only moves its TaskSense task. Admin panels find it under "Check for
  updates".
- The application repository builds a candidate with `npm run
  onprem:backend:test` and promotes it with `npm run onprem:backend:prod`.
- Release tasks on TaskSense are labelled `callman-onprem-backend-<version>`
  or `callman-onprem-desktop-<version>`.
- Never create or push release tags or publish releases from an agent: the
  release owner does it.

## Editing rules

- A doc that a change makes wrong is fixed in the same change.
- Edit the Grafana generators, not only the JSON: `python3
  grafana/generate-kpi-dashboard.py grafana/callman-kpi.json` and `python3
  grafana/generate-quality-usage-dashboards.py` must reproduce the committed
  files byte for byte (CI checks).
- Every `scripts/*.sh` stays executable and passes `bash -n` and shellcheck
  (CI runs both).
- Chart changes: `helm lint` and `helm template` with every
  `helm/callman/ci/*.yaml`; on OpenShift no `runAsUser` is pinned, on vanilla
  Kubernetes app pods run as 1000 and the bundled stores as 999 (CI checks).
