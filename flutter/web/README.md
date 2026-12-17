# RustDesk Web Controller

`flutter/web/` is the standalone browser controller for RustDesk: a Flutter Web UI backed by a
TypeScript session core. The browser connects to a self-hosted RustDesk server over WSS and
controls ordinary RustDesk peers; the controlled peer is not modified and needs no plugin.

> **Implementation status:** the TypeScript core modules, generated-protocol toolchain, Jest
> protocol/unit tests, Dart web bridge hooks and the CI build job are in the tree. A full
> real-browser end-to-end run (current Chrome and Edge against a real controlled peer through a
> self-hosted hbbs/hbbr and HTTPS/WSS reverse proxy) is still required before the first release is
> considered complete. Unit tests and a successful build do not replace that verification.

## Architecture

- **Flutter Web UI** (`flutter/lib/`, entry `flutter/lib/main.dart`) provides the home page,
  remote desktop, file manager, terminal UI and settings. On the web target Dart talks to
  `flutter/lib/web/bridge.dart`, which calls `window.getByName` / `window.setByName` and registers
  `window.on*` callbacks with the TypeScript core.
- **TypeScript session core** (`flutter/web/js/src/`) owns configuration, WSS transport, the
  RustDesk handshake and encryption, rendezvous/relay negotiation, session state, VP9/VP8
  decoding, mouse/keyboard input, text clipboard, display switching, file transfer and terminal
  messages. Vite bundles it into a single ES module at `flutter/web/js/dist/index.js`.
- **No Rust in the browser.** There is no Rust/Wasm build of the desktop client on the web target.
  Rust code in `src/` and the native Flutter bridge are not used by the web UI; the RustDesk
  server and controlled peers continue to run the normal native implementation.
- **Entry point:** `flutter/web/index.html` loads `/js/dist/index.js` (the Vite output) as a module,
  then the deferred `main.dart.js` produced by `flutter build web`. The page expects the site to be
  served from the origin root (`<base href="/">`).

```text
Desktop Chrome / Edge
┌──────────────────────────────────────────────────────────────┐
│ Flutter Web UI (home, remote desktop, files, terminal, etc.) │
│                         │ Dart bridge                        │
│ TypeScript session core (config, WSS, crypto, protocol,      │
│ video, input, clipboard, files, terminal)                    │
└───────────────────────────┬──────────────────────────────────┘
                            │ WSS only
                 HTTPS / WSS reverse proxy
                   ├─ /ws/id    → hbbs:21118
                   └─ /ws/relay → hbbr:21119
                                     │
                            existing RustDesk peer
```

### WebRTC direct transport and WSS fallback

The browser offers an ordered, reliable `bootstrap` WebRTC data channel through `/ws/id` and keeps
that socket open for trickle ICE. On supported hbbs and controlled peers, a host/srflx candidate
pair can carry the session directly without hbbr. The existing `/ws/relay` connection remains the
fallback for peers without a WebRTC answer, ICE/DTLS failure, blocked UDP, or explicit force-relay.
The browser uses an empty `iceServers` list in this release, so direct connections target same-host
and LAN deployments; arbitrary public NAT traversal is not promised. The controlled peer keeps its
own native `ice-servers` behavior, which may include STUN/TURN traffic.

`Transport=WebRTC` with a direct candidate pair is shown as direct. A selected TURN candidate is
still relayed and is never reported as P2P. WSS fallback remains `Transport=WebSocket`. SDP and ICE
data contain network addresses and temporary credentials and are not logged or persisted.

The browser still never performs native TCP/UDP connects, LAN discovery or classic NAT hole
punching; WebRTC DataChannel is the only direct path.

## Requirements

- **Flutter 3.24.5** (pinned; same version as `FLUTTER_VERSION` in
  `.github/workflows/flutter-build.yml`). Do not float to another channel/version.
- **Node.js 20 or newer** with npm (CI uses Node 20). The lockfile is `package-lock.json`
  (lockfile version 3); use `npm ci` for reproducible installs.
- **`protoc`** (protobuf compiler) on `PATH`, for example Ubuntu's `protobuf-compiler` package
  (installed by CI). The `ts-proto` plugin is installed locally by `npm ci` in
  `flutter/web/js/node_modules/.bin/protoc-gen-ts_proto`; do not install global copies.
