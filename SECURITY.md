# Security policy

## Reporting a vulnerability

Please report privately rather than opening a public issue:

**security@meiksense.com**

Include:

- The version — `curl https://<your-host>/version`
- What you observed, and how to reproduce it
- The impact as you see it

We acknowledge within two business days. For a confirmed critical issue we aim
to ship a fix within five, and we will tell you if that is going to slip rather
than let the clock run. Security fixes are marked as such in the release notes.

Everything that is not a vulnerability — support, licences, registry tokens —
goes to **info@meiksense.com**.

## What is in scope

This repository holds the deployment files for Callman on-prem 1.1.0 and later
— the Compose stack, the Helm chart, the scripts, the Grafana dashboards and
the documentation. Issues in those belong here.

Issues in the **application** itself (backend, admin panel, desktop app, CLI,
MCP server) also go to the address above, not to a public issue tracker, even
though its source is not in this repository.

Out of scope: findings against a customer's own installation that stem from
how it was configured rather than from what we ship. If you are unsure which
one you have found, report it and we will work it out.

## Supported versions

The current minor release and the one before it receive security fixes. These
deployment files are for Callman on-prem **1.1.0** or later. Installations on
on-prem 1.0.x move to 1.1.0 as a new installation:
[docs/INSTALL.md](docs/INSTALL.md#coming-from-on-prem-10x) (Compose),
[docs/HELM-INSTALL.md](docs/HELM-INSTALL.md#coming-from-on-prem-10x) (Helm).

## What we publish with each release

| | Where |
| --- | --- |
| Signed images (cosign) — backend, UI runner, admin panel — linux/amd64 + linux/arm64, with an SBOM and build provenance attached | `registry.meiksense.com/callman/<image>:<version>` — private, a pull-only robot account per customer; the registry scans every image on push |
| Signed Helm chart (cosign) | `oci://registry.meiksense.com/callman/charts/callman` — private, same robot account |
| Backend stack: the deployment files (this repository at the tag `v<version>`) and a signed `release.json` (every image with its digest) | the public [Releases](https://github.com/meiksense/mks-callman-deployment/releases) page, `v<version>` |
| Desktop app, on its own versions: the installers, their update files and a signed `release.json` (every file with its sha256, and the oldest backend stack it works with) | the same page, `desktop-v<version>` |
| The public key the images and the chart are signed with | [`cosign.pub`](cosign.pub) in this repository |
| The public key `release.json` is signed with (Ed25519) | [`release-signing.pub`](release-signing.pub) in this repository; the admin panel's **Check for updates** carries the same key |

Install from a tag, and pull images by the version the release names.

### Verify before installing

```bash
cosign verify --key cosign.pub registry.meiksense.com/callman/callman-backend:<version>
cosign verify --key cosign.pub registry.meiksense.com/callman/callman-ui-runner:<version>
cosign verify --key cosign.pub registry.meiksense.com/callman/callman-onprem-admin:<version>
cosign verify --key cosign.pub registry.meiksense.com/callman/charts/callman:<version>
```

Log in to the registry first (`cosign login registry.meiksense.com`, or
`docker login`). Compare the fingerprint of `cosign.pub` with the one we give
you through a second channel before the first install — a signature only
proves who holds the key. In an air-gapped network, verify while the bundle is
built (`scripts/helm-airgap-bundle.sh` runs where the registry is reachable).

The files of a desktop release `desktop-v<version>`, before you carry them into
your network (OpenSSL 3; `release.json` and `release.json.sig` from the release
page; a backend stack release `v<version>` verifies the same way):

```bash
openssl base64 -d -A -in release.json.sig -out release.json.sig.bin
openssl pkeyutl -verify -pubin -inkey release-signing.pub -rawin \
  -in release.json -sigfile release.json.sig.bin      # Signature Verified Successfully
sha256sum callman-onprem-desktop-<version>.zip          # equals its sha256 in release.json
```

## Disclosure

We will credit you when the fix ships, unless you prefer otherwise. We ask that
you give us the time above before publishing, and we will not ask you to stay
quiet indefinitely.
