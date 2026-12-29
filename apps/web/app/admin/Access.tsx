"use client";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { focusOnMount } from "../focus";
import { admin } from "./client";
import { Icon, PageHeader, Tabs, tabPanel } from "./ui/kit";
import { usePanel } from "./ui/Shell";

type Permission = { id: string; key: string };
type Data = {
  self: string;
  permissions: Permission[];
  roles: {
    id: string;
    key: string;
    name: string;
    permissions: { permissionId: string }[];
  }[];
  staff: {
    id: string;
    displayName: string;
    roleGrants: { roleId: string }[];
    permissionGrants: { permissionId: string }[];
    sessions: { id: string }[];
  }[];
};

const names: Record<string, string> = {
  "catalogue.read": "View the library",
  "catalogue.write": "Edit titles",
  "publish.write": "Approve and publish titles",
  "media.upload": "Upload video",
  "homepage.edit": "Edit the homepage",
  "homepage.publish": "Publish the homepage",
  "plans.manage": "Manage plans",
  "commerce.read": "View revenue and payments",
  "commerce.refund": "Issue refunds",
  "subscriber.read": "Look up subscribers",
  "subscriber.edit": "Edit subscriber names",
  "subscriber.suspend": "Suspend and reactivate",
  "subscriber.sessions": "End subscriber devices",
  "subscriber.grant": "Grant complimentary access",
  "subscriber.extend": "Extend access",
  "audit.read": "View staff activity",
  "staff.roles.manage": "Manage staff access",
};
const groups: Array<[string, (key: string) => boolean]> = [
  ["Content", (key) => /^(catalogue|publish|media|homepage)\./.test(key)],
  ["Business", (key) => /^(plans|commerce)\./.test(key)],
  ["Subscribers", (key) => key.startsWith("subscriber.")],
  ["Administration", (key) => /^(staff|audit)\./.test(key)],
];
const label = (key: string) => names[key] ?? key;