- **Git submodules initialized.** `rendezvous.proto` comes from the pinned `libs/hbb_common`
  submodule; `message.proto` lives in the main repository at `libs/base/protos/message.proto`.
  From the repository root:

  ```bash
  git submodule update --init --recursive
  ```

- **Self-hosted RustDesk server** (hbbs + hbbr) with its WebSocket ports (`21118` on hbbs,
  `21119` on hbbr) reachable by the reverse proxy, plus an HTTPS virtual host for the static site.
  Native port `21116` is hbbs's ID/rendezvous TCP/UDP port used by native RustDesk clients; it is
  **not** the default WSS endpoint the browser uses.
- **Desktop Chrome or Edge** (current stable) for using the client. Production needs a valid
  HTTPS certificate and a trusted origin.

### Generated and ignored files

These are produced during the build and must never be committed (the root `.gitignore` ignores
them):

- `flutter/web/js/node_modules/`
- `flutter/web/js/dist/`
- `flutter/web/js/src/message.ts` and `flutter/web/js/src/rendezvous.ts` (generated by
  `npm run generate:proto`; do not hand-edit)
- `flutter/web/js/src/langs.ts` (generated by `npm run generate:proto` from `src/lang.rs` and
  `src/lang/*.rs`; do not hand-edit)
- `flutter/web/build/` and `flutter/build/` (Flutter build output)

## Build

Run the commands from the repository root (paths in the commands below are relative to it).

### 1. Test and build the TypeScript core

```bash
cd flutter/web/js
npm ci
npm run generate:proto
npm test -- --runInBand
npm run typecheck
npm run build
```

`npm ci` installs the exact dependency versions from `package-lock.json`. `generate:proto` runs
`scripts/generate_proto.mjs`, which invokes `protoc` on
`libs/hbb_common/protos/rendezvous.proto` and `libs/base/protos/message.proto`, then runs
`scripts/generate_langs.mjs` to build the UI translation tables from `src/lang.rs` and
`src/lang/*.rs`; both write generated TypeScript next to the sources. `npm test` runs Jest
(`pretest` regenerates these files), `npm run typecheck` runs `tsc --noEmit`, and `npm run build`
regenerates them, type-checks and bundles the core with Vite into `flutter/web/js/dist/index.js`.

For local development, `npm install` can be used instead of `npm ci` when dependency changes are
intended; `npm ci` remains the clean-checkout/CI command.

### 2. Build the Flutter Web release

```bash
cd flutter
flutter pub get --enforce-lockfile
flutter build web --release
```

`flutter build web --release` compiles the Dart UI to `main.dart.js` and copies the repository's
`flutter/web/` directory (including the committed `index.html` and, once built, the Vite output at
`js/dist/index.js`) into `flutter/build/web/`, together with the Flutter assets. Run the Vite
build before the Flutter build, or the page's `/js/dist/index.js` script will be missing.

The resulting static site is `flutter/build/web/`:

- `index.html`
- `main.dart.js`
- `js/dist/index.js`
- Flutter assets and supporting files

Serve the **contents** of `flutter/build/web/` as the site root, for example `/srv/rustdesk-web`.
The page uses root-absolute script paths (`/js/dist/index.js`, `main.dart.js` with
`<base href="/">`), so host it at the origin root (or adjust the base and proxy paths together).

`flutter build web` copies the whole `flutter/web/` tree, so a local build can also pick up
`js/node_modules/`, the TypeScript sources/tooling and this README. Do not deploy those to the web
root: remove `flutter/web/js/node_modules` before the Flutter build, and prune
`build/web/js/*` (keeping only `dist/`) plus `build/web/README.md` from the output before serving.
The CI job does this before packaging.

### 3. CI

`.github/workflows/flutter-build.yml` job `build-rustdesk-web` runs on `ubuntu-22.04` for a clean
checkout: it checks out submodules, installs `protobuf-compiler`, sets up Node 20, installs Flutter
`3.24.5`, runs the TypeScript steps above, runs `flutter pub get --enforce-lockfile` and
`flutter build web --release`, verifies `index.html`, `main.dart.js` and `js/dist/index.js` exist,
and packages `flutter/build/web` as `rustdesk-<VERSION>-web-basic.tar.gz` after removing
`js/node_modules`, copied JS sources/tooling and `README.md` from the output.

