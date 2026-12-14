
# J.A.R.V.I.S. Pair Website V2

Private Next.js pairing console using Supabase
and a persistent Railway WhatsApp Worker.

## Required Vercel Environment Variables

- SUPABASE_URL
- SUPABASE_SERVICE_ROLE_KEY
- SESSION_SECRET
- WORKER_API_URL
- WORKER_API_TOKEN
- SITE_USER
- SITE_PASSWORD

Set secrets directly in Vercel settings.
Never commit .env files or expose service-role keys
in browser code.

## Railway Worker API

### GET /health

Returns a successful HTTP status when the
Railway worker is healthy.

### POST /v1/pairing/start

Authorization:

Bearer WORKER_API_TOKEN

QR request:

{
  "pairingId": "UUID",
  "method": "qr"
}

Pair Code request:

{
  "pairingId": "UUID",
  "method": "code"
}

The website encrypts the phone number and saves
it in jarvis_pairing_state before calling Railway.

The raw phone number is NOT sent to the Worker.

The Worker must retrieve the pairing row using
pairingId and decrypt the phone using the compatible
server-side encryption implementation.

### POST /v1/pairing/disconnect

Authorization:

Bearer WORKER_API_TOKEN

Request:

{
  "preserveSession": true
}

The Worker must stop the WhatsApp socket while
preserving saved authentication records.

## Architecture

- Railway owns the single Baileys socket.
- Website never launches a WhatsApp socket.
- Supabase stores pairing and session state.
- Reuse the existing saved session ID.
- Disconnect preserves authentication.
- Logout/reset must be a separate operation.

## Security

Automatic confirmation messages must only be sent
to the verified linked owner's individual
@s.whatsapp.net JID.

Never send to @lid, groups, broadcasts,
or unverified destinations.

Use a persisted idempotency marker to prevent
duplicate confirmation messages.

## Local checks

npm install
npm run typecheck
npm run build

A successful website build does not prove that
the Railway Worker pairing flow works.

Test QR pairing, Pair Code pairing, session
persistence and disconnect behavior separately.
