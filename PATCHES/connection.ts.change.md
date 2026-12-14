# Required one-time edit to `src/bot/connection.ts`

The current file sends a generic `"J.A.R.V.I.S. WhatsApp linked successfully."` message inside the `connection === "open"` event. The new persistent `src/server.ts` sends the detailed confirmation after it has saved the connected state and measured Supabase latency.

To avoid sending two messages, remove the existing generic send block from `connection.update`:

```ts
        if (
          linkAttemptActive &&
          !confirmationSent &&
          socket.user?.id
        ) {
          const ownJid = socket.user.id;

          confirmationSent = true;
          linkAttemptActive = false;

          void safeSendText(
            socket,
            ownJid,
            "J.A.R.V.I.S. WhatsApp linked successfully.",
          ).catch((error) => {
            console.error(
              "[Connection] Confirmation message failed:",
              getDisconnectDetails(error),
            );
          });
        }
```

Replace it with:

```ts
        // The persistent Railway API owns the detailed, idempotent
        // connection confirmation after the Supabase session row is saved.
        if (linkAttemptActive) {
          linkAttemptActive = false;
          confirmationSent = true;
        }
```

Do not remove `safeSendText` import: other code may use it in this module or later patches. Keep the existing incoming-message behavior unchanged; message bodies must not be stored.