The job uploads the tarball with `actions/upload-artifact` under the artifact name
`rustdesk-<VERSION>-web-basic` (so pull-request and branch CI runs expose a downloadable site).
When the workflow is called with `upload-artifact: true` (nightly/tag builds), the same tarball is
also attached to the GitHub release by the `Publish web` step.

## Configure server endpoints

The browser only talks to the RustDesk server over WSS. Server settings are non-sensitive and live
in browser `localStorage`, never in a cookie or the URL. Two equivalent paths are supported:

- **Flutter settings dialog** (`Settings → Network → ID/Relay Server`) writes plain raw keys such
  as `custom-rendezvous-server` and `key` and reads them back through `mainGetOptions` / `getByName('option', ...)`.
- **Scoped deployment overrides** live under `option:local:<key>`. When a non-empty scoped value
  exists it takes precedence over the raw key (useful for injecting a full WSS URL before the UI
  loads). With no scoped override, the raw value from the dialog is used.

| Setting | Raw key (settings dialog) | Scoped override | Meaning | Example |
| --- | --- | --- | --- | --- |
| ID server host | `custom-rendezvous-server` | `option:local:custom-rendezvous-server` | hbbs public host name, without scheme or path | `rd.example.com` |
| Relay server host | `relay-server` | `option:local:relay-server` | Optional hbbr host for `/ws/relay`; defaults to the ID host | `rd.example.com` |
| Server public key | `key` | `option:local:key` | Pinned Ed25519 public key (base64; padding optional) | `YOUR_SERVER_PUBLIC_KEY` |
| ID socket URL | `websocket-id-url` | `option:local:websocket-id-url` | Optional full WSS URL override | `wss://rd.example.com/ws/id` |
| Relay socket URL | `websocket-relay-url` | `option:local:websocket-relay-url` | Optional full WSS URL override | `wss://rd.example.com/ws/relay` |

In the app, open **Settings → Network → ID/Relay Server**. Enter the ID server host in
**ID Server** (`rd.example.com`), the relay host in **Relay Server** (optional; leave empty to use
the ID host) and the server public key in **Key** (`YOUR_SERVER_PUBLIC_KEY`), then save. The Key
field is masked on the Web target. Native RustDesk ports copied into these fields (`:21116`,
`:21117`, `:21118`, `:21119`) are normalized away for WebSocket URL construction because the
browser reaches hbbs/hbbr through `/ws/id` and `/ws/relay` on the page origin; custom ports such as
`:8443` or `:9443` are preserved. Passwords are never stored with these settings.

With no explicit `websocket-*` URL overrides, the endpoints are:

```text
ID/rendezvous:  wss://<ID host>/ws/id
relay:          wss://<Relay host>/ws/relay   (or wss://<ID host>/ws/relay if Relay is empty)
```

`websocket-id-url` and `websocket-relay-url` are optional full-URL overrides for deployments where
the reverse proxy uses a different host, port or path (for example a separate relay host). They
must be complete `wss://` URLs; `ws://`, malformed URLs and missing host or key are rejected with an
explicit error. If the UI does not expose fields for them, set them in the browser devtools console
on the app origin and reload (the `option:local` writes are read by the client and are not shadowed
by the settings dialog):

```js
// Optional full-URL overrides (defaults are wss://<host>/ws/id and wss://<host>/ws/relay).
localStorage.setItem('option:local:websocket-id-url', 'wss://rd.example.com/ws/id');
localStorage.setItem('option:local:websocket-relay-url', 'wss://rd.example.com/ws/relay');
```

When the settings dialog is used, those values are written as `custom-rendezvous-server`,
`relay-server` and `key` raw keys; deployment tooling can instead preconfigure the scoped
equivalents or provide deployment defaults.

### Deployment defaults (prefilled server settings)

A deployment can prefill **ID Server**, **Relay Server** and **Key** for every first-time visitor
without committing the values to this repository. Define `window.__RUSTDESK_WEB_DEFAULTS__` in the
deployed `index.html` **before** the `/js/dist/index.js` module script:

```html
<script>
  window.__RUSTDESK_WEB_DEFAULTS__ = {
    "custom-rendezvous-server": "rd.example.com",
    "relay-server": "rd.example.com",
    "key": "YOUR_SERVER_PUBLIC_KEY"
  };
</script>
```

Defaults are read only when the browser has no explicitly saved value for that key; a value saved
by the settings dialog (including an empty string) overrides the default. The key field stays
masked on the Web target. The server public key is public configuration and may be injected by
deployment tooling, but it must never be a real server private key or a user password in this
repository.

