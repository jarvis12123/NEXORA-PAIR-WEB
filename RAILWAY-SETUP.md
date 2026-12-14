# Railway persistent worker setup

This patch adds the persistent HTTP API to the existing `masterhub206-wq/jarvis-worker` codebase.

## 1. Apply source changes

- Add `src/server.ts`.
- Apply `PATCHES/connection.ts.change.md` to remove the old generic connection message.
- Merge `package.json.patch.json` into the existing `package.json` (keep all existing dependencies and scripts).
- Keep the existing `SESSION_ID` value `jarvis-primary` unless you intentionally migrate the encrypted auth records.

## 2. Apply Supabase migration

Run `supabase/migrations/20261214_pairing_notifications.sql` in the SQL Editor of `dxuadwvmidvjsofoetqq`.

The existing four pairing/session tables are reused. The extra table is only for deduplicating the confirmation message.

## 3. Railway variables

Set these on the Railway worker service:

- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `SESSION_SECRET` — must be exactly the same 32-byte key used by Vercel.
- `SESSION_ID=jarvis-primary`
- `WORKER_API_TOKEN` — a long random shared secret; same value in Vercel.
- `PORT` is supplied by Railway; do not hardcode it.

Set the same `WORKER_API_URL` and `WORKER_API_TOKEN` on Vercel. Never paste secrets into chat or commit them.

## 4. Railway deployment settings

- Source repository: `masterhub206-wq/jarvis-worker`, branch `main`.
- Build command: `npm run build`.
- Start command: `npm start`.
- Keep exactly one replica because one Baileys session must have one active socket owner.
- Health check path: `/health`.
- Add a persistent Railway volume only if the worker needs local temporary files; WhatsApp auth is stored encrypted in Supabase.

## 5. Pairing behavior

- `POST /v1/pairing/start` accepts the pending `pairingId` and `method`.
- QR mode publishes QR data to `jarvis_pairing_state`.
- Pair Code mode decrypts the phone number from the existing encrypted fields and publishes the code.
- The worker stores one stable session ID in `jarvis_session_state` and reuses it across restarts.
- Disconnect stops the socket and flushes auth writes but does not clear encrypted auth.
- Successful linking saves the account JID and session status before attempting the single confirmation message.
- Confirmation only goes to the verified individual JID of the account that just linked. It does not send to contacts, groups, broadcasts, or `@lid`.
- The confirmation uses an at-most-once database claim. If a send fails after the claim, it is not automatically retried; this avoids duplicate messages in crash/restart edge cases.

## 6. Important existing-code review

The existing `src/worker/pair.ts` and GitHub Actions pairing workflow are the old ephemeral pairing path. Do not run the old GitHub Actions pairing workflow alongside this persistent Railway worker. Disable the old pairing workflow after the Railway worker is deployed and verified, otherwise two processes may compete for the same Baileys session.

## 7. Verification checklist

After merging and deploying:
1. `npm run typecheck`
2. `npm run build`
3. `GET /health` returns `{ "ok": true }`.
4. Website QR mode: QR appears, scan with your own WhatsApp device.
5. Website Pair Code mode: use only your own WhatsApp number.
6. Verify `jarvis_session_state.session_id` remains the same after a Railway restart.
7. Verify the confirmation message has correct number, Supabase status, measured ping, and verified JID.
8. Verify exactly one row with `status='sent'` exists in `jarvis_pairing_notifications` for that pairing ID.
9. Verify no incoming message bodies are persisted.
