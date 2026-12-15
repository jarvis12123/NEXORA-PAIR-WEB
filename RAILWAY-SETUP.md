
# NEXORA Railway Worker Setup

Complete deployment and integration guide for:

- NEXORA PAIR WEB
- NEXORA RAILWAY WORKER
- Supabase WhatsApp session storage
- Railway Worker hosting
- Vercel Pair Website hosting

---

## 1. Project Repositories

### Pair Website

Repository:

    https://github.com/jarvis12123/NEXORA-PAIR-WEB

Default branch:

    main

### Railway Worker

Repository:

    https://github.com/jarvis12123/NEXORA-RAILWAY-WORKER

Default branch:

    main

Keep the Pair Website and Worker as separate projects.

The Pair Website handles the pairing interface and server-side API requests.

The Railway Worker manages the WhatsApp connection and encrypted authentication state.

Do not create a second WhatsApp socket inside the Pair Website.

---

## 2. Railway Service Setup

Create or open the Railway project connected to:

    NEXORA-RAILWAY-WORKER

Configure the service using the repository's package.json scripts.

Use the Railway-provided PORT environment variable.

Do not hardcode the public port.

### Recommended service settings

- Health check path: `/health`
- Active replicas: 1
- Restart policy: enabled
- Public networking: enabled
- Persistent deployment: enabled

Only one Worker instance should own the active WhatsApp socket.

### Important

WhatsApp authentication is stored in Supabase using encrypted records.

A Railway Volume is not a replacement for the encrypted Supabase authentication store.

Do not add Docker VOLUME instructions as a substitute for Railway Volumes.

---

## 3. Railway Environment Variables

Open:

    Railway
    → NEXORA Worker Service
    → Variables

Configure the following variables:

| Variable | Required |
|---|---|
| SUPABASE_URL | Yes |
| SUPABASE_SERVICE_ROLE_KEY | Yes |
| SESSION_SECRET | Yes |
| WORKER_API_TOKEN | Yes |
| WORKER_INSTANCE_ID | Optional |

### SUPABASE_URL

The URL of the NEXORA Supabase project.

### SUPABASE_SERVICE_ROLE_KEY

The Supabase service-role key.

This key must remain private and must never be exposed in browser-side code.

### SESSION_SECRET

The encryption secret used for WhatsApp authentication storage.

Requirements:

- Exactly 64 hexadecimal characters.
- Must match the Pair Website's SESSION_SECRET.
- Must remain unchanged after encrypted authentication records are saved.

Changing this value can make previously saved authentication records unreadable.

### WORKER_API_TOKEN

A strong private token used to authenticate requests between the Pair Website and Worker.

Requirements:

- Must match the Vercel WORKER_API_TOKEN.
- Must remain server-side.
- Must never be placed in frontend JavaScript.
- Must never be committed to GitHub.

### WORKER_INSTANCE_ID

Optional identifier for the Railway Worker instance.

Use a stable identifier if configured.

---

## 4. Vercel Environment Variables

Open:

    Vercel
    → NEXORA-PAIR-WEB
    → Settings
    → Environment Variables

Configure:

| Variable | Required |
|---|---|
| SUPABASE_URL | Yes |
| SUPABASE_SERVICE_ROLE_KEY | Yes |
| SESSION_SECRET | Yes |
| WORKER_API_URL | Yes |
| WORKER_API_TOKEN | Yes |
| SITE_USER | Yes |
| SITE_PASSWORD | Yes |

### WORKER_API_URL

Use the public Railway Worker service URL.

Example format:

    https://your-worker-service.up.railway.app

Do not add an endpoint path to this variable.

The application adds the API paths itself.

### Matching secrets

These values must match between Railway and Vercel:

    SESSION_SECRET
    WORKER_API_TOKEN

Do not paste credentials into GitHub source files, README files, screenshots or chat messages.

After changing Vercel environment variables, redeploy the website so the new values are applied.

---

## 5. Supabase Database

The Pair Website and Railway Worker must use the same NEXORA Supabase project.

The pairing system uses these tables:

### jarvis_pairing_state

Stores temporary pairing requests.

Expected responsibilities:

- Pairing request ID
- Requested pairing method
- QR data
- Pairing code
- Pairing status
- Expiration time
- Encrypted phone number fields
- Connected account JID
- Error information

### jarvis_auth_state

Stores encrypted WhatsApp authentication records.

Expected responsibilities:

- Authentication credentials
- Signal key records
- Encryption information
- Updated timestamps

### jarvis_session_state

Stores the current WhatsApp session status.

Expected responsibilities:

- Stable session ID
- Connection status
- Account JID
- Last saved timestamp
- Connection timestamp

### jarvis_worker_control

Stores Worker ownership and heartbeat information.

Expected responsibilities:

- Worker instance ID
- Active pairing ID
- Active mode
- Heartbeat timestamp

### jarvis_pairing_notifications

Stores pairing notification status and idempotency information.

### Database safety rules

