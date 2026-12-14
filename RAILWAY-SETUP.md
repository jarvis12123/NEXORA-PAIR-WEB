# NEXORA Railway Worker Setup

This document describes the fresh Railway Worker deployment
for NEXORA PAIR WEB.

## 1. Repository

Use the new repository only:

    jarvis12123/NEXORA-RAILWAY-WORKER

Default branch:

    main

Do not reuse source code, sessions, credentials, encryption
keys or configuration from previous Worker repositories.

The Worker must be implemented as a fresh codebase.

## 2. Railway service

Create a new Railway service from:

    NEXORA-RAILWAY-WORKER

Recommended commands will be defined by the new Worker's
package.json.

Use the Railway-provided PORT environment variable.
Do not hardcode a public port.

Configure:

- Health check path: /health
- One active replica
- Persistent service deployment

The Worker stores WhatsApp authentication in Supabase.
A local Railway volume is not a replacement for the
encrypted Supabase auth store.

## 3. Railway environment variables

Configure these in Railway service variables:

- SUPABASE_URL
- SUPABASE_SERVICE_ROLE_KEY
- SESSION_SECRET
- WORKER_API_TOKEN

The SESSION_SECRET must match the Vercel value exactly.

The WORKER_API_TOKEN must match the Vercel value exactly.

Do not paste secrets into GitHub, source files or chat.

Do not change SESSION_SECRET after encrypted authentication
records have been saved.

## 4. Vercel environment variables

Configure these in Vercel:

- SUPABASE_URL
- SUPABASE_SERVICE_ROLE_KEY
- SESSION_SECRET
- WORKER_API_URL
- WORKER_API_TOKEN
- SITE_USER
- SITE_PASSWORD

WORKER_API_URL must be the public Railway service URL.

## 5. Supabase

Use only the new NEXORA Supabase project.

The Website and Worker share these tables:

- jarvis_pairing_state
- jarvis_auth_state
- jarvis_session_state
- jarvis_worker_control
- jarvis_pairing_notifications

Do not connect an old Supabase project.

Do not import old session records or encryption keys.

The service-role key must only be used server-side.

## 6. Worker API contract

The Worker must implement:

    GET /health

    POST /v1/pairing/start

    POST /v1/pairing/disconnect

All Worker API routes except the public health endpoint
must require the shared bearer token.

### Start request

    {
      "pairingId": "UUID",
      "method": "qr"
    }

or:

    {
      "pairingId": "UUID",
      "method": "code"
    }

The Worker reads the pairing row from Supabase.

For Pair Code mode, the Worker decrypts the phone number
from the encrypted Supabase fields.

Never accept a plaintext phone number in the Worker API body.

### Disconnect request

    {
      "preserveSession": true
    }

Disconnect must stop the active socket without deleting
saved authentication records.

Logout/reset must be a separate operation.

## 7. Session ownership

- Only one Railway Worker instance may own the active socket.
- Use one stable session ID.
- Reuse the existing session ID after Worker restarts.
- Persist authentication changes to Supabase.
- Do not clear auth during pairing regeneration.
- Do not clear auth during disconnect.
- Handle duplicate start requests safely.
- Handle expired pairing requests safely.

## 8. WhatsApp confirmation

After successful linking:

- Save the auth state first.
- Save the connected account JID.
- Confirm only to the verified individual JID belonging
  to the account that just linked.
- Never send to groups, broadcasts or unverified @lid JIDs.
- Use an idempotency record to avoid duplicate confirmations.

Do not persist incoming message bodies.

## 9. Deployment verification

After the Worker is implemented and deployed:

1. Confirm GET /health returns a healthy response.
2. Confirm the Website can reach the Worker.
3. Test QR pairing with the owner's own WhatsApp account.
4. Test Pair Code pairing with the owner's own number.
5. Confirm the session is saved in Supabase.
6. Restart Railway and verify the same session is reused.
7. Test disconnect and confirm auth records remain.
8. Test reconnect.
9. Confirm no duplicate connection messages are sent.
10. Confirm no incoming message bodies are persisted.

Do not declare the system production-ready until these
checks have actually passed.
