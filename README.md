# dstash-panel
# THIS APP WAS CODED ALMOST ENTIRELY BY CLAUDE!!! I AM NOT A DEVELOPER AND MY ABILITY TO PROPERLY REVIEW LLM CODE IS LIMITED!!!

A minimal web panel for viewing your recent DiapStash change history. Client-side SPA, OAuth 2.0 + PKCE.

## Setup

1. **Register an OAuth client** at <https://account.diapstash.com> under the *API Access* tab:
   - **Application type:** `Javascript Web App` (PKCE, no client secret)
   - **Redirect URL:** `http://localhost:5173/`
   - **Allowed Origin:** `http://localhost:5173`
   - **Scopes:** `cloud-sync.history`, `cloud-sync.types`
2. Copy `.env.example` to `.env.local` and paste your client ID into `VITE_DS_CLIENT_ID`.
3. Install and run:

   ```
   npm install
   npm run dev
   ```

4. Open <http://localhost:5173/> and click **Sign in**.

## What it does (v1)

- PKCE login against `account.diapstash.com`
- Fetches `/api/v1/history/changes` sorted newest-first
- Resolves diaper type names via `/api/v1/type/types/{id}` (public catalog) with fallback to `/api/v1/type/types/custom/{id}` (user customs)
- Dark-themed feed with state, wetness/messy levels, leak/overflow flags, notes, tags
- Manual refresh button; tokens persist in `localStorage`, refresh-token rotation handled automatically

## Files

- `src/oauth.ts` — PKCE flow + token storage
- `src/api.ts` — API client + type-name cache
- `src/feed.ts` — feed rendering
- `src/main.ts` — entry / routing
- `src/styles.css` — dark theme

## Not in scope for v1

Chaster integration, stock overview, analytics, auto-refresh, hosting config.
