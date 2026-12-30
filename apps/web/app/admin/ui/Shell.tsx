"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  createContext,
  type FormEvent,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { focusOnMount } from "../../focus";
import { Icon, type IconName, Modal } from "./kit";
import "./admin.css";

type Staff = {
  development: boolean;
  // Video goes to the provider. Otherwise development simulates it.
  uploads: boolean;
  name: string;
  theme: "light" | "dark";
  permissions: string[];
};
type Question = {
  title: string;
  body?: string;
  confirm: string;
  danger?: boolean;
};

type Panel = {
  staff: Staff;
  can: (permission: string) => boolean;
  // Short feedback shown in a corner until the next one replaces it or it times out.
  notify: (message: string) => void;
  ask: (question: Question) => Promise<boolean>;
  // Pages with unsaved work say so, and leaving them asks first.
  guard: (dirty: boolean) => void;
};

const PanelContext = createContext<Panel | null>(null);

export function usePanel() {
  const panel = useContext(PanelContext);
  if (!panel) throw new Error("usePanel needs the admin shell");
  return panel;
}

type Item = {
  href: string;
  label: string;
  icon: IconName;
  permission?: string;
};
const groups: Array<{ label?: string; items: Item[] }> = [
  { items: [{ href: "/admin/overview", label: "Overview", icon: "overview" }] },
  {
    label: "Content",
    items: [
      {
        href: "/admin/library",
        label: "Library",
        icon: "library",
        permission: "catalogue.read",
      },
      {
        href: "/admin/homepage",
        label: "Homepage",
        icon: "homepage",
        permission: "homepage.edit",
      },
    ],
  },
  {
    label: "Business",
    items: [
      {
        href: "/admin/plans",
        label: "Plans",
        icon: "plans",
        permission: "plans.manage",
      },
      {
        href: "/admin/subscribers",
        label: "Subscribers",
        icon: "subscribers",
        permission: "subscriber.read",
      },
    ],
  },
  {
    label: "Settings",
    items: [
      {
        href: "/admin/staff",
        label: "Staff access",
        icon: "staff",
        permission: "staff.roles.manage",
      },
    ],
  },
];