Remove the two URL override items to fall back to the defaults.

## HTTPS/WSS reverse proxy (Nginx)

Production requires **HTTPS for the page and WSS for the sockets**. Terminate TLS at Nginx, serve
the static site from `/srv/rustdesk-web`, and proxy `/ws/id` to hbbs's WebSocket port `21118` and
`/ws/relay` to hbbr's WebSocket port `21119`. Use only placeholders such as `rd.example.com` and
certificate paths in your configuration.

```nginx
server {
    listen 443 ssl http2;
    server_name rd.example.com;

    ssl_certificate     /etc/letsencrypt/live/rd.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/rd.example.com/privkey.pem;

    location /ws/id {
        proxy_pass http://127.0.0.1:21118;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_read_timeout 3600s;
    }

    location /ws/relay {
        proxy_pass http://127.0.0.1:21119;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_read_timeout 3600s;
    }

    location / {
        root /srv/rustdesk-web;
        try_files $uri $uri/ /index.html;
    }
}
```

Notes:

- The WebSocket upgrade needs `proxy_http_version 1.1` plus the `Upgrade` and `Connection`
  headers shown above. `proxy_read_timeout 3600s` keeps idle/long-lived relay connections from
  being cut by the proxy; tune it for your deployment, but keep it well above the default 60s.
- `proxy_pass` has no trailing slash, so `/ws/id` and `/ws/relay` arrive at hbbs/hbbr with the
  same paths. Do not serve these locations from the static `root`.
- Native hbbs port `21116` (TCP/UDP) is the ID/rendezvous port used by native RustDesk clients.
  A browser cannot use it; the browser's default ID WebSocket is `wss://<host>/ws/id`, which the
  proxy above forwards to `hbbs:21118`. Port `21119` is hbbr's WebSocket port. Keep `21118`/`21119`
  on loopback/private networking when Nginx fronts them.
- If the external paths, ports or hosts differ from `/ws/id` and `/ws/relay`, configure
  `websocket-id-url` and `websocket-relay-url` to the matching full `wss://` URLs.
- Production only permits HTTPS/WSS. Certificate errors and server-key mismatches terminate the
  connection; the client never downgrades to plaintext `ws://` and never offers an insecure TLS
  fallback. Mixed-content pages (HTTP page connecting to WSS) must not be used.

### Peer online status bridge

Recent and favorite peer cards show the green online dot only when the page can query hbbs's
online state. That query uses the native framed-protobuf TCP endpoint on the online port
(hbbs rendezvous port minus one, normally `21115`); a browser cannot connect to it directly.
Deploy the small loopback HTTP bridge so the Web runtime can request the same states with a
same-origin `GET /api/online?ids=<comma-separated IDs>`:

```bash
sudo install -D -m 0755 deploy/rustdesk-web/online-bridge.py \
  /opt/rustdesk-web-online-bridge/online_bridge.py
sudo install -m 0644 deploy/rustdesk-web/rustdesk-web-online-bridge.service \
  /etc/systemd/system/rustdesk-web-online-bridge.service
sudo systemctl daemon-reload
sudo systemctl enable --now rustdesk-web-online-bridge
```

Add the HTTPS `location = /api/online` block from
`deploy/rustdesk-web/nginx-online-location.conf` to the HTTP server and reload Nginx. The bridge
listens on `127.0.0.1:21120` and auto-detects a non-loopback local address for hbbs (hbbs reserves
loopback online-port connections for admin text commands). Verify with
`curl 'https://<host>/api/online?ids=<online peer id>'`, which returns
`{"onlines":[...],"offlines":[...]}`. Without this endpoint the cards keep their previous status
and show the offline/yellow dot.

## Usage

### Connect to a peer

1. Open `https://rd.example.com/` in desktop Chrome or Edge.
2. Configure the ID server host and server public key as described above (first run shows the
   setup/home page; the settings dialog is under **Settings → Network → ID/Relay Server**).
3. Enter the controlled RustDesk peer's **ID** and **password**, then connect. The client connects
   to hbbs over `/ws/id`, offers a WebRTC data channel, and races it against the `/ws/relay` path
   through hbbr. A direct WebRTC pair wins when one forms; otherwise the session continues over the
   WSS relay. Either way the client verifies the peer identity/server key and performs the normal
   RustDesk authentication.
