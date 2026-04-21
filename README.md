# dstash-panel
# THIS APP WAS CODED ALMOST ENTIRELY BY CLAUDE!!! I AM NOT A DEVELOPER AND MY ABILITY TO PROPERLY REVIEW LLM CODE IS LIMITED!!!

A self-hosted web panel for your DiapStash change history. Shows your recent changes, tracks wearing streaks, calculates time-based punishments, and optionally syncs with Chaster for lock session tracking.

Client-side SPA (vanilla TypeScript + Vite), OAuth 2.0 + PKCE — no backend, no database, nothing stored server-side.

## Features

- **Change feed** — paginated history of DiapStash changes with type names, wetness/messiness levels, leak flags, notes, and tags
- **Wearing streak tracker** — current and longest streak with configurable break threshold
- **Punishment system** — configurable time penalty per streak break, stacks if not served before the next break
- **Chaster integration** — syncs lock sessions to show a timeline alongside the feed; tracks time served against punishment owed
- **Admin panel** — settings at `/admin`, protectable via Cloudflare Access

---

## 1. Register a DiapStash OAuth app

1. Sign in at <https://account.diapstash.com> and open the **API Access** tab.
2. Create a new application:

   | Field | Value |
   |---|---|
   | Application type | `Javascript Web App` (PKCE — no client secret) |
   | Redirect URL | `http://localhost:5173/` (dev) or `https://your-domain.com/` (production) |
   | Allowed Origin | `http://localhost:5173` (dev) or `https://your-domain.com` (production) |
   | Scopes | `cloud-sync.history`, `cloud-sync.types`, `offline_access` |

3. Copy the **Client ID** — you'll need it in the next step.

---

## 2. Register a Chaster OAuth app (optional)

Chaster integration enables the lock timeline and punishment tracking. Skip this section if you don't use Chaster.

1. Go to <https://chaster.app/developers> and create a new OAuth application.
2. Set the following:

   | Field | Value |
   |---|---|
   | Redirect URL | `http://localhost:5173/` (dev) or `https://your-domain.com/` (production) |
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
npm run serve        # default port 3000, override with PORT=xxxx
```

A single HTTP server serves the full app including `/admin`. TLS is required for OAuth — put a reverse proxy (Cloudflare Tunnel, nginx + cert, Caddy) in front of it.

### Protecting the admin panel

The recommended approach is **Cloudflare Access path protection**:

1. Route your domain through a Cloudflare Tunnel to `http://localhost:3000`
2. In **Zero Trust → Access → Applications**, create an application scoped to `your-domain.com/admin*`
3. Add a policy (e.g. email OTP, or your identity provider)

This keeps the public feed open while requiring auth for `/admin` — all on the same domain, so tokens and settings are shared between the two views.

---

## 5. Server install (Proxmox LXC or any Debian/Ubuntu container)

Run this one-liner as root inside the container:

```sh
bash -c "$(curl -fsSL https://raw.githubusercontent.com/StraySignal/dstash-panel/develop/install.sh)"
```

The installer will:

- Install Node.js 20 LTS, git, and dependencies via apt
- Clone the repo to `/opt/dstash-panel`
- Prompt for your OAuth client IDs
- Build the app
- Install and start a `systemd` service (`dstash-panel`) on port 3000
- Add a login status banner showing whether the service is running
- Install a `dstash-update` command for pulling future updates

Point your Cloudflare Tunnel at `http://container-ip:3000` and set up Cloudflare Access for `/admin*` as described above.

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
| `server.js` | Production HTTP server |
| `install.sh` | Server installer script |