const post = (path: string, body: object) =>
  fetch(`/api/v1/admin/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

function SignIn({ ready, onSignedIn }: { ready: boolean; onSignedIn: () => Promise<void> }) {
  const [challenge, setChallenge] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError("");
    try {
      const response = challenge
        ? await post("mfa", { challengeId: challenge, code: data.code })
        : await post("login", data);
      if (!response.ok)
        return setError(
          response.status === 503
            ? "Sign-in unavailable. Please try again."
            : "Check your details and try again. After several wrong tries, wait 15 minutes.",
        );
      if (response.status === 202) setChallenge((await response.json()).challengeId);
      else {
        setChallenge("");
        await onSignedIn();
      }
    } catch {
      setError("Connection failed. Please retry.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="auth">
      <form onSubmit={submit}>
        <div className="panel">
          <div className="brand">
            <i>M</i> Matka OTT
          </div>
          <h1>{challenge ? "Verify sign-in" : "Staff sign-in"}</h1>
          {!ready ? (
            <p role="status">Checking session…</p>
          ) : challenge ? (
            <label key="code">
              Authenticator code
              <input
                ref={focusOnMount}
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
              className="quiet"
              onClick={() => {
                setChallenge("");
                setError("");
              }}
            >
              Start over
            </button>
          )}
        </div>
      </form>
    </main>
  );
}

export default function Shell({ children }: { children: ReactNode }) {
  const [staff, setStaff] = useState<Staff | null>(null);
  const [ready, setReady] = useState(false);
  const [failure, setFailure] = useState("");
  const [message, setMessage] = useState("");
  const [question, setQuestion] = useState<(Question & { done: (yes: boolean) => void }) | null>(null);
  const [menu, setMenu] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const dirty = useRef(false);
  const path = usePathname();
  const router = useRouter();

  const load = useCallback(async () => {
    const response = await fetch("/api/v1/admin/workspace", {
      cache: "no-store",
    });
    if (response.ok) setStaff(await response.json());
    else if (response.status !== 403) setFailure("Workspace unavailable. Try again.");
  }, []);
  useEffect(() => {
    load()
      .catch(() => setFailure("Connection failed."))
      .finally(() => setReady(true));
  }, [load]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Navigation closes the phone menu.
  useEffect(() => setMenu(false), [path]);
  // The open phone menu holds the keyboard. Closing it returns to the menu button, or goes on to
  // the page that was chosen.
  useEffect(() => {
    if (!menu) return;
    const from = location.pathname;
    const wide = window.matchMedia("(min-width: 821px)");
    const close = () => setMenu(false);
    // Leaving unsaved work asks first, and answering that must not also close the menu.
    const covered = () => !!document.querySelector("dialog[open]");
    const key = (event: KeyboardEvent) => event.key === "Escape" && !covered() && close();
    const press = (event: PointerEvent) => !(event.target as Element).closest(".side") && !covered() && close();
    document.addEventListener("keydown", key);
    document.addEventListener("pointerdown", press);
    wide.addEventListener("change", close);
    return () => {
      document.removeEventListener("keydown", key);
      document.removeEventListener("pointerdown", press);
      wide.removeEventListener("change", close);
      (location.pathname === from ? menuButton.current : document.getElementById("content"))?.focus();
    };
  }, [menu]);
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(""), 8000);
    return () => window.clearTimeout(timer);
  }, [message]);
  useEffect(() => {
    const leave = (event: BeforeUnloadEvent) => {
      if (dirty.current) event.preventDefault();
    };
    window.addEventListener("beforeunload", leave);
    return () => window.removeEventListener("beforeunload", leave);
  }, []);

  const ask = useCallback(
    (next: Question) => new Promise<boolean>((done) => setQuestion({ ...next, done })),
    [],
  );
  const guard = useCallback((value: boolean) => {
    dirty.current = value;
  }, []);
  const can = useCallback((permission: string) => !!staff?.permissions.includes(permission), [staff]);
  const answer = (yes: boolean) => {
    question?.done(yes);
    setQuestion(null);
  };

  async function leaveTo(href: string) {
    if (
      dirty.current &&
      !(await ask({
        title: "Leave without saving?",
        body: "Your edits will be lost.",
        confirm: "Leave",
      }))
    )
      return;
    dirty.current = false;
    router.push(href);
  }

  async function act(endpoint: string, body: object) {
    setFailure("");
    try {
      const response = await post(endpoint, body);
      if (!response.ok) throw new Error();
      if (endpoint === "logout") {
        dirty.current = false;
        setStaff(null);
      } else setStaff(await response.json());
    } catch {
      setFailure("Could not save. Please try again.");
    }
  }

  if (!staff)
    return (
      <div className="admin-shell light">
        {failure && <p role="alert">{failure}</p>}
        <SignIn ready={ready} onSignedIn={load} />
      </div>
    );

  const visible = groups
    .map((group) => ({
      ...group,
      items: group.items.filter((i) => !i.permission || can(i.permission)),
    }))
    .filter((group) => group.items.length);
  const current = visible.flatMap((g) => g.items).find((item) => path.startsWith(item.href));
  const allowed = groups
    .flatMap((g) => g.items)
    .every((i) => !i.permission || !path.startsWith(i.href) || can(i.permission));

  return (
    <PanelContext.Provider value={{ staff, can, notify: setMessage, ask, guard }}>
      <div className={`admin-shell signed-in ${staff.theme}`}>
        <button type="button" className="skip" inert={menu} onClick={() => document.getElementById("content")?.focus()}>
          Skip to content
        </button>
        <aside className={menu ? "side open" : "side"}>
          <div className="brand">
            <i>M</i> Matka OTT
            {menu && (
              <button
                ref={focusOnMount}
                type="button"
                className="quiet icon push"
                aria-label="Close menu"
                onClick={() => setMenu(false)}
              >
                <Icon name="close" />
              </button>
            )}
          </div>
          <nav aria-label="Staff workspace" id="staff-navigation" className="stack">
            {visible.map((group) => (
              <div className="nav-group" key={group.label ?? "top"}>
                {group.label && <span>{group.label}</span>}
                {group.items.map((item) => (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={current?.href === item.href ? "page" : undefined}
                    onClick={(event) => {
                      if (!dirty.current || event.ctrlKey || event.metaKey) return;
                      event.preventDefault();
                      void leaveTo(item.href);
                    }}
                  >
                    <Icon name={item.icon} />
                    {item.label}
                  </Link>
                ))}
              </div>
            ))}
          </nav>
        </aside>
        <div className="desk" inert={menu}>
          <header className="topbar">
            <button
              ref={menuButton}
              type="button"
              className="quiet icon menu-button"
              aria-label="Open menu"
              aria-expanded={menu}
              aria-controls="staff-navigation"
              onClick={() => setMenu(true)}
            >
              <Icon name="menu" />
            </button>
            <div className="crumbs">
              <span className="optional">Staff panel /</span>
              <span>{current?.label}</span>
            </div>
            <a className="button quiet optional" href="/" target="_blank" rel="noreferrer">
              <Icon name="external" />
              View site
            </a>
            <button
              type="button"
              className="quiet icon"
              aria-label={staff.theme === "light" ? "Dark mode" : "Light mode"}
              title={staff.theme === "light" ? "Dark mode" : "Light mode"}
              onClick={() =>
                act("workspace", {
                  theme: staff.theme === "light" ? "dark" : "light",
                })
              }
            >
              <Icon name="theme" />
            </button>
            <span className="who">{staff.name}</span>
            <button type="button" onClick={() => act("logout", {})}>
              <Icon name="out" />
              Sign out
            </button>
          </header>
          <main id="content" tabIndex={-1} className="page">
            {failure && <p role="alert">{failure}</p>}
            {allowed ? children : <p className="panel">This account does not have access to this page.</p>}
          </main>
        </div>
        <div className="toast" role="status">
          {message}
        </div>
        {question && (
          <Modal label={question.title} onClose={() => answer(false)}>
            <h2>{question.title}</h2>
            {question.body && <p className="hint">{question.body}</p>}
            <div className="row">
              <button type="button" className="push" onClick={() => answer(false)}>
                Cancel
              </button>
              <button
                type="button"
                className={question.danger ? "danger" : "primary"}
                onClick={() => answer(true)}
              >
                {question.confirm}
              </button>
            </div>
          </Modal>
        )}
      </div>
    </PanelContext.Provider>
  );
}