4. Wrong password, offline ID, timeouts, relay rejection, unsupported codec and permission errors
   are surfaced as errors or dialogs. If the peer asks for 2FA/OTP, system login or manual
   approval, the existing Flutter dialogs handle that flow.
5. Disconnect from the session toolbar when done. One session is active per browser tab. The
   password exists only in page memory and is not saved; reloading the page or opening a new tab
   requires entering it again.

### Remote desktop

- **Video:** VP9 or VP8 negotiated with the peer and decoded with WebCodecs `VideoDecoder`; frames
  are handed to Flutter's image queue (with an RGBA callback fallback). If the peer cannot offer
  VP9/VP8 or decoding keeps failing, an explicit error is shown rather than a silent black screen.
  Codec preference, image quality, full screen and disconnect are in the remote toolbar.
- **Input:** mouse left/middle/right button, double-click, wheel/trackpad scrolling, physical
  keyboard keys and left/right modifiers. When the page loses focus, is hidden, opens a local
  dialog, or the session ends, all held keys/buttons are released so nothing sticks on the remote
  side. Browser-reserved shortcuts (some Ctrl/Cmd+W, Alt+Tab combinations, etc.) cannot always be
  intercepted by the page; use the toolbar's common key-combination actions for those.
- **Clipboard (text only):** remote-to-local text is written through `navigator.clipboard` when
  the browser allows it; if the browser requires a user gesture or permission, the text is kept
  in memory and a notice points to the toolbar **Update client clipboard** action, which completes
  the write on click. Local-to-remote text is sent with the toolbar **Paste** action (the existing
  **Send clipboard keystrokes** action remains available as a typing fallback); browsers have no
  background clipboard watcher, so no clipboard content is read until that gesture. Denied
  permissions are shown in a notice instead of being retried silently; clipboard sync is disabled
  when the peer disables clipboard or the session is view-only.
- **Multi-display:** when the peer reports more than one display, the toolbar offers a display
  selector. One remote display is shown at a time; switching invalidates old frames, layout and
  cursor state and waits for the new display's keyframes. Remote-display coordinates and input
  mapping follow the selected display.
- **File transfer:** from the home page choose **File Transfer** for the peer ID. This opens a
  separate `ConnType.fileTransfer` session in the current tab (it is not opened inside an active
  remote desktop session). Browse remote directories (home, enter/back, refresh, hidden files),
  create/rename/delete remote files and folders, upload selected local files or a local folder
  (directory structure and empty folders preserved), and download selected remote files/folders
  with per-task progress and cancellation. Both uploads and downloads use the existing
  overwrite/skip dialog when a destination name already exists (with optional remember for the
  rest of the job); downloads check the destination before creating or truncating anything and
  send the skip confirmation without touching the existing file. Browser permissions:
  - **Upload:** uses the browser's file/directory pickers (`showOpenFilePicker` /
    `showDirectoryPicker`); the user chooses the source files or folder.
  - **Download:** requires Chromium's File System Access API. The destination directory is chosen
    from the **download click itself**, before the remote request is sent, so the browser's
    transient user activation is still valid; all jobs in one selection batch share that one
    picker call. If the API is unavailable or the picker is cancelled, the job fails explicitly
    before any remote data is requested. Files are then checked for conflicts and streamed in
    chunks into the chosen directory; the page never accumulates a large file in memory.
  - Reloading or leaving the page interrupts pending tasks; resume after reload/browser restart is
    not supported.
- **Remote terminal:** from an active remote desktop toolbar, choose **Terminal**. This opens a
  new same-origin tab at `#/terminal/<peerId>?nonce=<one-time-nonce>` (the URL carries the peer ID
  and nonce, never the password, session keys or server private key). Once the child page signals
  readiness, the opener sends the connection credentials exactly once with a same-origin
  `postMessage`; both sides validate `origin`, `source` (the exact child window), the peer ID and
  the one-time nonce, after which the pending listener is removed and `opener` is cleared. The
  child page accepts one matching message and then clears `window.opener`; if the opener was
  closed or no message arrives within the timeout, it starts without credentials and asks for the
  password. If the popup is blocked, allow popups for the site or navigate directly to
  `#/terminal/<peerId>` and enter the password.
  The terminal runs an independent `ConnType.terminal` session/WSS in its own tab, with one
  terminal per page. Closing the terminal tab or ending the terminal session does not affect the
  original remote desktop. UTF-8 input/output, resize, copy/paste and closing are supported; if
  the peer does not support or authorize terminal, the entry is unavailable or an explicit error
  is shown (there is no local-shell fallback).

