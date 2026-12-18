
"use client";

import { useEffect, useState } from "react";
import { Github, ShieldCheck, RefreshCw } from "lucide-react";

type AuthResponse = {
  authenticated?: boolean;
  github?: {
    id: number;
    login: string;
  } | null;
};

export default function GitHubAppInstall() {
  const [visible, setVisible] = useState(false);
  const [login, setLogin] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;

    async function checkGitHubIdentity() {
      try {
        const response = await fetch("/api/auth/me", {
          cache: "no-store",
          credentials: "same-origin",
        });

        if (!response.ok) return;

        const data = (await response.json()) as AuthResponse;

        if (active && data.authenticated && data.github?.id) {
          setLogin(data.github.login);
          setVisible(true);
        }
      } catch {
        // The component stays hidden if identity verification fails.
      }
    }

    void checkGitHubIdentity();

    return () => {
      active = false;
    };
  }, []);

  function installApp() {
    setBusy(true);
    window.location.assign("/api/github/app/install");
  }

  if (!visible) return null;

  return (
    <section
      style={{
        margin: "14px auto",
        width: "min(100% - 36px, 760px)",
        padding: "17px",
        borderRadius: 13,
        border: "1px solid rgba(92,225,230,.25)",
        background: "linear-gradient(135deg, rgba(18,43,55,.9), rgba(12,23,39,.95))",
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
        Signed in as <strong>@{login}</strong>. Install the
        NEXORA JARVIS GitHub App to authorize your Main Bot
        repository.
      </p>

      <button
        type="button"
        onClick={installApp}
        disabled={busy}
        style={{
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
          cursor: busy ? "wait" : "pointer",
          opacity: busy ? 0.7 : 1,
        }}
      >
        {busy ? (
          <RefreshCw size={17} className="spin" />
        ) : (
          <Github size={17} />
        )}
        {busy ? "Redirecting to GitHub..." : "Install NEXORA JARVIS App"}
      </button>

      <p
        style={{
          margin: "10px 0 0",
          color: "#7189a4",
          fontSize: 10,
          lineHeight: 1.6,
        }}
      >
        GitHub will ask you to choose the repository access
        permitted for this App.
      </p>
    </section>
  );
}
