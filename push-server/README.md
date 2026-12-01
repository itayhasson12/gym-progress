# Push server (rest-over notifications)

A Cloudflare Worker that sends the "Rest over" Web Push when the app is in the
background at the end of a rest. It's the app's only server-side piece; see the
exception in `CLAUDE.md`.

- `POST /schedule` `{ subscription, endsAt, title, body }`: send a push at `endsAt`
  (at most 1 hour ahead). Scheduling again replaces the previous one.
- `POST /cancel` `{ subscription }`: drop the pending push.

One Durable Object per subscription stores the pending push and fires it with an
alarm, then deletes it. Bodies are JSON sent as `text/plain` (no CORS preflight).
Push encryption and VAPID signing use Web Crypto only (`src/webpush.ts`).

**Free plan only.** SQLite-backed Durable Objects are the only kind the Free plan
allows; going over a free limit makes requests fail, it never charges.

## Deploy

From `push-server/`:

1. `npm install`
2. `npx wrangler login` (opens the browser; free Cloudflare account)
3. Keys, once: `node scripts/make-vapid-keys.mjs <file outside the repo>` prints the
   public key. Put it in `src/lib/pushConfig.ts` (`VAPID_PUBLIC_KEY`).
4. `npx wrangler secret put VAPID_PRIVATE_JWK < <that file>`, then delete the file.
5. `npx wrangler deploy` prints the URL. Put it in `src/lib/pushConfig.ts` (`PUSH_SERVER_URL`).

`ALLOWED_ORIGINS` in `wrangler.jsonc` must include the app's origin.
Logs: `npx wrangler tail`.
