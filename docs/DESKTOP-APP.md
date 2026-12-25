# Desktop app: delivering and updating it

Your users run the Callman desktop app. This page covers how a new version
reaches them — something you do once in the admin panel instead of sending
files to every person.

A new version gets into your deployment one of two ways: **Check for updates**
in the admin panel downloads it from our releases on GitHub, or, when your
server has no route to GitHub, you download it elsewhere and upload the folder.
Either way the desktops download from your own storage, and nothing reaches
them until you press **Publish**.

**There is one desktop build for every company.** The folder we deliver has no
server address inside; each desktop learns yours on its own computer — from
your IT, from a link you send, or from the address the user types once. The
admin panel's **Desktop app → Install and connect** tab prepares all three. See
[§11](#11-connecting-desktops-to-your-server).

---

## 1. What you get from us

A folder per desktop version, the same for every company. The desktop app is
released on its own, apart from the server: each **`desktop-v<x.y.z>`** release
on this repository's [releases page](https://github.com/meiksense/mks-callman-deployment/releases)
carries it, as `callman-onprem-desktop-<version>.zip` and its files one by one.
Its notes link each installer. Your server stays as it is; only the desktops
update.

The server (the **backend stack**: backend, UI-test runner, admin panel, Helm
chart) has its own releases, **`v<x.y.z>`**, with no desktop in them. The two
version numbers are independent: desktop 1.2.4 may run on server 1.1.0, and a
new server release does not need a new desktop.

Each desktop names the **oldest Callman server it works with**
(`minServerVersion` in `build-manifest.json` and in the release's
`release.json`). The admin panel refuses a desktop that needs a newer server
than yours, whichever way it arrives: upgrade the stack first.

Unpack the zip; the folder contains:

| File | What it is |
|---|---|
| `Callman-<version>-x64.exe`, `…-arm64.exe` | the Windows installers |
| `Callman-<version>.exe` | one Windows installer covering both architectures — handy to hand to a person, but the panel does not upload it (the per-architecture ones are what updates use) |
| `Callman-<version>-arm64.dmg`, `…-x64.dmg` | the macOS installers a person runs |
| `Callman-<version>-arm64.zip`, `…-x64.zip` | what the automatic update installs on macOS — **not** for installing by hand |
| `latest.yml`, `latest-mac.yml` | describe the release: which file, how big, and its checksum |
| `build-manifest.json` | the version and build this folder holds (`"universal": true`: it serves every company), and `minServerVersion` |
| `README-DELIVERY.txt` | the short version of this page |

**Upload all of it.** The `.yml` files are not optional extras — they are how the
panel knows what to expect and how each desktop verifies what it downloaded. A
release uploaded without them cannot be published.

The build is signed (macOS Developer ID + notarization). An unsigned build is
clearly marked as such in the delivered folder and in the panel; macOS cannot
auto-update from one, so it is only ever for our own testing.

Next to the files, each release has `release.json` (every file with its
sha256) and `release.json.sig`, its signature with our release key. **Check for
updates** verifies it before it offers or downloads anything; to check a
download by hand, see [SECURITY.md](../SECURITY.md#verify-before-installing).

---

## 2. Before the first upload

Two settings, both in `.env`, both checked by `scripts/preflight.sh`:

```bash
# The address your users' desktops reach the backend on. This is what they are
# told to fetch updates from — a wrong value sends every desktop to the wrong
# host. It is also the address the Connect desktops card puts into the IT files
# and the connect link, and the one a desktop saves when a user typed another
# name for the same server. Include the scheme, no trailing slash.
PUBLIC_API_BASE_URL=https://callman.corp.internal

# An installer upload is a single HTTP request of up to 2 GB. The 2-minute
# default cuts it off part-way.
HTTP_REQUEST_TIMEOUT_MS=1800000
```

**And your reverse proxy.** This is the most common reason a first upload fails.
The admin panel's vhost carries the installer bytes, so it needs:

```nginx
location / {
    client_max_body_size 0;          # nginx's 1 MB default rejects an installer
    proxy_request_buffering off;     # stream it through; do not spool 2 GB to disk
    proxy_read_timeout 1800s;
    proxy_send_timeout 1800s;
    proxy_pass http://callman-admin:5100;
}
```

The backend vhost needs the same, because that is where the desktops download
from. (It also carries the desktops' live-updates stream, `/api/realtime/` —
nginx passes that through unbuffered on its own; see [REALTIME.md](REALTIME.md).)

**On Kubernetes there is nothing to do** — the chart sets these annotations on the
admin, backend and storage Ingresses and Routes itself. It has to: an OpenShift
router cuts every transfer off after 30 seconds by default, and no symptom points
at that. Your own `*.route.annotations` / `*.ingress.annotations` still win.

**Storage must be connected** (admin panel → **System → Storage**). The
installers go wherever your other large files go. Each published update leaves
that store once per desktop — N desktops × the installer size within the
polling hour — so prefer **MinIO or S3**: CMIS/FileNet cannot resume a partial
download at all, so one interrupted at 90% starts again from zero.

The *Local volume* provider also works, with one requirement: every Callman
container has to see the same directory, because the API process — not only the
storage gateway — writes and serves these files. Compose handles that. On
Kubernetes the volume must be `ReadWriteMany`; the chart refuses it otherwise.

**The storage service itself needs nothing special when you upgrade.** It runs the
same image as the backend, so `CALLMAN_VERSION` → `docker compose pull` →
`up -d` updates it with everything else, and it holds no state of its own to
migrate. Nor does it have to be running for desktop releases: those go through the
API. What matters is that a provider is *connected*.

---

## 3. Publishing a release

### With Check for updates

Admin panel → **Desktop app** → **Get a new version** → **Check for updates**. Nothing is read
from GitHub until you press it.

1. **Check.** The card shows your server's version, the desktop published
   here, and every newer desktop we have released, each marked **Works with
   this server** or **Needs server X+**. A newer backend stack release is named
   too, with a link to its notes; the panel does not upgrade the server.
2. **Download.** The backend downloads that version's installers from GitHub
   into your storage, one file at a time, through the same checks as an upload
   (see below). You can leave the page; it carries on. A file that fails shows
   why; **Download again** retries only what is missing. If the backend
   restarts mid-download, the file it was fetching stays at **Downloading**
   until its claim expires (`STORAGE_UPLOAD_CLAIM_STALE_MS`, 30 minutes by
   default); then **Check for updates** → **Finish download** fetches the rest.
3. **Publish**, when every file says **Stored**.

The backend needs HTTPS to `api.github.com`, `github.com`,
`objects.githubusercontent.com` and `release-assets.githubusercontent.com`.
Behind a proxy, set `DESKTOP_UPDATES_PROXY_URL` (or `HTTPS_PROXY` / `NO_PROXY`)
on the backend — [ENVIRONMENT.md](ENVIRONMENT.md#desktop-updates-from-github).
Without any route to GitHub, use the upload below: download
`callman-onprem-desktop-<version>.zip` on a computer that has access, unpack it
and drop the folder.

### By uploading the folder

Admin panel → **Desktop app** → **Get a new version** → **Upload a build**.

1. **Drop the folder.** The panel reads the three small text files and lists
   every installer it now expects, with sizes.
2. **Upload.** One file at a time, with progress. Leave the tab open; if you do
   close it, drop the same folder again and it carries on — files already
   uploaded are not re-sent.
3. **Publish.** The button stays disabled, with the reason shown, until at least
   one platform can actually be served.

Within the hour every desktop notices, downloads in the background, and shows its
user a **Restart** button. Nobody has to be told anything.

### If the panel refuses

| What it says | What it means |
|---|---|
| does not match the checksum | That file is damaged or came from a different build. Copy it out of the delivered folder again. |
| not the size the update file declares | Same cause: the folder has been mixed with another build's files. |
| is not part of this release | You are uploading a file no update file mentions — probably a leftover from an older folder. |
| not newer than the published version | Callman would then show no update at all to anyone. To undo a bad release, publish a **higher** version, never a lower one. |
| needs Callman server X or newer | This desktop calls the server in ways yours does not support yet. Upgrade the stack first, then add the desktop. |
| the request timeout is too short | `HTTP_REQUEST_TIMEOUT_MS` — see §2. |
| no storage is connected | Connect one under **System → Storage** first. |

### Requiring an update

The **Require this update** checkbox makes the app block users on older versions
until they take it. Leave it off unless you mean it — confirm the release is
healthy in the wild for a day first, and remember you can turn it off again from
the release list at any time. To require it from chosen people first, open
**Desktop app → Releases**, find the version under **Versions**, press **Force
update** and choose **Targeted** with those people.

---

## 4. Getting an installer back

The panel keeps every build you upload. **Desktop app → Releases** lists every
version under **Versions** with its files; press **Download** next to a file to
pull it back to your own machine.

That is the answer to "I need to install this on one more laptop and I no longer
have the folder you sent us". Nothing had to be kept on your side: the installers
have been in your own storage since you uploaded them, including for releases you
published months ago.

Two notes:

- The file comes through your browser tab, so a 200 MB installer occupies that
  much memory while it saves. The size is shown next to each button.
- A release uploaded before you switched storage provider still downloads — the
  old provider keeps serving reads (see [`STORAGE.md`](./STORAGE.md)). Do not
  disconnect it while anything still references it; the panel tells you when
  something does.

---

## 5. The first install

Each computer installs the desktop **by hand, once**: send users the download
links from **Desktop app → Install and connect** (they serve the release you
published, from your own storage), or run the installer from the delivered
folder. On first start the app asks which Callman server to use, unless your
IT has set it ([§11](#11-connecting-desktops-to-your-server)).

After that one install, every future release arrives on its own.

---

## 6. Checking it works

From a machine that can reach the backend, with any user's access token:

```bash
API=https://callman.corp.internal
TOKEN=<a signed-in user's access token>

# The update check. A 404 means nothing is published yet — that is normal.
curl -i -H "Authorization: Bearer $TOKEN" \
  "$API/api/desktop-releases/feed/win/x64/latest.yml"

# The installer, resumably. Expect 206 Partial Content.
curl -i -r 0-99 -o /dev/null -H "Authorization: Bearer $TOKEN" \
  "$API/api/desktop-releases/feed/win/x64/Callman-1.1.0-x64.exe"

# What the app itself asks, and what it decides from.
curl -s -H "Authorization: Bearer $TOKEN" \
  "$API/api/desktop-releases/latest?os=win&arch=x64&currentVersion=0.0.0" | jq
```

In that last response, `"updateMode": "auto"` with a `feedUrl` ending in `/` is
the signal the desktop uses. `"manual"` means that machine will keep using the
Download button — expected on an unsigned macOS build.

In the app: profile menu shows **Check for updates** and, once an update is
downloaded, **Restart to update**.

---

## 7. When something is wrong

**Nobody sees the update.**
Check `PUBLIC_API_BASE_URL` first — it is what the desktops were told to poll.
Then confirm the release is published (not just uploaded) and that the platform
the user is on shows as ready. A user must be signed in; the feed is
authenticated, so a signed-out app does not poll.

**One user sees it, another does not.**
Resolution is per platform and architecture. A release published with only the
macOS build ready leaves Windows users on their previous version — deliberately,
so they keep a working download rather than being offered a file that was never
uploaded.

**macOS downloads it and then nothing happens.**
Squirrel refuses an update whose signature does not match the installed app. That
happens with an unsigned build, and it happens if our signing identity changed
between the installed version and the new one. In the second case you need one
manual install again; tell us and we will say which it is.

**"Update failed" in the app.**
Expected failures are shown as *Up to date*, not as errors — no release published
yet, VPN down, token being refreshed. A real error means something else:
a checksum mismatch (re-upload that file), or the backend answering the feed with
something unusable (send us the app's log from
`~/Library/Logs/Callman/` or `%APPDATA%\Callman\logs\`).

**Windows updates are large.**
Every update is a full download, about 150–250 MB per machine. There is no
incremental update on Windows in this build. Size the storage link accordingly:
N desktops × the installer size in the hour after you publish.

**An upload dies part-way.**
Almost always the reverse proxy (§2). `413` is the body limit; a timeout around
the 60-second or 5-minute mark is `proxy_read_timeout` or
`HTTP_REQUEST_TIMEOUT_MS`.

**A half-finished upload is taking up space.**
Drop the same folder again to finish it, or use **Discard draft**, which removes
its files from your storage. A published release cannot be deleted — a desktop
may be downloading it at that moment.

---

## 8. If you would rather not have automatic updates

Tell us, and we will build with the updater left out. You then distribute the
installers and each user runs them. Nothing in the deployment changes.

---

## 9. Computers without a system keychain

The desktop app keeps these encrypted with the operating system's keychain:

- the Callman sign-in (access and refresh token) and the device id;
- local-only environments;
- Kubernetes cluster sign-ins;
- passwords of local database, Redis and Kafka connections;
- AI Testing test data (the Data tab).

Windows always has a keychain (DPAPI, tied to the Windows sign-in) and so does
macOS (Keychain). Only a computer without one — in practice Linux without a
Secret Service such as GNOME Keyring or KWallet, or a stripped-down VDI image —
is affected. There the desktop keeps these in a plain file in the
user's profile, readable by anything running as that user.

Users stay signed in across restarts in every case. On a computer without a
keychain, the plain file is the only way to keep the sign-in without asking
for it at every start, so the file is protected only by the user's account
(and the disk's full-disk encryption). For real data on Linux, install and
enable a Secret Service (GNOME Keyring or KWallet) for the users' session:
Callman uses it from the next start, and a value it saved in plain text is
encrypted the next time it is saved. AI subscription sign-ins are never saved
without a keychain.

## 10. Desktop modules

**No mobile module is downloaded and no Java runtime is needed:** the mobile
UI-test engine is part of the app, the Android helpers ship inside it, and the
iOS driver is built on the Mac from the app's own sources (Xcode). Leave the
**Mobile UI-test engine** and **iOS simulator driver** rows of **Desktop app →
Modules** empty.

**Browser engines are downloaded.** The first time a computer runs a web UI
test on Firefox or Safari (WebKit), the desktop downloads that engine, with
FFmpeg for Firefox and, on Windows, winldd. Chrome tests use the Google Chrome
installed on the computer; where there is none, they run on Chrome for Testing,
downloaded the same way. By default these come from Playwright's site,
`cdn.playwright.dev`. To serve them from your own server, upload each zip under
**Desktop app → Modules → Browser engines for web tests**, with the download
link it came from: a desktop then takes a hosted build from the Callman server
(and keeps it only when its SHA-256 matches), and anything not hosted from the
CDN. Where testers' computers cannot reach `cdn.playwright.dev`, host every
build they need; the error a desktop shows names the files.

## 11. Connecting desktops to your server

The desktop asks each computer which Callman server to use. It looks in this
order, and the first answer wins:

1. **Your IT's configuration** — set once for every computer, before or after
   Callman is installed. It can **lock** the server, so users cannot point the
   app anywhere else.
2. **The user's own choice** — a `callman://connect?server=…` link they opened,
   or the address they typed on the first-run screen or in **Settings › Server**.
   Kept on that computer, and kept through every update.

With none of these, the app opens on **Connect to your company's Callman** and
asks for the address.

Admin panel → **Desktop app** → **Install and connect** prepares every piece,
already filled in with `PUBLIC_API_BASE_URL`. You make the files once, not per
release; make them again only if the server address changes.

### Through your IT (recommended for many computers)

Turn on **Lock computers to this server** in the card if users must not change
it, then hand IT the file for each system:

| System | File | How IT pushes it | Where it lands |
|---|---|---|---|
| macOS | `callman-<host>.mobileconfig` | an MDM (Jamf, Intune, Kandji, Mosyle…) | managed preferences for `com.callman.desktop` (`/Library/Managed Preferences/`) |
| Windows | `callman-<host>.reg` | Group Policy, Intune or SCCM (or double-click on one PC) | `HKLM\SOFTWARE\Policies\Callman\Desktop` |
| any | `server.json` | any software-distribution tool | macOS `/Library/Application Support/Callman/`, Windows `%ProgramData%\Callman\`, Linux `/etc/callman/` |

The keys are `ServerUrl` (the `/api` address) and `ServerLocked` (true/1 to
lock); `server.json` is `{ "serverUrl": "...", "locked": true }`. Windows also
reads the same key under `HKCU` when `HKLM` has none. A running app picks the
setting up the next time it starts.

### Through a link (a handful of users, or no MDM)

Send users the installer download links and the connect link from the card.
After installing, the user opens the link; Callman asks *"Connect to
callman.corp.internal?"* and, on yes, restarts on your server. A link is
never applied without that question, and is ignored on a computer IT locked.

### By hand

On the first-run screen the user types the address — `callman.corp.internal`
is enough; `https://` and `/api` are added. Callman checks it before saving and
says what is wrong: not reachable (VPN?), not answering over https, a
certificate this computer does not trust (install your company's CA
certificate on it), not a Callman server, or Callman Cloud.

### More than one server

**Settings › Server** lists the servers a computer has used — your test and
production Callman, say — and switches between them (the app restarts). Each
server keeps its own sign-in, tabs and local data on that computer; removing a
server deletes only that computer's copy, never anything on the server. On a
locked computer the section only shows the server IT set.

### Updates

A desktop polls the server it is connected to, so it takes the releases your
admins publish there. The same folder is uploaded to each deployment (§3).

## See also

- [`STORAGE.md`](./STORAGE.md) — connecting the storage the installers live in
- [`ENVIRONMENT.md`](./ENVIRONMENT.md) — every setting mentioned here
- [`TROUBLESHOOTING.md`](./TROUBLESHOOTING.md) — the rest of the deployment
