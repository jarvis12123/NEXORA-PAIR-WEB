# J.A.R.V.I.S. Pair Website V2

Private Next.js pairing console for the existing Supabase project `dxuadwvmidvjsofoetqq`.

## Features
- Separate QR Code and Pair Code modes.
- Custom designed login page with signed, HTTP-only, SameSite cookies (credentials stored only in server environment variables).
- Live pairing status polling, QR rendering, pair-code display, session ID and last-save display.
- Server-only Supabase service-role access. No service-role key is sent to the browser.
- AES-256-GCM encryption for the phone number stored during pairing.
- Railway worker API integration; no GitHub Actions pairing workflow.
- Disconnect preserves the saved WhatsApp auth session.

## Required environment variables
Copy `.env.example` values into Vercel Project Settings → Environment Variables. Set values directly in Vercel; never commit `.env.local`.

- `SUPABASE_URL`: `https://dxuadwvmidvjsofoetqq.supabase.co`
- `SUPABASE_SERVICE_ROLE_KEY`: Supabase server-side service role key.
- `SESSION_SECRET`: 32 random bytes represented by 64 hexadecimal characters.
- `WORKER_API_URL`: Railway worker public base URL.
- `WORKER_API_TOKEN`: long random shared token, same value in Railway and Vercel.
- `SITE_USER`, `SITE_PASSWORD`: private website login credentials.

## Worker API contract (must be implemented in Railway)
- `POST /v1/pairing/start` authenticated with `Authorization: Bearer <WORKER_API_TOKEN>`, JSON `{ pairingId, method: "qr" | "code", phone? }`.
- `POST /v1/pairing/disconnect` same auth, JSON `{ preserveSession: true }`.
- Worker writes QR/code/status into `jarvis_pairing_state` and maintains singleton `jarvis_session_state.session_id` across restarts. Generate UUID only if no session ID exists; never rotate it on normal restart.
- Worker owns the single Baileys socket and encrypted auth persistence. Website never accesses auth records.

## Automatic linked-device confirmation message
Implement this only inside the Railway worker's **confirmed connection/open event**, after:
1. WhatsApp socket reports `open`.
2. `jarvis_session_state` is updated to `connected` and its stable `session_id` / `account_jid` are saved.
3. `account_jid` is a verified individual WhatsApp JID ending in `@s.whatsapp.net` (never send to `@lid`, groups, broadcasts, or unverified JIDs).
4. The worker has measured a real Supabase round-trip ping (milliseconds). If any required value is missing, skip sending and log a safe error.

Send exactly once per successful new pairing, using a persisted idempotency marker keyed by `pairing_id` (a small table or durable job record recommended). Do not send again on worker restart/reconnect. Destination is the linked account's own verified JID. Use the Baileys socket `sendMessage(accountJid, { text })`. Populate:
- Number from the verified account JID (format digits as +country code; do not use a placeholder).
- Status `Connected`.
- Supabase `Connected` only after a successful DB check.
- Ping from the measured round trip, e.g. `37ms`.
- Jid from the verified JID user portion, without the domain.
- Keep the exact branding footer below.

Message template (replace every value with actual verified data):
```
乂 *J.A.R.V.I.S. - BOT V1*

┌ ◦ *Number* : `+<verified-number>`
│ ◦ *Status* : `Connected`
│ ◦ *Supabase* : `Connected`
│ ◦ *Ping* : `<measured-ms>ms`
└ ◦ *Jid* : *<verified-jid-user>*

> 𝙿𝙾𝚆𝙴𝚁𝙴𝙳 𝙱𝚈  𝑁𝐸𝑋𝑂𝑅𝐴 𝐷𝑒𝑣. &lt;/>
```
Use a single transactional confirmation message only. Do not message contacts, groups, or any other recipients.

## Run locally
```bash
npm install
npm run typecheck
npm run build
npm run dev
```

## Important
The website cannot create QR codes or pair codes by itself. The Railway worker must implement the API contract above. This ZIP contains the website source and integration contract, not a completed Railway worker update. Existing Supabase session/auth data is not deleted by this website.
