
"use client";

import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import type {
  AuthChangeEvent,
  Session,
} from "@supabase/supabase-js";

import { createSupabaseBrowserClient } from "@/lib/supabase-browser";
import PairConsole from "@/components/PairConsole";
import GitHubAppInstall from "@/components/GitHubAppInstall";

import {
  LockKeyhole,
  Mail,
  ShieldCheck,
  UserPlus,
  LogIn,
} from "lucide-react";

type Mode = "login" | "signup";

export default function AccountGate() {
  const [mode, setMode] = useState<Mode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authenticated, setAuthenticated] = useState(false);
  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const supabase = createSupabaseBrowserClient();

    const userCheck = supabase.auth.getUser();

    void userCheck
      .then((result: Awaited<typeof userCheck>) => {
        setAuthenticated(
          Boolean(result.data.user) && !result.error
        );
        setChecking(false);
      })
      .catch(() => {
        setAuthenticated(false);
        setChecking(false);
      });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(
      (
        _event: AuthChangeEvent,
        session: Session | null
      ) => {
        setAuthenticated(Boolean(session?.user));
        setChecking(false);
      }
    );

    return () => {
      subscription.unsubscribe();
    };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    setBusy(true);
    setError("");
    setNotice("");

    const normalizedEmail = email.trim().toLowerCase();

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      setError("Please enter a valid email address.");
      setBusy(false);
      return;
    }

    if (password.length < 8) {
      setError("Password must contain at least 8 characters.");
      setBusy(false);
      return;
    }

    try {
      const supabase = createSupabaseBrowserClient();

      if (mode === "signup") {
        const { data, error } = await supabase.auth.signUp({
          email: normalizedEmail,
          password,
        });

        if (error) throw error;

        if (data.session) {
          setAuthenticated(true);
          setNotice("Your NEXORA account has been created.");
        } else {
          setNotice(
            "Account request received. Please sign in after account creation is complete."
          );
          setMode("login");
        }
      } else {
        const { error } = await supabase.auth.signInWithPassword({
          email: normalizedEmail,
          password,
        });

        if (error) throw error;

        setNotice("Login successful.");
      }
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Authentication failed."
      );
    } finally {
      setBusy(false);
    }
  }

  // Website account logout.
  // The server route revokes the server-side GitHub session
  // and clears the capability cookie.
  // Supabase local scope signs out this browser only.
  async function logout() {
    setBusy(true);
    setError("");
    setNotice("");

    try {
      const response = await fetch("/api/account/logout", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
        },
        cache: "no-store",
      });

      const result = await response.json().catch(() => ({}));

      if (!response.ok || result.ok !== true) {
        throw new Error(
          typeof result.error === "string"
            ? result.error
            : "Secure session logout failed."
        );
      }

      const supabase = createSupabaseBrowserClient();

      const { error } = await supabase.auth.signOut({
        scope: "local",
      });

      if (error) {
        throw error;
      }

      setAuthenticated(false);
      setPassword("");
      setEmail("");
      setNotice("You have securely signed out of NEXORA.");
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Logout failed. Please try again."
      );
    } finally {
      setBusy(false);
    }
  }

  if (checking) {
    return (
      <main className="account-loading">
        <div className="account-loader" />
        <p>Checking your NEXORA account...</p>
      </main>
    );
  }

  if (authenticated) {
    return (
      <>
        <div className="account-session-bar">
          <span>
            <ShieldCheck size={15} />
            WEBSITE ACCOUNT ACTIVE
          </span>

          <button
            type="button"
            onClick={() => void logout()}
            disabled={busy}
          >
            {busy ? "Please wait..." : "Website Logout"}
          </button>
        </div>

        {error && (
          <div className="account-message error" role="alert">
            {error}
          </div>
        )}

        {notice && (
          <div className="account-message" role="status">
            {notice}
          </div>
        )}

        {/* GitHub App installation and authorization */}
        <GitHubAppInstall />

        {/* Existing WhatsApp pairing console */}
        <PairConsole />
      </>
    );
  }

  return (
    <main className="account-page">
      <div className="account-glow" />

      <section className="account-card">
        <div className="account-brand">
          <div className="account-logo">N</div>

          <div>
            <strong>NEXORA</strong>
            <span>J.A.R.V.I.S. CONTROL PLATFORM</span>
          </div>
        </div>

        <div className="account-kicker">
          PRIVATE ACCOUNT ACCESS
        </div>

        <h1>
          {mode === "login"
            ? "Welcome back."
            : "Create your account."}
        </h1>

        <p className="account-description">
          {mode === "login"
            ? "Sign in to access your private NEXORA workspace."
            : "Create your NEXORA Website account using your email and password."}
        </p>

        <div className="account-tabs">
          <button
            type="button"
            className={mode === "login" ? "active" : ""}
            onClick={() => {
              setMode("login");
              setError("");
              setNotice("");
            }}
          >
            <LogIn size={16} />
            Login
          </button>

          <button
            type="button"
            className={mode === "signup" ? "active" : ""}
            onClick={() => {
              setMode("signup");
              setError("");
              setNotice("");
            }}
          >
            <UserPlus size={16} />
            Sign up
          </button>
        </div>

        <form onSubmit={submit}>
          <label htmlFor="account-email">
            EMAIL ADDRESS
          </label>

          <div className="account-input">
            <Mail size={17} />

            <input
              id="account-email"
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@example.com"
              autoComplete="email"
              required
            />
          </div>

          <label htmlFor="account-password">
            PASSWORD
          </label>

          <div className="account-input">
            <LockKeyhole size={17} />

            <input
              id="account-password"
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="At least 8 characters"
              autoComplete={
                mode === "login"
                  ? "current-password"
                  : "new-password"
              }
              minLength={8}
              required
            />
          </div>

          <button
            className="account-submit"
            type="submit"
            disabled={busy}
          >
            {busy
              ? "Please wait..."
              : mode === "login"
                ? "Sign in to NEXORA"
                : "Create NEXORA account"}
          </button>
        </form>

        {error && (
          <div className="account-message error" role="alert">
            {error}
          </div>
        )}

        {notice && (
          <div className="account-message" role="status">
            {notice}
          </div>
        )}

        <div className="account-security">
          <ShieldCheck size={17} />

          <span>
            Secure Supabase authentication. Your password is never
            stored in the NEXORA application database.
          </span>
        </div>

        <footer>NEXORA · PRIVATE WORKSPACE</footer>
      </section>
    </main>
  );
}
