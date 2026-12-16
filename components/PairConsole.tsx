
"use client";

import { useCallback, useEffect, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import {
  Copy,
  KeyRound,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Wifi,
} from "lucide-react";

type PairStatus = {
  ok?: boolean;
  uid?: string;
  status: string;
  session_status?: string | null;
  error?: string;
  requested_method?: string | null;
  qr_data?: string | null;
  pairing_code?: string | null;
  account_jid?: string | null;
  session_id?: string | null;
  connected_at?: string | null;
  last_saved_at?: string | null;
  worker_healthy?: boolean;
  error_message?: string | null;
  expires_at?: string | null;
};

function pretty(value: string) {
  return value
    .replaceAll("_", " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export default function PairConsole() {
  const [method, setMethod] = useState<"qr" | "code">("qr");
  const [phone, setPhone] = useState("");
  const [data, setData] = useState<PairStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [checking, setChecking] = useState(true);

  const connected = data?.status === "connected";

  const active = ["starting", "qr", "code"].includes(
    data?.status ?? ""
  );

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/pairing/status", {
        cache: "no-store",
        credentials: "same-origin",
      });

      if (response.status === 401) {
        setData(null);
        return;
      }

      const result = (await response.json()) as PairStatus;

      if (response.ok) {
        setData(result);
        setError("");
      } else if (result.error) {
        setError(result.error);
      }
    } catch {
      // The next polling cycle retries.
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    void load();

    const timer = window.setInterval(() => {
      void load();
    }, 2500);

    return () => window.clearInterval(timer);
  }, [load]);

  async function start() {
    setBusy(true);
    setError("");
    setNotice("");

    try {
      const response = await fetch("/api/pairing/start", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          method,
          phone:
            method === "code"
              ? phone.replace(/\D/g, "")
              : undefined,
        }),
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(
          result.error || "Could not start pairing."
        );
      }

      setNotice(
        `Pairing started for UID ${result.uid ?? "created"}.`
      );

      await load();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Pairing request failed."
      );
    } finally {
      setBusy(false);
    }
  }

  async function cancelPairing() {
    setBusy(true);
    setError("");
    setNotice("");

    try {
      const response = await fetch("/api/pairing/disconnect", {
        method: "POST",
        credentials: "same-origin",
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(
          result.error || "Could not cancel pairing."
        );
      }

      setNotice(
        "Pairing cancelled. Saved session data was preserved."
      );

      await load();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Cancel request failed."
      );
    } finally {
      setBusy(false);
    }
  }

  async function copy(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      setNotice(`${label} copied.`);
      setError("");
    } catch {
      setError("Clipboard access is unavailable.");
    }
  }

  return (
    <main className="pair-page">
      <header className="pair-header">
        <div className="brand">
          <div className="brand-mark">N</div>

          <div>
            <strong>NEXORA</strong>
            <span>J.A.R.V.I.S. DEVICE PAIRING</span>
          </div>
        </div>

        <div className="secure-label">
          <ShieldCheck size={15} />
          PRIVATE SESSION
        </div>
      </header>

      <section className="pair-intro">
        <span className="eyebrow">
          SECURE WHATSAPP CONNECTION
        </span>

        <h1>Link your WhatsApp.</h1>

        <p>
          Connect your WhatsApp device to your own
          J.A.R.V.I.S. UID. Your saved session remains
          on the server.
        </p>
      </section>

      <section className="pair-card">
        <div className="card-heading">
          <div>
            <span className="eyebrow">PAIRING METHOD</span>
            <h2>Choose how to connect</h2>
          </div>

          <span
            className={`state-pill ${connected ? "online" : ""}`}
          >
            <i />
            {checking
              ? "Checking"
              : pretty(data?.status ?? "not paired")}
          </span>
        </div>

        <div className="method-tabs">
          <button
            type="button"
            className={
              method === "qr"
                ? "method-tab selected"
                : "method-tab"
            }
            onClick={() => {
              setMethod("qr");
              setError("");
            }}
            disabled={busy || connected || active}
          >
            <QrCode size={17} />
            QR Code
          </button>

          <button
            type="button"
            className={
              method === "code"
                ? "method-tab selected"
                : "method-tab"
            }
            onClick={() => {
              setMethod("code");
              setError("");
            }}
            disabled={busy || connected || active}
          >
            <KeyRound size={17} />
            Pair Code
          </button>
        </div>

        {method === "qr" ? (
          <div className="qr-stage">
            {data?.status === "qr" && data.qr_data ? (
              <div className="qr-white">
                <QRCodeSVG
                  value={data.qr_data}
                  size={230}
                  level="H"
                  includeMargin
                />
              </div>
            ) : (
              <div className="qr-empty">
                <QrCode size={48} />

                <strong>
                  {connected
                    ? "WhatsApp linked"
                    : "Your QR code appears here"}
                </strong>

                <span>
                  {connected
                    ? "Your WhatsApp account is connected."
                    : "Choose Start Pairing to generate a QR code."}
                </span>
              </div>
            )}
          </div>
        ) : (
          <div className="code-stage">
            <label htmlFor="phone-number">
              WHATSAPP NUMBER
            </label>

            <div className="phone-field">
              <span>+</span>

              <input
                id="phone-number"
                value={phone}
                onChange={(event) =>
                  setPhone(event.target.value)
                }
                placeholder="94 7X XXX XXXX"
                inputMode="numeric"
                autoComplete="tel"
                disabled={busy || connected || active}
              />
            </div>

            <div className="pair-code">
              {data?.status === "code" &&
              data.pairing_code
                ? data.pairing_code
                : "— — — —   — — — —"}
            </div>

            <p>
              Enter the international phone number with
              country code.
            </p>
          </div>
        )}

        <div className="instructions">
          <Smartphone size={20} />

          <div>
            <strong>Open WhatsApp on your phone</strong>

            <span>
              Settings → Linked devices → Link a device
              {method === "code"
                ? " → Link with phone number instead."
                : " → Scan the QR code."}
            </span>
          </div>
        </div>

        {!connected && !active && (
          <button
            type="button"
            className="primary-button"
            onClick={() => void start()}
            disabled={
              busy ||
              (method === "code" &&
                !/^[1-9]\d{9,14}$/.test(
                  phone.replace(/\D/g, "")
                ))
            }
          >
            {busy ? (
              <RefreshCw className="spin" size={17} />
            ) : method === "qr" ? (
              <QrCode size={17} />
            ) : (
              <KeyRound size={17} />
            )}

            {busy ? "Please wait..." : "Start pairing"}
          </button>
        )}

        {active && (
          <button
            type="button"
            className="secondary-button"
            onClick={() => void cancelPairing()}
            disabled={busy}
          >
            {busy
              ? "Please wait..."
              : "Cancel current pairing"}
          </button>
        )}

        {connected && (
          <div className="success-panel">
            <ShieldCheck size={20} />

            <div>
              <strong>
                WhatsApp successfully linked
              </strong>

              <span>
                Your pairing credentials have been saved.
              </span>
            </div>
          </div>
        )}

        {error && (
          <div className="message error" role="alert">
            {error}
          </div>
        )}

        {notice && (
          <div className="message" role="status">
            {notice}
          </div>
        )}
      </section>

      {data?.uid && (
        <section className="details-card">
          <div className="details-heading">
            <div>
              <span className="eyebrow">
                YOUR BOT IDENTITY
              </span>

              <h2>Connection details</h2>
            </div>

            <Wifi size={20} />
          </div>

          <div className="detail-row">
            <span>UID</span>

            <strong>{data.uid}</strong>

            <button
              type="button"
              onClick={() =>
                void copy(data.uid!, "UID")
              }
              aria-label="Copy UID"
            >
              <Copy size={16} />
            </button>
          </div>

          {connected && data.account_jid && (
            <div className="detail-row">
              <span>WHATSAPP ACCOUNT</span>

              <strong>{data.account_jid}</strong>

              <button
                type="button"
                onClick={() =>
                  void copy(
                    data.account_jid!,
                    "WhatsApp account"
                  )
                }
                aria-label="Copy WhatsApp account"
              >
                <Copy size={16} />
              </button>
            </div>
          )}

          <div className="detail-row">
            <span>SESSION STATUS</span>

            <strong>
              {pretty(
                data.session_status ?? data.status
              )}
            </strong>
          </div>

          {connected && data.connected_at && (
            <div className="detail-row">
              <span>CONNECTED AT</span>

              <strong>
                {new Date(
                  data.connected_at
                ).toLocaleString()}
              </strong>
            </div>
          )}

          {data.last_saved_at && (
            <div className="detail-row">
              <span>LAST SESSION SAVE</span>

              <strong>
                {new Date(
                  data.last_saved_at
                ).toLocaleString()}
              </strong>
            </div>
          )}
        </section>
      )}

      <div className="privacy-note">
        <ShieldCheck size={17} />

        <span>
          Capability-based access · Encrypted session
          storage · No password login
        </span>
      </div>

      <footer>
        NEXORA · J.A.R.V.I.S. PAIR WEB
      </footer>
    </main>
  );
}
