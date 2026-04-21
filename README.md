# dstash-panel
# THIS APP WAS CODED ALMOST ENTIRELY BY CLAUDE!!! I AM NOT A DEVELOPER AND MY ABILITY TO PROPERLY REVIEW LLM CODE IS LIMITED!!!

A self-hosted web panel for your DiapStash change history. Shows your recent changes, tracks wearing streaks, calculates time-based punishments, and optionally syncs with Chaster for lock session tracking.

Client-side SPA (vanilla TypeScript + Vite), OAuth 2.0 + PKCE — no backend, no database, nothing stored server-side.

## Features

- **Change feed** — paginated history of DiapStash changes with type names, wetness/messiness levels, leak flags, notes, and tags
- **Wearing streak tracker** — current and longest streak with configurable break threshold
- **Punishment system** — configurable time penalty per streak break, stacks if not served before the next break
- **Chaster integration** — syncs lock sessions to show a timeline alongside the feed; tracks time served against punishment owed
- **Admin panel** — all settings in one place, accessible on a separate port so it can be kept off the public web

---

## 1. Register a DiapStash OAuth app

1. Sign in at <https://account.diapstash.com> and open the **API Access** tab.
2. Create a new application:

   | Field | Value |
   |---|---|
   | Application type | `Javascript Web App` (PKCE — no client secret) |
   | Redirect URL | `http://localhost:5173/` (dev) or `https://your-server-ip/` (production) |
   | Allowed Origin | `http://localhost:5173` (dev) or `https://your-server-ip` (production) |
   | Scopes | `cloud-sync.history`, `cloud-sync.types`, `offline_access` |

3. Copy the **Client ID** — you'll need it in the next step.

---

## 2. Register a Chaster OAuth app (optional)

Chaster integration enables the lock timeline and punishment tracking. Skip this section if you don't use Chaster.

1. Go to <https://chaster.app/developers> and create a new OAuth application.
2. Set the following:

   | Field | Value |
   |---|---|
   | Redirect URL | `http://localhost:5173/` (dev) or `https://your-server-ip/` (production) |
   | Scopes | `locks`, `profile` |

3. Copy the **Client ID**.

---

## 3. Local development

```sh
git clone https://github.com/StraySignal/dstash-panel.git
cd dstash-panel
cp .env.example .env
```

Edit `.env` and fill in your client IDs:

```env
VITE_DS_CLIENT_ID=your-diapstash-client-id
VITE_CHASTER_CLIENT_ID=your-chaster-client-id   # optional
```

Then run the dev server:

```sh
npm install
npm run dev
```

Open <http://localhost:5173/> and click **Sign in**.

The admin panel is at <http://localhost:5173/admin> (gear icon in the top-right).

---

## 4. Production deployment (self-hosted)

Build and run the production server:

```sh
npm run build
npm run serve
```

This starts two HTTP listeners:

| Port | Access |
|---|---|
| `5173` | Public — serves the panel, `/admin` returns 404 |
| `5174` | Admin — full access including settings |

**Important:** browsers block `crypto.subtle` (required for OAuth) over plain HTTP on non-localhost origins. Put a TLS-terminating reverse proxy (nginx, Caddy, Traefik) in front of port `5173` so the panel is served over HTTPS. The install script below handles this automatically.

Ports can be overridden with environment variables:

```sh
PUBLIC_PORT=80 ADMIN_PORT=8080 npm run serve
```

---

## 5. Server install (Proxmox LXC or any Debian/Ubuntu container)

Run this one-liner as root inside the container:

```sh
bash -c "$(curl -fsSL https://raw.githubusercontent.com/StraySignal/dstash-panel/develop/install.sh)"
```

The installer will:

- Install Node.js 20 LTS, git, nginx, and dependencies via apt
- Generate a self-signed TLS certificate and configure nginx as an HTTPS reverse proxy on port 443
- Clone the repo to `/opt/dstash-panel`
- Prompt for your OAuth client IDs (with the exact HTTPS redirect URL to register)
- Build the app
- Install and start a `systemd` service (`dstash-panel`)
- Add a login status banner showing whether the service is running
- Install a `dstash-update` command for pulling future updates

Your browser will show a certificate warning the first time — click **Advanced → Proceed**. This is expected with a self-signed cert. If you have a domain, you can replace the cert with one from Let's Encrypt after install.

**To update after install:**

```sh
dstash-update
```

This stops the service, pulls the latest from `develop`, rebuilds, and restarts. Your `.env` is preserved.

---

## Project structure

| File | Purpose |
|---|---|
| `src/main.ts` | Boot, routing, view rendering |
| `src/oauth.ts` | DiapStash PKCE flow + token storage |
| `src/chaster.ts` | Chaster OAuth + lock fetching |
| `src/api.ts` | DiapStash API client + type-name cache |
| `src/feed.ts` | Feed rendering |
| `src/settings.ts` | Settings read/write (localStorage) |
| `src/streak.ts` | Streak calculation |
| `src/punishment.ts` | Punishment calculation |
| `server.js` | Dual-port production HTTP server |
| `install.sh` | Server installer script |
