# NEXORA PAIR WEB

Private WhatsApp pairing dashboard built with Next.js,
Supabase and a persistent Railway Worker.

## Architecture

- Vercel hosts the website and server-side API routes.
- Railway owns the single persistent Baileys connection.
- Supabase stores pairing state and encrypted authentication.
- The browser never receives Supabase service-role credentials.
- The website never creates a WhatsApp socket.

## Required Vercel Environment Variables

Set these in Vercel Project Settings → Environment Variables.

- SUPABASE_URL
- SUPABASE_SERVICE_ROLE_KEY
- SESSION_SECRET
- WORKER_API_URL
- WORKER_API_TOKEN
- SITE_USER
- SITE_PASSWORD

Never commit real secrets to GitHub.
Never expose service-role keys or SESSION_SECRET in browser code.

## Website API

### GET /api/pairing/status

Returns:

- Pairing status
- QR data, while valid
- Pairing code, while valid
- Connected account JID
- Session ID and last saved timestamp
- Supabase ping
- Railway Worker health and ping
- Worker instance and heartbeat information

Expired QR data and pairing codes are not returned.

### POST /api/pairing/start

QR request:

    {
      "method": "qr",
      "regenerate": false
    }

Pair Code request:

    {
      "method": "code",
      "phone": "94771234567",
      "regenerate": false
    }

The phone number is encrypted server-side before it is saved
to Supabase.

The plaintext phone number is never sent to Railway.

The Worker receives only:

    {
      "pairingId": "UUID",
      "method": "code"
    }

Use `regenerate: true` to replace an existing pending pairing
request. Regeneration must not delete saved WhatsApp authentication.

A connected session must be disconnected before starting
a new pairing.

### POST /api/pairing/disconnect

The website sends the Worker:

    {
      "preserveSession": true
    }

This requests the Worker to stop the active socket while
preserving saved authentication records.

Disconnect is not logout or reset.

## Railway Worker API

The Worker must implement these protected endpoints:

### GET /health

Returns worker health information.

### POST /v1/pairing/start

Requires:

    Authorization: Bearer WORKER_API_TOKEN

Request:

    {
      "pairingId": "UUID",
      "method": "qr"
    }

or:

    {
      "pairingId": "UUID",
      "method": "code"
    }

The Worker retrieves the pairing row from Supabase.
For Pair Code mode, it decrypts the phone using the same
server-side SESSION_SECRET contract.

### POST /v1/pairing/disconnect

Requires:

    Authorization: Bearer WORKER_API_TOKEN

Request:

    {
      "preserveSession": true
    }

The Worker must stop the socket and preserve saved auth.

## Supabase

Use only the new NEXORA Supabase project.

Required tables:

- jarvis_pairing_state
- jarvis_auth_state
- jarvis_session_state
- jarvis_worker_control
- jarvis_pairing_notifications

Use service-role credentials only from trusted server-side
environments.

Keep RLS enabled and do not grant public or authenticated
access to private session tables.

## Session rules

- Railway owns one active Baileys socket.
- Use one Railway replica.
- Keep one stable session ID.
- Do not rotate SESSION_SECRET after encrypted auth is saved.
- Disconnect preserves authentication.
- Logout/reset must be a separate explicit operation.
- Regeneration replaces only the pending pairing request.
- Never import old repository sessions or credentials.

## WhatsApp safety

- Use only the owner's verified individual WhatsApp JID.
- Never send automatic messages to groups, broadcasts,
  contacts or unverified `@lid` identifiers.
- Use an idempotency marker for the single connection
  confirmation message.
- Do not persist incoming message bodies.

## Local checks

Install dependencies:

    npm install

TypeScript check:

    npm run typecheck

Production build:

    npm run build

A successful website build does not prove that the Railway
Worker or WhatsApp pairing flow works.

Test QR pairing, Pair Code pairing, session persistence,
disconnect and reconnect separately.