## Security and privacy

- Passwords, OS passwords, 2FA/OTP codes, clipboard text, terminal input/output and file contents
  are **not** written to the URL, application logs or `localStorage`. Passwords and session
  secrets stay in page memory and are discarded when the tab closes or the page reloads. The
  terminal handoff passes credentials only through the one-time same-origin `postMessage`
  described above, never through the URL or `'*'` target origin.
- RustDesk application-layer authentication and end-to-end (E2E) session encryption are unchanged
  from the RustDesk protocol. WSS protects the browser-to-proxy/server hop; it is not a substitute
  for the RustDesk handshake. The server public key (`key`) is pinned, the signed peer identity and
  public key are verified during the handshake, and a key mismatch or TLS/certificate error
  terminates the connection. There is no fallback to plaintext or insecure certificate handling.
- Signaling only ever uses the configured WSS endpoints (`/ws/id` and `/ws/relay` by default, or
  the explicit `websocket-id-url` / `websocket-relay-url` overrides). `ws://` URLs are rejected.
  Public RustDesk servers and direct IP/LAN connections are not used. When a WebRTC data channel is
  selected, session traffic flows directly between browser and peer over ICE/DTLS/SCTP; the SDP,
  DTLS fingerprint and ICE credentials involved are verified against the signed peer identity
  before any login data is sent, and they are never logged or persisted.
- `localStorage` holds only non-sensitive settings: server host, server public key, non-sensitive
  UI/session preferences and recent peer IDs. Do not put passwords, private keys or other secrets
  in repository files, docs, screenshots or logs.
- Closing the page, navigating away, disconnecting or switching sessions releases the WSS
  connections, decoders/VideoFrames, file writers, terminal state and input listeners.

## Browser support and limits

**Supported:** current stable desktop **Chrome** and **Edge** (Chromium) over HTTPS with WebCodecs
VP9/VP8 decoding and the File System Access API.

**Not supported / out of scope for the first release:**

- Firefox, Safari (desktop or iOS) and mobile browsers, touch input or virtual keyboards.
- Audio, camera, TCP tunneling, RDP, remote printing, screen recording, virtual displays, file or
  image clipboard (file exchange goes through File Transfer).
- AV1, H.264 and H.265; only **VP9 and VP8** are negotiated. A peer that cannot offer either gets
  an explicit error.
- Showing multiple remote displays simultaneously, or multiple terminals in one page/local
  terminal tabs; only one remote display at a time and one terminal per browser tab.
- Address book/account management, public API administration, public RustDesk servers, native
  TCP/UDP hole punching, direct IP/LAN connections, and incoming/host mode. WebRTC DataChannel
  direct connections are supported (see above), but only for same-host/LAN targets with an empty
  browser `iceServers` list; public-NAT P2P is not promised.
- Resuming file transfers after page reload or browser restart; interrupted jobs are marked
  interrupted. A page refresh also ends active sessions; one session per tab.
- Text clipboard only, including text entries in the peer's `multi_clipboards` message (rich text,
  images and files are ignored).
- UI language follows the browser locale by default and can be changed under
  **Settings → General → Language**; the choice is stored as the non-sensitive `lang` local option
  and applies after the settings page reloads the UI. All translations are generated from
  `src/lang/*.rs` so they stay in sync with the native client.
- File downloads on browsers without the File System Access API, or without a user-granted
  destination directory, fail before data transfer rather than falling back to an in-memory blob.
- Browser-reserved keyboard shortcuts cannot all be captured; use the toolbar's system key
  combinations where available.

## Testing

### Automated tests and checks

From the repository root:

```bash
# TypeScript core: protocol generation, Jest, typecheck, Vite build
cd flutter/web/js
npm run generate:proto
npm test -- --runInBand
npm run typecheck
npm run build

# Flutter/Dart checks (Flutter 3.24.5)
cd ../..
cd flutter
flutter pub get --enforce-lockfile
flutter analyze
flutter test
```

