"use client";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import Plans from "../Plans";
import Library from "../Library";
import Homepage from "../Homepage";
import Subscribers from "../Subscribers";
import Access from "../Access";
import "./workspace.css";

type Staff = { development: boolean; name: string; theme: "light" | "dark"; permissions: string[] };
const tabs = [
  ["Library", "catalogue.read", "▤"],
  ["Homepage", "homepage.edit", "▦"],
  ["Plans", "plans.manage", "◇"],
  ["Subscribers", "subscriber.read", "◎"],
  ["Staff access", "staff.roles.manage", "⚿"],
];
const endpoint = "/api/v1/admin/";
const post = (path: string, body: object) =>
  fetch(endpoint + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
export default function Workspace() {
  const [staff, setStaff] = useState<Staff | null>(null);
  const [ready, setReady] = useState(false);
  const [challenge, setChallenge] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [compact, setCompact] = useState(false);
  const [tab, select] = useState("");
  const load = useCallback(async () => {
    const r = await fetch(`${endpoint}workspace`, { cache: "no-store" });
    if (r.ok) {
      const info = await r.json();
      setStaff(info);
      select(location.hash.slice(1));
    } else if (r.status !== 403) setError("Workspace unavailable. Try again.");
  }, []);
  useEffect(() => {
    load()
      .catch(() => setError("Connection failed."))
      .finally(() => setReady(true));
  }, [load]);
  async function login(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.currentTarget));
    setBusy(true);
    setError("");
    try {
      const r = challenge
        ? await post("mfa", { challengeId: challenge, code: data.code })
        : await post("login", data);
      if (!r.ok) {
        setError(
          r.status === 503
            ? "Sign-in unavailable. Please try again."
            : "Check your credentials and try again.",
        );
        return;
      }
      if (r.status === 202) setChallenge((await r.json()).challengeId);
      else {
        setChallenge("");
        await load();
      }
    } catch {
      setError("Connection failed. Please retry.");
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    const sync = () => select(location.hash.slice(1));
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  const permitted = tabs.filter(([, key]) => staff?.permissions.includes(key));
  const active = permitted.find(([, key]) => key === tab) ?? permitted[0];
  async function action(path: string, body: object) {
    setError("");
    try {
      const r = await post(path, body);
      if (!r.ok) throw Error();
      if (path === "logout") {
        setStaff(null);
        location.hash = "";
      } else setStaff(await r.json());
    } catch {
      setError("Could not save. Please try again.");
    }
  }
  return (
    <div className={`admin-shell ${staff?.theme ?? "light"}${compact ? " compact" : ""}`}>
      {!staff ? (
        <div className="auth-stage">
          <form className="auth-box" onSubmit={login}>
            <b className="brand">
              MATKA <sup>OTT</sup>
            </b>
            <h1>{challenge ? "Verify sign-in" : "Staff sign-in"}</h1>
            {!ready ? (
              <p>Checking session…</p>
            ) : challenge ? (
              <label>
                Authenticator code
                <input
                  name="code"
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  autoComplete="one-time-code"
                  required
                />
              </label>
            ) : (
              <>
                <label>
                  Work email
                  <input type="email" name="email" autoComplete="username" required />
                </label>
                <label>
                  Password
                  <input type="password" name="password" autoComplete="current-password" required />
                </label>
              </>
            )}
            {error && <p role="alert">{error}</p>}
            <button type="submit" className="primary" disabled={!ready || busy}>
              {challenge ? "Verify" : "Continue"}
            </button>
            {challenge && (
              <button
                type="button"
                onClick={() => {
                  setChallenge("");
                  setError("");
                }}
              >
                Start over
              </button>
            )}
          </form>
        </div>
      ) : (
        <>
          <button
            type="button"
            className="skip-work"
            onClick={() => {
              document.getElementById("workspace-content")?.focus();
            }}
          >
            Skip to content
          </button>
          <aside>
            <div className="wordmark">
              <b className="brand">
                MATKA <sup>OTT</sup>
              </b>
              <button
                type="button"
                aria-label="Compact navigation"
                aria-pressed={compact}
                aria-controls="staff-navigation"
                onClick={() => setCompact(!compact)}
              >
                ☰
              </button>
            </div>
            <nav id="staff-navigation" aria-label="Staff workspace">
              {permitted.map(([name, key, icon]) => (
                <button
                  type="button"
                  key={key}
                  aria-current={active?.[1] === key ? "page" : undefined}
                  aria-label={name}
                  title={name}
                  onClick={() => {
                    select(key);
                    location.hash = key;
                    document.getElementById("workspace-content")?.focus();
                  }}
                >
                  <span aria-hidden>{icon}</span>
                  <strong>{name}</strong>
                </button>
              ))}
            </nav>
          </aside>
          <div className="desk">
            <header className="topbar">
              <span>{staff.name}</span>
              <button
                type="button"
                onClick={() => action("workspace", { theme: staff.theme === "light" ? "dark" : "light" })}
              >
                {staff.theme === "light" ? "Dark" : "Light"} mode
              </button>
              <button type="button" onClick={() => action("logout", {})}>
                Sign out
              </button>
            </header>
            <div id="workspace-content" tabIndex={-1} className="workarea">
              <button
                className="skip-work"
                type="button"
                onClick={() =>
                  document.querySelector<HTMLButtonElement>('nav [aria-current="page"]')?.focus()
                }
              >
                Return to navigation
              </button>
              {error && <p role="alert">{error}</p>}
              {!active ? (
                <p>No tools are assigned to this account.</p>
              ) : (
                <>
                  {!["Library", "Plans"].includes(active[0]) && <h1>{active[0]}</h1>}
                  {active[0] === "Homepage" ? (
                    <Homepage
                      development={staff.development}
                      canPublish={staff.permissions.includes("homepage.publish")}
                    />
                  ) : active[0] === "Plans" ? (
                    <Plans />
                  ) : active[0] === "Library" ? (
                    <Library
                      editable={staff.permissions.includes("catalogue.write")}
                      canPublish={staff.permissions.includes("publish.write")}
                      simulateUploads={staff.development && staff.permissions.includes("media.upload")}
                    />
                  ) : active[0] === "Subscribers" ? (
                    <Subscribers permissions={staff.permissions} />
                  ) : (
                    <Access />
                  )}
                </>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
