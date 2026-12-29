# simplehermesui

**Debloated Hermes UI for simpletons.**

A single-screen, mobile-first chat client for a self-hosted [Hermes Agent](https://github.com/NousResearch/hermes-agent) gateway, plus a tiny Rust reverse-proxy backend so the whole thing is one static binary and one service.

Built after the official admin dashboard proved bloated and laggy on events. This one does what you actually do on a phone: **command the agent, watch it work, answer its prompts**.

## What it does

- Chat transcript with streaming replies, markdown and code blocks.
- Live process display: `Thinking… 4s` → per-tool rows as they run → `Worked for 12s · 2 tools` (tap to expand the trace).
- Slash-command popover (`/new`, `/stop`, `/sessions`, `/help`); other `/commands` go to the gateway's `slash.exec`.
- Inline approval cards (once / session / always / deny) and clarify cards (choices + free text).
- Session drawer with previews, resume-last on reload, new session, sign out.
- Reconnect with a fresh single-use WS ticket each dial, backoff retry, server-authoritative re-hydration via `session.resume`.
- Mobile-first, safe-area aware, system light/dark, no webfonts, no framework, no build step for the frontend.

## How it's built

```
browser (PWA) ──▶ simplehermesui (Rust, std only) ──▶ Hermes gateway 127.0.0.1:9119
                    ├─ /            static files from www/   (Host: hermesui.lan, 127.0.0.1, localhost)
                    ├─ /api/*       raw HTTP proxy (cookie auth passes through)
                    ├─ /auth/*      login/logout proxy
                    ├─ /api/ws      WebSocket upgrade passthrough (streaming, no buffering)
                    └─ Host: other  forwarded to 127.0.0.1:8300 (wake dashboard, untouched)
```

- **Backend:** `src/main.rs`, Rust standard library only (no crates). Thread-per-connection, byte-for-byte streaming proxy, embedded file server for `www/`.
- **Frontend:** `www/index.html`, `www/app.js` (vanilla ES module), `www/lib.js` (pure helpers), `www/style.css`. Talks to the gateway's newline JSON-RPC over `/api/ws`:

  `POST /auth/password-login {provider:"basic",...}` → cookies
  `POST /api/webapp/socket-ticket?socket=gateway` (fallback `/api/auth/ws-ticket`) → one-use ticket
  `ws /api/ws?ticket=…` → `gateway.ready` → `client.capabilities {server_requests:true}`
  `session.list` / `session.resume` / `session.create` / `prompt.submit` / `session.interrupt`
  events: `message.start/delta/interim/complete`, `tool.start/complete`, `status.update`, `session.title`, `session.usage`
  server requests: `approval` / `clarify` (answered by JSON-RPC id)

## Run it

```bash
./build.sh                       # rustc -O -o hermes-ui src/main.rs
./hermes-ui 0.0.0.0:9130 127.0.0.1:9119 ./www
```

or as a service: `deploy/hermes-ui.service` (edit paths if not `/root/simplehermesui`), `systemctl enable --now hermes-ui`.

Open **http://hermesui.lan/** (port 80, no `:9130` needed) and sign in with the gateway's basic-auth username/password.
`http://hermesui.lan:9130/` works too.

Port 80 dispatch: `hermesui.lan` reaches this server; every other `Host` header on port 80 is forwarded to the
wake dashboard on `127.0.0.1:8300`, so the raw-IP dashboard keeps working. That is done by the existing
`dashboard-port80.service` iptables REDIRECT (80 → 9130) plus host-based routing inside the binary.

## Tests

```bash
npm test                         # JS unit tests (node --test) — helpers: esc, md, fmtDur
npm run test:rust                # rustc --test, no cargo: helpers + static serving + traversal guard
npm run test:smoke               # integration smoke against a running instance (default http://127.0.0.1)
```

## Notes

- Plain HTTP is fine for a LAN. Installable PWA / service worker needs HTTPS (put Caddy or Tailscale Serve in front).
- The binary binds wherever you tell it — keep it on LAN or behind a tunnel; auth is the gateway's own login, there is no separate user store.
- Single user, single server, one screen. That is the feature.

## License

MIT
