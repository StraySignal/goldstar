# Goldstar ⭐
# THIS APP WAS CODED ALMOST ENTIRELY BY CLAUDE!!! I AM NOT A DEVELOPER AND MY ABILITY TO PROPERLY REVIEW LLM CODE IS LIMITED!!!

A self-hosted gold-star chart for good little ones. It reads your DiapStash change history, shows your recent changes, tracks wearing streaks, and can reward or punish you by adding or removing time on a Chaster lock.

A small Node server does the work. It keeps your DiapStash and Chaster sign-ins, your settings and the event log in `data/`, and syncs in the background. The web page is a public view of that data plus a password-protected `/admin` page.

## Features

- **Change feed**: your DiapStash history with type names, wetness/messiness, leaks, notes and tags
- **Streaks**: current and longest wearing streak, with a configurable break threshold
- **Punishments**: time added per streak break, missed overnight or missed milestone
- **Rewards**: time removed for streak days, overnight wear, and an optional milestone day off
- **Chaster**: lock timeline, time served against punishment owed, and automatic time changes on the lock you pick
- **Vacation mode**: pauses punishments for a date range
- **Admin page** at `/admin`, behind a password

---

## 1. Register a DiapStash OAuth app

1. Sign in at <https://account.diapstash.com> and open the **API Access** tab.
2. Create a new application:

   | Field | Value |
   |---|---|
   | Application type | `Javascript Web App` (PKCE, no client secret) |
   | Redirect URL | `http://localhost:5173/admin` (dev) or `https://your-domain.com/admin` (production) |
   | Allowed Origin | `http://localhost:5173` (dev) or `https://your-domain.com` (production) |
   | Scopes | `cloud-sync.history`, `cloud-sync.types`, `offline_access` |

3. Copy the **Client ID**.

## 2. Register a Chaster OAuth app (optional)

Skip this if you don't use Chaster.

1. Go to <https://chaster.app/developers> and create an OAuth application.
2. Redirect URL: same as above. Scopes: `locks`, `keyholder`, `profile`.
3. Copy the **Client ID** and **Client secret**. The secret stays on the server.

---

## 3. Local development

```sh
git clone https://github.com/StraySignal/goldstar.git
cd goldstar
cp .env.example .env     # fill in ADMIN_PASSWORD, TZ and the client IDs
npm install
```

Run the server and the front end in two terminals:

```sh
npm run dev:server       # API on http://localhost:3000 (rebuilds on start)
npm run dev              # front end on http://localhost:5173, proxies /api to :3000
```

Open <http://localhost:5173/admin>, log in, and click **Connect DiapStash**.

Tests: `npm test`. Typecheck: `npm run typecheck`.

---

## 4. Production

```sh
npm run build            # builds dist/ (front end) and dist-server/ (server)
npm run serve            # port 3000, override with PORT=xxxx
```

OAuth needs HTTPS, so put a reverse proxy in front (Cloudflare Tunnel, Caddy, nginx with a cert).

The admin password protects `/admin` and the admin API. If you also want Cloudflare Access in front, cover both `your-domain.com/admin*` **and** `your-domain.com/api/admin*`.

## 5. Server install (Proxmox LXC or any Debian/Ubuntu container)

Run as root inside the container:

```sh
bash -c "$(curl -fsSL https://raw.githubusercontent.com/StraySignal/goldstar/develop/install.sh)"
```

The installer:

- installs Node.js 22 LTS and git
- clones the repo to `/opt/goldstar`
- asks for the admin password, your time zone and the OAuth client IDs
- builds the app
- creates a `goldstar` system user and a `systemd` service (`goldstar`) on port 3000
- adds a login banner showing whether the service is running
- installs a `goldstar-update` command for future updates

To update: `goldstar-update`. It pulls `develop`, rebuilds and restarts. Your `.env` and `data/` are kept.

---

## How it works

| Path | Purpose |
|---|---|
| `src/core/` | Shared logic (streaks, punishment, event rules, settings), pure and tested |
| `src/views/public.ts` | Public page |
| `src/views/admin.ts` | Admin page |
| `src/feed.ts` | Change timeline rendering |
| `src/oauth.ts` | Starts DiapStash/Chaster sign-in, hands the code to the server |
| `src/api.ts` | Calls to this app's server |
| `server/index.ts` | HTTP server and routes |
| `server/engine.ts` | Background sync: changes → locks → events → apply to lock |
| `server/dstash.ts`, `server/chaster.ts` | API clients |
| `server/auth.ts` | Admin password, sessions, login throttling |
| `install.sh` | Server installer |

Everything the server stores lives in `data/` (tokens, settings, change cache, event log, sessions). Back it up if you care about the event history; don't commit it.

Events only start counting from the **lookback** date you set in admin, and time changes are only sent to Chaster once you pick or create a lock. Each event is applied once. If one fails, it waits for you to press **Retry failed**.
