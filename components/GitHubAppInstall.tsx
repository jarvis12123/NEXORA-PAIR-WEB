
"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Github,
  ShieldCheck,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  FolderGit2,
} from "lucide-react";

type AuthResponse = {
  authenticated?: boolean;
  github?: {
    id: number;
    login: string;
  } | null;
};

type Installation = {
  id: number;
  account: {
    id: number;
    login: string;
    type: string;
  } | null;
  repositorySelection: "all" | "selected";
};

type InstallationsResponse = {
  installations?: Installation[];
  error?: string;
};

type ActionResponse = {
  ok?: boolean;
  created?: boolean;
  verified?: boolean;
  repository?: string;
  installation_id?: number;
  error?: string;
};

export default function GitHubAppInstall() {
  const [visible, setVisible] = useState(false);
  const [login, setLogin] = useState("");
  const [installations, setInstallations] = useState<Installation[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState(false);
  const [repository, setRepository] = useState("");
  const [created, setCreated] = useState(false);
  const [verified, setVerified] = useState(false);

  const loadInstallations = useCallback(async () => {
    const response = await fetch("/api/github/installations", {
      method: "GET",
      cache: "no-store",
      credentials: "same-origin",
    });

    const data = (await response.json()) as InstallationsResponse;

    if (!response.ok) {
      throw new Error(data.error || "Could not load installations.");
    }

    setInstallations(data.installations ?? []);
    return data.installations ?? [];
  }, []);

  useEffect(() => {
    let active = true;

    async function initialize() {
      try {
        const response = await fetch("/api/auth/me", {
          cache: "no-store",
          credentials: "same-origin",
        });

        if (!response.ok) return;

        const data = (await response.json()) as AuthResponse;

        if (!active || !data.authenticated || !data.github?.id) {
          return;
        }

        setLogin(data.github.login);
        setVisible(true);

        try {
          const result = await fetch("/api/github/installations", {
            cache: "no-store",
            credentials: "same-origin",
          });

          if (!result.ok) return;

          const installationData =
            (await result.json()) as InstallationsResponse;

          if (active) {
            setInstallations(installationData.installations ?? []);
          }
        } catch {
          // Installation status can be refreshed manually.
        }
      } catch {
        // Keep the component hidden if identity verification fails.
      }
    }

    void initialize();

    return () => {
      active = false;
    };
  }, []);

  function installApp() {
    setBusy(true);
    window.location.assign("/api/github/app/install");
  }

  async function prepareRepository() {
    setBusy(true);
    setError(false);
    setVerified(false);
    setMessage("Checking your GitHub App installation...");

    try {
      const available = await loadInstallations();

      const installation = available.find(
        (item) =>
          item.account?.login.toLowerCase() === login.toLowerCase()
      );

      if (!installation) {
        throw new Error(
          "NEXORA JARVIS App installation not found. Install the App first."
        );
      }

      const installationId = installation.id;

      setMessage("Checking your Main Bot repository...");

      const ensureResponse = await fetch(
        "/api/github/repositories/ensure",
        {
          method: "POST",
          credentials: "same-origin",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            installation_id: installationId,
          }),
        }
      );

      const ensureData =
        (await ensureResponse.json()) as ActionResponse;

      if (!ensureResponse.ok || !ensureData.ok) {
        throw new Error(
          ensureData.error || "Repository preparation failed."
        );
      }

      setRepository(ensureData.repository ?? "");
      setCreated(ensureData.created === true);

      setMessage(
        ensureData.created
          ? "Private repository created. Verifying workflow..."
          : "Existing repository found. Verifying workflow..."
      );

      const verifyResponse = await fetch(
        "/api/github/repositories/verify",
        {
          method: "POST",
          credentials: "same-origin",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            installation_id: installationId,
          }),
        }
      );

      const verifyData =
        (await verifyResponse.json()) as ActionResponse;

      if (!verifyResponse.ok || !verifyData.verified) {
        throw new Error(
          verifyData.error || "Repository verification failed."
        );
      }

      setRepository(verifyData.repository ?? ensureData.repository ?? "");
      setVerified(true);

      setMessage(
        "Main Bot repository successfully verified."
      );
    } catch (err) {
      setError(true);
      setMessage(
        err instanceof Error
          ? err.message
          : "An unexpected error occurred."
      );
    } finally {
      setBusy(false);
    }
  }

  if (!visible) return null;

  const installed = installations.some(
    (item) =>
      item.account?.login.toLowerCase() === login.toLowerCase()
  );

  return (
    <section
      style={{
        margin: "14px auto",
        width: "min(100% - 36px, 760px)",
        padding: "17px",
        borderRadius: 13,
        border: "1px solid rgba(92,225,230,.25)",
        background:
          "linear-gradient(135deg, rgba(18,43,55,.9), rgba(12,23,39,.95))",
        color: "#dce9f8",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 9,
          marginBottom: 9,
          color: "#72e4e4",
          fontSize: 13,
          fontWeight: 700,
        }}
      >
        <ShieldCheck size={17} />
        GITHUB APP AUTHORIZATION
      </div>

      <p
        style={{
          margin: "0 0 13px",
          color: "#a8b9ce",
          fontSize: 12,
          lineHeight: 1.7,
        }}
      >
        Signed in as <strong>@{login}</strong>.
        <br />
        Authorize NEXORA JARVIS to prepare your private Main Bot
        repository.
      </p>

      {!installed && (
        <button
          type="button"
          onClick={installApp}
          disabled={busy}
          style={buttonStyle(busy)}
        >
          {busy ? (
            <RefreshCw size={17} />
          ) : (
            <Github size={17} />
          )}
          Install NEXORA JARVIS App
        </button>
      )}

      {installed && !verified && (
        <button
          type="button"
          onClick={prepareRepository}
          disabled={busy}
          style={buttonStyle(busy)}
        >
          {busy ? (
            <RefreshCw size={17} />
          ) : (
            <FolderGit2 size={17} />
          )}
          {busy
            ? "Preparing Repository..."
            : "Create / Reuse & Verify Main Bot"}
        </button>
      )}

      {message && (
        <div
          role="status"
          style={{
            display: "flex",
            alignItems: "flex-start",
            gap: 9,
            marginTop: 14,
            padding: 12,
            borderRadius: 9,
            background: error
              ? "rgba(255,90,110,.09)"
              : verified
                ? "rgba(75,220,160,.09)"
                : "rgba(100,170,255,.08)",
            border: `1px solid ${
              error
                ? "rgba(255,90,110,.25)"
                : verified
                  ? "rgba(75,220,160,.25)"
                  : "rgba(100,170,255,.2)"
            }`,
            color: error
              ? "#ff9ba8"
              : verified
                ? "#79e8b7"
                : "#a8caff",
            fontSize: 12,
            lineHeight: 1.7,
          }}
        >
          {error ? (
            <AlertCircle size={17} />
          ) : verified ? (
            <CheckCircle2 size={17} />
          ) : (
            <RefreshCw size={17} />
          )}

          <span>{message}</span>
        </div>
      )}

      {verified && repository && (
        <div
          style={{
            marginTop: 12,
            padding: 12,
            borderRadius: 9,
            background: "rgba(0,0,0,.2)",
          }}
        >
          <div
            style={{
              color: "#72e4e4",
              fontSize: 10,
              fontWeight: 700,
              marginBottom: 6,
            }}
          >
            VERIFIED REPOSITORY
          </div>

          <a
            href={`https://github.com/${repository}`}
            target="_blank"
            rel="noopener noreferrer"
            style={{
              color: "#dce9f8",
              fontSize: 13,
              fontWeight: 700,
              textDecoration: "none",
              overflowWrap: "anywhere",
            }}
          >
            {repository}
          </a>

          <p
            style={{
              color: "#8fa6bf",
              fontSize: 11,
              margin: "8px 0 0",
            }}
          >
            {created
              ? "Created as a private repository from the configured template."
              : "Existing repository reused and verified."}
          </p>
        </div>
      )}

      <p
        style={{
          margin: "12px 0 0",
          color: "#7189a4",
          fontSize: 10,
          lineHeight: 1.6,
        }}
      >
        Repository creation and verification are separate from
        the Main Bot workflow execution.
      </p>
    </section>
  );
}

function buttonStyle(disabled: boolean): React.CSSProperties {
  return {
    width: "100%",
    display: "flex",
    justifyContent: "center",
    alignItems: "center",
    gap: 9,
    padding: "12px 15px",
    border: 0,
    borderRadius: 9,
    background: "linear-gradient(100deg,#61dfe0,#78a8ff)",
    color: "#07131d",
    fontWeight: 800,
    cursor: disabled ? "wait" : "pointer",
    opacity: disabled ? 0.7 : 1,
  };
}
