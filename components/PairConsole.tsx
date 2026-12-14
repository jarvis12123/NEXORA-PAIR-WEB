
"use client";

import {
  useCallback,
  useEffect,
  useState,
} from "react";

import { QRCodeSVG } from "qrcode.react";

import {
  Activity,
  ArrowRight,
  CircleHelp,
  Copy,
  Cpu,
  KeyRound,
  LogOut,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Wifi,
} from "lucide-react";

type PairStatus = {
  status: string;
  requested_method?: string | null;
  qr_data?: string | null;
  pairing_code?: string | null;
  account_jid?: string | null;
  session_id?: string | null;
  last_saved_at?: string | null;

  supabase_status?: string;
  supabase_ping_ms?: number | null;

  worker_ping_ms?: number | null;
  worker_healthy?: boolean;

  worker_instance_id?: string | null;
  worker_mode?: string | null;
  worker_heartbeat_at?: string | null;

  expires_at?: string | null;
  error_message?: string | null;
};

function pretty(value: string) {
  return value
    .replaceAll("_", " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export default function PairConsole() {
  const [mode, setMode] =
    useState<"qr" | "code">("qr");

  const [data, setData] =
    useState<PairStatus | null>(null);

  const [phone, setPhone] = useState("");

  const [busy, setBusy] = useState(false);

  const [error, setError] = useState("");

  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    try {
      const response = await fetch(
        "/api/pairing/status",
        {
          cache: "no-store",
        }
      );

      if (response.ok) {
        setData(await response.json());
      }
    } catch {
      // Retry on next polling cycle.
    }
  }, []);

  useEffect(() => {
    void load();

    const timer = setInterval(
      () => void load(),
      2500
    );

    return () => clearInterval(timer);
  }, [load]);

  async function start(regenerate = false) {
    setBusy(true);
    setError("");
    setNotice("");

    try {
      const response = await fetch(
        "/api/pairing/start",
        {
          method: "POST",

          headers: {
            "Content-Type": "application/json",
          },

          body: JSON.stringify({
            method: mode,

            phone:
              mode === "code"
                ? phone.replace(/\D/g, "")
                : undefined,

            regenerate,
          }),
        }
      );

      const result = await response.json();

      if (!response.ok) {
        throw new Error(
          result.error || "Could not start pairing"
        );
      }

      setNotice(
        mode === "qr"
          ? "QR pairing request started."
          : "Pair Code request started."
      );

      await load();

    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Request failed"
      );

    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    if (
      !window.confirm(
        "Disconnect WhatsApp but preserve the saved session?"
      )
    ) {
      return;
    }

    setBusy(true);
    setError("");
    setNotice("");

    try {
      const response = await fetch(
        "/api/pairing/disconnect",
        {
          method: "POST",
        }
      );

      const result = await response.json();

      if (!response.ok) {
        throw new Error(
          result.error || "Disconnect failed"
        );
      }

      setNotice(
        "Disconnect requested. Saved authentication was preserved."
      );

      await load();

    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Disconnect failed"
      );

    } finally {
      setBusy(false);
    }
  }

  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);

      setNotice("Copied.");
      setError("");

    } catch {
      setError("Clipboard access failed.");
    }
  }

  const connected =
    data?.status === "connected";

  const workerHealthy =
    data?.worker_healthy === true;

  return (
    <main className="shell">

      <aside className="sidebar">

        <div className="brand">
          <div className="brandmark">J</div>

          <div>
            <b>J.A.R.V.I.S.</b>
            <small>PAIR CONSOLE / V2</small>
          </div>
        </div>

        <div className="side-label">
          WORKSPACE
        </div>

        <div className="nav active">
          <Cpu size={17} />
          Pair device
        </div>

        <div className="nav">
          <Activity size={17} />
          Connection health
        </div>

        <div className="side-bottom">
          <ShieldCheck size={17} />

          <span>
            Private session
            <br />
            <small>
              Encrypted · Server-side
            </small>
          </span>
        </div>

      </aside>

      <section className="content">

        <header className="topbar">

          <div>
            <div className="eyebrow">
              DEVICE MANAGEMENT / 01
            </div>

            <h1>
              Link your WhatsApp.
            </h1>

            <p>
              One secure connection.
              Your J.A.R.V.I.S. workspace, ready.
            </p>
          </div>

          <div className="secure">
            <span className="pulse" />
            SYSTEM SECURE
          </div>

        </header>

        <div className="grid">

          {/* PAIRING PANEL */}

          <section className="panel pair-panel">

            <div className="panel-head">

              <div>
                <span className="eyebrow">
                  PAIRING METHOD
                </span>

                <h2>
                  Choose a connection
                </h2>
              </div>

              <span className="step">
                01 — 02
              </span>

            </div>

            <div className="tabs">

              <button
                className={
                  mode === "qr"
                    ? "tab selected"
                    : "tab"
                }
                onClick={() => {
                  setMode("qr");
                  setError("");
                }}
              >
                <QrCode size={17} />
                QR Code
              </button>

              <button
                className={
                  mode === "code"
                    ? "tab selected"
                    : "tab"
                }
                onClick={() => {
                  setMode("code");
                  setError("");
                }}
              >
                <KeyRound size={17} />
                Pair Code
              </button>

            </div>

            {mode === "qr" ? (

              <div className="qr-area">

                {data?.qr_data &&
                data.status === "qr" ? (

                  <div className="qr-frame">
                    <QRCodeSVG
                      value={data.qr_data}
                      size={220}
                      level="H"
                      includeMargin
                    />
                  </div>

                ) : (

                  <div className="qr-placeholder">

                    <QrCode size={48} />

                    <span>
                      {connected
                        ? "Device linked"
                        : "QR code will appear here"}
                    </span>

                    <small>
                      {connected
                        ? "WhatsApp session is active"
                        : "Start a new QR pairing session"}
                    </small>

                  </div>

                )}

              </div>

            ) : (

              <div className="code-area">

                <div className="phone-field">

                  <label>
                    WHATSAPP NUMBER
                  </label>

                  <div className="phone-input">

                    <span>+</span>

                    <input
                      value={phone}
                      onChange={(e) =>
                        setPhone(e.target.value)
                      }
                      placeholder="94 7X XXX XXXX"
                      inputMode="numeric"
                    />

                  </div>

                  <small>
                    Include country code.
                    Example: 94771234567
                  </small>

                </div>

                <div className="pair-code">
                  {data?.pairing_code &&
                  data.status === "code"
                    ? data.pairing_code
                    : "— — — —   — — — —"}
                </div>

                <p className="muted center">
                  Your 8-character code appears here.
                </p>

              </div>

            )}

            <div className="instructions">

              <div className="instruction-icon">
                <Smartphone size={18} />
              </div>

              <div>
                <b>
                  Open WhatsApp on your phone
                </b>

                <p>
                  Settings → Linked devices
                  → Link a device
                  {mode === "code"
                    ? " → Link with phone number instead"
                    : " → Scan this QR code"}.
                </p>
              </div>

            </div>

            <button
              className="primary"
              disabled={
                busy ||
                connected ||
                (
                  mode === "code" &&
                  phone.replace(/\D/g, "").length < 10
                )
              }
              onClick={() => void start(false)}
            >

              {busy ? (
                <RefreshCw
                  className="spin"
                  size={17}
                />
              ) : mode === "qr" ? (
                <QrCode size={17} />
              ) : (
                <KeyRound size={17} />
              )}

              {connected
                ? "Device connected"
                : busy
                  ? "Please wait"
                  : `Start ${
                      mode === "qr"
                        ? "QR"
                        : "Pair Code"
                    } pairing`}

              <ArrowRight size={17} />

            </button>

            <div className="actions">

              <button
                className="text-button"
                disabled={busy || connected}
                onClick={() => void start(true)}
              >
                <RefreshCw size={14} />
                Regenerate pairing
              </button>

              {connected && (
                <button
                  className="text-button danger"
                  disabled={busy}
                  onClick={() => void disconnect()}
                >
                  <LogOut size={14} />
                  Disconnect
                </button>
              )}

            </div>

            {error && (
              <div className="alert error">
                {error}
              </div>
            )}

            {notice && (
              <div className="alert">
                {notice}
              </div>
            )}

          </section>

          {/* STATUS PANEL */}

          <section className="panel status-panel">

            <div className="panel-head">

              <div>
                <span className="eyebrow">
                  LIVE MONITOR
                </span>

                <h2>
                  Connection status
                </h2>
              </div>

              <span
                className={
                  connected
                    ? "status-pill online"
                    : "status-pill"
                }
              >
                <i />
                {pretty(data?.status || "idle")}
              </span>

            </div>

            <div className="status-hero">

              <div
                className={
                  connected
                    ? "status-orb connected"
                    : "status-orb"
                }
              >
                <Wifi size={27} />
              </div>

              <h3>
                {connected
                  ? "You’re connected."
                  : "Waiting for connection"}
              </h3>

              <p>
                {connected
                  ? "WhatsApp is linked to your J.A.R.V.I.S. worker."
                  : "Start pairing to securely link your WhatsApp device."}
              </p>

            </div>

            <div className="metrics">

              <div>
                <span>SUPABASE</span>

                <b>
                  <i
                    className={
                      data?.supabase_status === "connected"
                        ? "dot green"
                        : "dot"
                    }
                  />

                  {data?.supabase_status
                    ? pretty(data.supabase_status)
                    : "Unknown"}
                </b>

                <small>
                  {data?.supabase_ping_ms != null
                    ? `${data.supabase_ping_ms} ms`
                    : "Ping unavailable"}
                </small>
              </div>

              <div>
                <span>WORKER</span>

                <b>
                  <i
                    className={
                      workerHealthy
                        ? "dot green"
                        : "dot"
                    }
                  />

                  {data?.worker_healthy === undefined
                    ? "Unknown"
                    : workerHealthy
                      ? "Healthy"
                      : "Offline"}
                </b>

                <small>
                  {data?.worker_ping_ms != null
                    ? `${data.worker_ping_ms} ms`
                    : "Ping unavailable"}
                </small>
              </div>

              <div>
                <span>SESSION ID</span>

                <b className="mono">
                  {data?.session_id
                    ? `${data.session_id.slice(0, 13)}…`
                    : "Not assigned"}
                </b>
              </div>

              <div>
                <span>LAST SAVED</span>

                <b>
                  {data?.last_saved_at
                    ? new Date(
                        data.last_saved_at
                      ).toLocaleString()
                    : "—"}
                </b>
              </div>

            </div>

            {data?.worker_instance_id && (
              <div className="account">
                <span>WORKER INSTANCE</span>
                <b>{data.worker_instance_id}</b>
              </div>
            )}

            {data?.worker_mode && (
              <div className="account">
                <span>WORKER MODE</span>
                <b>{pretty(data.worker_mode)}</b>
              </div>
            )}

            {data?.worker_heartbeat_at && (
              <div className="account">
                <span>WORKER HEARTBEAT</span>
                <b>
                  {new Date(
                    data.worker_heartbeat_at
                  ).toLocaleString()}
                </b>
              </div>
            )}

            {data?.account_jid && (
              <div className="account">

                <span>LINKED ACCOUNT JID</span>

                <b>{data.account_jid}</b>

                <button
                  onClick={() =>
                    void copy(data.account_jid!)
                  }
                  aria-label="Copy JID"
                >
                  <Copy size={15} />
                </button>

              </div>
            )}

            <div className="privacy">

              <ShieldCheck size={17} />

              <p>
                <b>
                  Your session stays private.
                </b>
                <br />
                Authentication data is encrypted
                before storage. Secret keys never
                reach this browser.
              </p>

            </div>

            {data?.error_message && (
              <div className="alert error">
                {data.error_message}
              </div>
            )}

          </section>

        </div>

        <footer>
          <span>
            J.A.R.V.I.S. <b>V2</b> · NEXORA DEV
          </span>

          <span>
            <CircleHelp size={14} />
            Secure pairing interface
          </span>
        </footer>

      </section>

    </main>
  );
}
