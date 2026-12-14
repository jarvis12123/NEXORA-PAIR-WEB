# NEXORA-PAIR-WEB integration patch V2

This is a patch for the existing `jarvis12123/NEXORA-PAIR-WEB` repository, not a complete repository ZIP.

## Replace
- `app/api/pairing/start/route.ts`
- `app/api/pairing/status/route.ts`
- `app/api/pairing/disconnect/route.ts`

## Add
- `app/api/auth/logout/route.ts`

## Manual UI edit
Apply `PATCHES/PairConsole-change.txt` to `components/PairConsole.tsx`. The current component was inspected and the instructions target its existing metrics and `Status` type.

## Security and behavior
- Existing `middleware.ts` protects API routes except login; no middleware change is needed.
- Pair Code phone number is encrypted with the existing `encrypt()` helper and saved in `jarvis_pairing_state`.
- Only `{ pairingId, method }` is sent to Railway. Railway must read the row and decrypt the phone server-side.
- `/api/pairing/status` reports Supabase latency and Worker `/health` latency separately.
- `/api/pairing/disconnect` requests a socket disconnect while preserving saved auth.
- Logout only clears the website login cookie; it does not disconnect WhatsApp or delete saved auth.
- No secrets should be pasted into chat or committed. Configure them in Vercel/Railway environment settings.

## Required Worker API
- `GET /health`: public, lightweight, no sensitive values.
- `POST /v1/pairing/start`: Bearer `WORKER_API_TOKEN`; JSON `{ "pairingId": "...", "method": "qr" | "code" }`. Worker reads/decrypts the phone number from Supabase for `code` mode.
- `POST /v1/pairing/disconnect`: Bearer token; JSON `{ "preserveSession": true }`.

The Worker must be the only Baileys socket owner and should run one replica. Its implementation must match this API contract before pairing can work.

## Required environment
Existing `lib/env.ts` requires:
`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SESSION_SECRET`, `WORKER_API_URL`, `WORKER_API_TOKEN`, `SITE_USER`, `SITE_PASSWORD`.

`SESSION_SECRET` must remain the same value used to encrypt existing auth records. Do not rotate it during this patch.

## Verification status
Source files were inspected from the connected GitHub repository. This patch ZIP has not been installed into the repository and has not been run through `npm run typecheck` or `npm run build`. Do not treat it as deployment-ready until those checks pass and the Worker contract is reconciled.