- **Jest** (`flutter/web/js/src/*.test.ts`, run with `npm test -- --runInBand`) covers protobuf
  encode/decode against the generated protocol, cryptography and password/auth flows, bounded WSS
  transport (timeouts, close, backpressure), rendezvous/relay/session state and reconnect
  generations, VP9/VP8 decode errors and frame lifecycle, input mapping/modifier/blur release,
  clipboard permission branches, display switching/coordinate isolation, file transfer path
  validation/overwrite confirmation/cancel/chunked writes, language/translation tables,
  multi-clipboard text handling, view-only option encoding, terminal capability gating,
  terminal UTF-8/resize/close and one-time `postMessage` origin/source/nonce checks, plus the
  WebRTC endpoint codec, data-channel fragmentation/backpressure, candidate caching, transport
  selection, DTLS fingerprint binding and relay-only retry.
- **`npm run typecheck`** runs `tsc --noEmit`; **`npm run build`** regenerates protos, typechecks
  and runs the Vite production bundle.
- **Flutter tests:** the repository's full `flutter analyze` / `flutter test` suites import the
  native bridge; on a developer checkout without the gitignored `flutter/lib/generated_bridge.dart`
  (normally restored from the CI `bridge-artifact`), run the pure-Dart web tests directly instead:
  `flutter test test/web_video_frame_queue_test.dart test/web_terminal_launch_test.dart`. The web
  build itself uses `flutter/lib/web/bridge.dart` through conditional imports and does not need
  generated bridge codegen.

### Manual browser E2E checklist (required before first release)

Run this against a real self-hosted hbbs/hbbr deployment with a trusted HTTPS/WSS reverse proxy and
real controlled peers. Use temporary test IDs and passwords, never real credentials, and keep logs
free of IDs, passwords and keys. Record the commit, browser versions, peer/server versions and
results. The browser E2E gate is separate from the automated tests above.

- **Connection and remote desktop (Chrome and Edge, current stable):** valid connection; wrong
  password; offline ID; reconnect after WSS interruption; live video updates for both VP9 and VP8;
  quality/fullscreen changes; left/middle/right mouse buttons, double-click and wheel; keyboard
  and modifier keys; held keys released on blur/page hide/dialog; explicit error for an
  unsupported codec or unauthorized peer; no active WSS, decoder or VideoFrame left after closing
  the page/session.
- **Clipboard and multi-display:** bidirectional Chinese/English text with toolbar send/receive
  actions; denied clipboard permission shows the manual fallback and still allows copy/paste;
  remote-display switching back and forth keeps frames, cursor and input coordinates correct; no
  stale frames/input from the previous display.
- **File transfer:** small and large files, multiple files, folder upload/download including empty
  directories and Chinese filenames; upload and download overwrite/skip confirmation (including
  remember), cancellation and failed-close error reporting; download destination chosen from the
  click and picker-cancel handling; remote create/rename/delete; reload during transfer leaves a
  clear interrupted state; verify downloads/uploaded content by SHA-256.
- **Remote terminal:** toolbar opens a new tab whose URL contains only peer ID and nonce (no
  password); credentials arrive via the one-time same-origin `postMessage`; original desktop stays
  connected during terminal use; UTF-8 input/output, resize and copy/paste; closing the terminal
  tab does not affect the desktop; popup blocked guidance works; messages from a wrong origin,
  wrong window or replayed nonce are ignored; peer without terminal support gives a clear error.
- **WebRTC direct transport:** same-host Chrome and LAN Chrome/Edge against a WebRTC-capable
  controlled peer establish a direct pair (quality monitor shows direct + `Transport=WebRTC`);
  video, input and clipboard keep working over it. A peer without a WebRTC answer, blocked UDP or
  explicit force-relay falls back to the WSS relay within the timeout bounds with a single
  connection state. A TURN-selected pair is reported as relayed, never as P2P. A fingerprint or
  identity mismatch sends no login data and retries once with a fresh relay-only rendezvous.
  Closing the session leaves no PeerConnection, DataChannel or timer behind.
- **Compatibility:** current stable RustDesk controlled peer passes all first-release features;
  official 1.2.3 controlled peer passes basic VP9 video and mouse/keyboard, with features absent
  in that version disabled or reported explicitly.
- **Server settings and privacy:** default `/ws/id` and `/ws/relay` works; custom
  `websocket-id-url` / `websocket-relay-url` overrides work; `ws://` is rejected and HTTPS is
  required; wrong server public key or untrusted certificate fails without downgrade; passwords,
  2FA codes, clipboard text, terminal output and file contents do not appear in the URL,
  `localStorage` or logs; closing the page releases all sessions and resources.