- Do not connect an old Supabase project.
- Do not import old session records.
- Do not expose the service-role key.
- Do not delete authentication records during pairing regeneration.
- Do not delete authentication records during normal disconnect.
- Do not change the existing table structure without reviewing the application code first.

Preserve existing database records.

---

## 6. Worker API Contract

The Pair Website communicates with the Railway Worker through these endpoints.

### 6.1 Health Check

    GET /health

Authentication:

    Not required

Purpose:

- Check whether the Worker HTTP server is responding.
- Check Worker health information.

This endpoint does not prove that WhatsApp is connected.

A healthy HTTP server can exist while WhatsApp is disconnected.

### 6.2 WhatsApp Status

    GET /status

Authentication:

    Authorization: Bearer WORKER_API_TOKEN

Purpose:

- Read current Worker status.
- Read active connection information.
- Check whether the WhatsApp socket is active.
- Read the current session status.
- Read relevant heartbeat and save timestamps.

The website should only report WhatsApp as connected when the Worker confirms that the WhatsApp connection is actually active.

A Supabase session record alone is not sufficient proof of a live connection.

### 6.3 Start Pairing

    POST /pairing/start

Authentication:

    Authorization: Bearer WORKER_API_TOKEN

Content-Type:

    application/json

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

The Worker reads the corresponding pairing request from:

    jarvis_pairing_state

The Worker verifies the pairing ID and request status before starting the pairing process.

For Pair Code mode:

1. The Website stores the phone number in encrypted Supabase fields.
2. The Worker reads the encrypted fields.
3. The Worker decrypts the phone number using SESSION_SECRET.
4. The Worker starts the Pair Code process.

Never send a plaintext phone number in the Worker API request body.

### 6.4 Disconnect

    POST /pairing/disconnect

Authentication:

    Authorization: Bearer WORKER_API_TOKEN

Content-Type:

    application/json

Request:

    {
      "preserveSession": true
    }

Normal disconnect must:

- Stop the active WhatsApp socket.
- Update the pairing state appropriately.
- Preserve encrypted authentication records.
- Preserve the existing session identity.

Normal disconnect must NOT:

- Delete jarvis_auth_state records.
- Reset the encryption secret.
- Delete the session record.
- Clear saved WhatsApp credentials.

A permanent logout or authentication reset must be treated as a separate, explicitly authorized operation.

---

## 7. Pair Website API Responsibilities

The Pair Website is responsible for:

- User authentication.
- Displaying the pairing dashboard.
- Starting QR pairing.
- Starting Pair Code pairing.
- Showing pairing status.
- Displaying QR data when valid.
- Displaying Pair Code when valid.
- Hiding expired QR and Pair Code data.
- Checking live Worker status.
- Requesting normal disconnect.

### Pairing start flow

    User
      |
      v
    NEXORA PAIR WEB
      |
      v
    Supabase pairing request
      |
      v
    Railway Worker /pairing/start
      |
      v
    WhatsApp connection process
      |
      v
    Supabase encrypted authentication storage
      |
      v
    Pair Website status update

### Status flow

    Pair Website
      |
      v
    Worker /health
      |
      v
    Worker /status
      |
      v
    Verify live socket status
      |
      v
    Display actual connection status

The website must not display CONNECTED based only on an old Supabase session status.

---

## 8. WhatsApp Session Ownership

The Railway Worker owns the WhatsApp socket.

Follow these rules:

1. Only one Worker instance should own the active socket.
2. Use one stable session ID.
3. Reuse the existing session ID after Worker restarts.
4. Save authentication changes to Supabase.
5. Do not create duplicate WhatsApp sockets.
6. Do not clear authentication during QR regeneration.
7. Do not clear authentication during Pair Code regeneration.
8. Do not clear authentication during normal disconnect.
9. Reject invalid pairing IDs.
10. Handle expired pairing requests safely.
11. Handle duplicate pairing requests safely.
12. Handle Worker restarts without unnecessarily resetting the session.

### Session persistence

Authentication records must be encrypted before being stored in Supabase.

The encryption secret must remain stable.

If the Worker restarts, it should load the existing saved authentication state and resume the connection when the saved session is eligible for reconnection.

Do not assume that a saved session is connected until the live socket confirms it.

---

## 9. Pairing Security

### QR Pairing

- Generate QR data through the Worker.
- Display only valid QR data.
- Hide QR data after expiration.
- Do not expose private Worker credentials.
- Do not store unnecessary pairing information.

### Pair Code Pairing

- Accept a valid phone number through the protected website.
- Encrypt the phone number before database storage.
- Do not send plaintext phone numbers to the Worker API.
- Do not expose encrypted storage secrets to the browser.
- Hide expired Pair Codes.

### API Security

All Worker endpoints except `/health` must require the shared bearer token.

The Worker must reject:

- Missing authorization headers.
- Invalid bearer tokens.
- Invalid request bodies.
- Invalid pairing IDs.
- Unsupported pairing methods.

The service-role key and encryption secret must never be returned by any public API endpoint.

---

## 10. Pairing Confirmation

After successful WhatsApp linking:

1. Save authentication state first.
2. Save the connected account JID.
3. Update the session status.
4. Update the pairing status.
5. Record notification state where applicable.
6. Avoid sending duplicate confirmations.

Any confirmation message must only be sent to the verified individual account JID belonging to the account that just linked.

Never send confirmation messages to:

- Groups
- Broadcast lists
- Unverified JIDs
- Unverified @lid identifiers

Use idempotency protection to prevent duplicate confirmation messages.

Do not persist incoming WhatsApp message bodies as part of the pairing system.

---

## 11. Deployment Verification

Complete these checks before considering the integration ready.

### Stage A — Railway

1. Confirm the Worker deployment completes.
2. Confirm all required environment variables exist.
3. Open the public `/health` endpoint.
4. Confirm it returns a healthy response.
5. Confirm the Worker is not repeatedly restarting.

### Stage B — Pair Website

1. Confirm Vercel deployment completes.
2. Confirm all required environment variables exist.
3. Confirm the website loads.
4. Confirm login works.
5. Confirm the website can reach the Worker.
6. Confirm the status endpoint handles Worker offline responses.

### Stage C — Worker API

1. Test authenticated `/status`.
2. Confirm unauthorized requests are rejected.
3. Confirm the Worker reports the actual socket status.
4. Confirm the website does not treat an old session record as a live connection.

### Stage D — Pairing

Only after the previous stages pass:

1. Start QR pairing using the owner's own WhatsApp account.
2. Confirm valid QR data appears.
3. Complete pairing.
4. Confirm authentication is saved in Supabase.
5. Confirm the Worker reports the live connection.
6. Verify the website displays CONNECTED.

Pair Code mode can then be tested using the owner's own account.

### Stage E — Session Persistence

1. Confirm the saved session exists.
2. Restart the Railway Worker.
3. Confirm it loads the saved authentication state.
4. Confirm the same session is reused.
5. Confirm no unnecessary new pairing is requested.
6. Test normal disconnect.
7. Confirm authentication records remain in Supabase.
8. Test reconnect.

### Stage F — Security

1. Confirm service-role keys are server-side only.
2. Confirm SESSION_SECRET is not exposed.
3. Confirm WORKER_API_TOKEN is not exposed.
4. Confirm expired QR and Pair Code data are hidden.
5. Confirm duplicate pairing requests are handled safely.
6. Confirm no incoming message bodies are stored by the pairing system.

Do not declare the system production-ready until the required checks have actually passed.

---

## 12. Troubleshooting

### Worker is offline

Check:

- Railway deployment status.
- Railway application logs.
- Railway environment variables.
- Public service URL.
- `/health` response.

### Website cannot reach Worker

Check:

- WORKER_API_URL in Vercel.
- WORKER_API_TOKEN in Vercel.
- WORKER_API_TOKEN in Railway.
- Whether the Railway service has public networking enabled.
- Whether the Worker is listening on the Railway PORT.

### Unauthorized response

Check that:

    Vercel WORKER_API_TOKEN
    =
    Railway WORKER_API_TOKEN

Do not share the token in screenshots or chat.

### WhatsApp shows disconnected

Check:

- Worker `/status`.
- `worker.socket_active`.
- Supabase session status.
- Railway logs.
- Authentication storage availability.

Do not manually delete authentication records to fix a status-display problem.

### QR code does not appear

Check:

- Pairing request status.
- Pairing expiration time.
- Worker pairing logs.
- Supabase pairing state.
- Website status API response.

### Pair Code does not appear

Check:

- Phone number validation.
- Encrypted phone number fields.
- SESSION_SECRET consistency.
- Pairing request expiration.
- Worker logs.

Do not send plaintext phone numbers through Worker API requests.

### Session does not resume after restart

Check:

- `jarvis_auth_state` records.
- `jarvis_session_state`.
- SESSION_SECRET consistency.
- Worker startup logs.
- Supabase connectivity.

Do not reset or delete saved authentication records without first identifying the problem.

---

## 13. Important Maintenance Rules

- Keep the Pair Website and Worker separate.
- Keep one active Worker instance.
- Keep one stable WhatsApp session.
- Preserve encrypted authentication records.
- Keep secrets out of source code.
- Keep Supabase service-role access server-side.
- Do not introduce a second WhatsApp socket.
- Do not use stale database status as proof of a live connection.
- Do not reset sessions during ordinary deployments.
- Do not make destructive database changes without explicit authorization.

---

## 14. Production Readiness

The system is ready for production only after:

- [ ] Railway Worker deploys successfully.
- [ ] Worker health endpoint works.
- [ ] Authenticated Worker status works.
- [ ] Pair Website can communicate with Worker.
- [ ] QR pairing works.
- [ ] Pair Code pairing works.
- [ ] Supabase authentication storage works.
- [ ] Worker restart recovery works.
- [ ] Normal disconnect preserves authentication.
- [ ] Reconnection works.
- [ ] Expired pairing data is hidden.
- [ ] API authentication works.
- [ ] No duplicate active socket is created.
- [ ] No secrets are exposed to the browser.

**Deployment status must be based on actual verification, not assumptions.**