export default function Access() {
  const { ask, notify } = usePanel();
  const [data, set] = useState<Data>();
  const [view, show] = useState<"staff" | "roles">("staff");
  // Empty means nothing is open, and "new" is a role that does not exist yet.
  const [id, select] = useState("");
  const [msg, say] = useState("");
  const [q, search] = useState("");
  const load = useCallback(
    () =>
      admin<Data>("roles")
        .then(set)
        .catch((e) => say(e.message)),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);
  if (!data)
    return (
      <>
        <PageHeader title="Staff access" />
        <p role="status">{msg || "Loading roles…"}</p>
      </>
    );

  const person = view === "staff" ? data.staff.find((p) => p.id === id) : undefined;
  const role = view === "roles" ? data.roles.find((r) => r.id === id) : undefined;
  const editing = person || role || (view === "roles" && id === "new");
  const assigned = person?.roleGrants.map((g) => g.roleId) ?? [];
  const effective = new Set(
    [
      ...(person?.permissionGrants ?? []),
      ...data.roles.filter((r) => assigned.includes(r.id)).flatMap((r) => r.permissions),
    ].map((g) => g.permissionId),
  );
  const effectiveNames = data.permissions.filter((p) => effective.has(p.id)).map((p) => label(p.key));
  const protectedRole = role?.key === "super_admin";
  const self = !!person && person.id === data.self;

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const operation =
      (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") ?? (person ? "assign" : "role");
    const yes = await ask(
      operation === "revoke"
        ? {
            title: "Sign this staff member out everywhere?",
            confirm: "End sessions",
            danger: true,
          }
        : {
            title: "Apply these changes?",
            body: "Affected sessions end.",
            confirm: "Apply changes",
          },
    );
    if (!yes) return;
    try {
      await admin("roles", {
        operation,
        id: id === "new" ? undefined : id,
        name: person ? undefined : (form.get("name") ?? role?.name),
        choices: form.getAll("choices"),
        reason: form.get("reason"),
      });
      await load();
      flushSync(() => select(""));
      document.getElementById(`open-${id}`)?.focus();
      say("");
      notify("Access updated.");
    } catch (err) {
      say((err as Error).message);
    }
  }

  return (
    <>
      <PageHeader title="Staff access" description="Who can do what in this panel.">
        {view === "roles" && (
          <button type="button" className="primary" onClick={() => select("new")}>
            <Icon name="plus" />
            New role
          </button>
        )}
      </PageHeader>
      <Tabs
        tabs={[
          { key: "staff", label: "Staff" },
          { key: "roles", label: "Roles" },
        ]}
        active={view}
        onSelect={(key) => {
          show(key as typeof view);
          select("");
          say("");
        }}
      />
      {msg && <p role="alert">{msg}</p>}
      <div className="editor" {...tabPanel(view)}>
        <div className="stack">
          {view === "staff" && (
            <input
              type="search"
              aria-label="Find staff"
              placeholder="Find staff by name"
              value={q}
              onChange={(e) => search(e.target.value)}
            />
          )}
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{view === "staff" ? "Name" : "Role"}</th>
                  <th>{view === "staff" ? "Roles" : "Permissions"}</th>
                  {view === "staff" && <th className="optional">Active sessions</th>}
                  <th>
                    <span className="spoken">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {view === "staff"
                  ? data.staff
                      .filter((p) => p.displayName.toLowerCase().includes(q.toLowerCase()))
                      .map((p) => (
                        <tr key={p.id}>
                          <td>
                            <strong>{p.displayName}</strong>
                            {p.id === data.self && <small> (you)</small>}
                          </td>
                          <td>
                            {data.roles
                              .filter((r) => p.roleGrants.some((g) => g.roleId === r.id))
                              .map((r) => r.name)
                              .join(", ") || "None"}
                          </td>
                          <td className="optional">{p.sessions.length}</td>
                          <td className="num">
                            <button
                              type="button"
                              id={`open-${p.id}`}
                              aria-label={`Open ${p.displayName}`}
                              onClick={() => select(p.id)}
                            >
                              Open
                            </button>
                          </td>
                        </tr>
                      ))
                  : data.roles.map((r) => (
                      <tr key={r.id}>
                        <td>
                          <strong>{r.name}</strong>
                        </td>
                        <td>{r.permissions.length}</td>
                        <td className="num">
                          <button
                            type="button"
                            id={`open-${r.id}`}
                            aria-label={`Open ${r.name}`}
                            onClick={() => select(r.id)}
                          >
                            Open
                          </button>
                        </td>
                      </tr>
                    ))}
              </tbody>
            </table>
          </div>
        </div>
        <aside className="rail">
          {!editing ? (
            <p className="panel hint">
              Open {view === "staff" ? "a staff member" : "a role"} to see and change its access.
            </p>
          ) : (
            <form className="panel" key={`${view}:${id}`} onSubmit={save}>
              {/* On a phone this sits below the whole list, so opening someone goes to it. */}
              <h2 ref={focusOnMount} tabIndex={-1}>
                {person?.displayName ?? role?.name ?? "New role"}
              </h2>
              {person ? (
                <>
                  <fieldset className="stack">
                    <legend>Roles</legend>
                    {data.roles.map((r) => (
                      <label className="check" key={r.id}>
                        <input
                          type="checkbox"
                          name="choices"
                          value={r.id}
                          defaultChecked={assigned.includes(r.id)}
                          disabled={self}
                        />
                        {r.name}
                      </label>
                    ))}
                  </fieldset>
                  <p className="hint">Can: {effectiveNames.join(", ") || "nothing yet"}</p>
                  {self && <small>You cannot change your own access.</small>}
                </>
              ) : (
                <>
                  <label>
                    Name
                    <input name="name" required defaultValue={role?.name} disabled={protectedRole} />
                  </label>
                  {groups.map(([group, match]) => {
                    const items = data.permissions.filter((p) => match(p.key));
                    return items.length ? (
                      <fieldset className="stack" key={group}>
                        <legend>{group}</legend>
                        {items.map((p) => (
                          <label className="check" key={p.id}>
                            <input
                              type="checkbox"
                              name="choices"
                              value={p.id}
                              defaultChecked={role?.permissions.some((g) => g.permissionId === p.id)}
                              disabled={protectedRole || p.key === "staff.roles.manage"}
                            />
                            {label(p.key)}
                          </label>
                        ))}
                      </fieldset>
                    ) : null;
                  })}
                  {protectedRole && <small>The Super Admin role cannot be changed.</small>}
                </>
              )}
              <label>
                Reason for change
                <input name="reason" minLength={3} maxLength={200} required />
              </label>
              <div className="row">
                <button
                  type="submit"
                  className="primary"
                  value={person ? "assign" : "role"}
                  disabled={protectedRole || self}
                >
                  Save changes
                </button>
                {person && (
                  <button type="submit" value="revoke" disabled={!person.sessions.length}>
                    End sessions ({person.sessions.length})
                  </button>
                )}
              </div>
            </form>
          )}
        </aside>
      </div>
    </>
  );
}
