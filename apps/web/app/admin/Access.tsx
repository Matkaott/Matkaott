"use client";
import { useCallback, useState, useEffect } from "react";
import { admin } from "./client";
type Data = {
  self: string;
  permissions: { id: string; key: string }[];
  roles: { id: string; key: string; name: string; permissions: { permissionId: string }[] }[];
  staff: {
    id: string;
    displayName: string;
    roleGrants: { roleId: string }[];
    permissionGrants: { permissionId: string }[];
    sessions: { id: string }[];
  }[];
};
export default function Access() {
  const [data, set] = useState<Data>();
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
  if (!data) return <p role="status">{msg || "Loading roles…"}</p>;
  const role = data.roles.find((r) => r.id === id);
  const person = data.staff.find((p) => p.id === id);
  const assigned = person?.roleGrants.map((g) => g.roleId) ?? [];
  const effective = [
    ...(person?.permissionGrants ?? []),
    ...data.roles.filter((r) => assigned.includes(r.id)).flatMap((r) => r.permissions),
  ];
  const names = (ids: { permissionId: string }[]) =>
    data.permissions
      .filter((p) => ids.some((item) => item.permissionId === p.id))
      .map((p) => p.key)
      .join(", ");
  return (
    <div className="stack">
      <div className="bar">
        <h2>Roles</h2>
        <button type="button" onClick={() => select("")}>
          New role
        </button>
      </div>
      <div className="bar">
        {data.roles.map((r) => (
          <button type="button" key={r.id} onClick={() => select(r.id)}>
            {r.name}
          </button>
        ))}
      </div>
      <p role="status">{msg}</p>
      <form
        className="panel"
        key={id}
        onSubmit={async (e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          const operation =
            (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") ?? (person ? "assign" : "role");
          if (
            !confirm(
              operation === "revoke"
                ? "Sign this staff member out everywhere?"
                : "Apply these changes and end affected sessions?",
            )
          )
            return;
          try {
            await admin("roles", {
              operation,
              id: id || undefined,
              name: person ? undefined : form.get("name"),
              choices: form.getAll("choices"),
              reason: form.get("reason"),
            });
            await load();
            select("");
            say("Access updated.");
          } catch (err) {
            say((err as Error).message);
          }
        }}
      >
        <h2>{person?.displayName ?? role?.name ?? "New role"}</h2>
        {person ? (
          <p>Effective permissions · {names(effective) || "None"}</p>
        ) : (
          <label>
            Name
            <input name="name" required defaultValue={role?.name} disabled={role?.key === "super_admin"} />
          </label>
        )}
        <div className="fields">
          {person
            ? data.roles.map((r) => (
                <label className="check" key={r.id}>
                  <input
                    type="checkbox"
                    name="choices"
                    value={r.id}
                    defaultChecked={assigned.includes(r.id)}
                    disabled={id === data.self}
                  />
                  {r.name}
                </label>
              ))
            : data.permissions.map((p) => (
                <label className="check" key={p.id}>
                  <input
                    type="checkbox"
                    name="choices"
                    value={p.id}
                    defaultChecked={role?.permissions.some((g) => g.permissionId === p.id)}
                    disabled={role?.key === "super_admin" || p.key === "staff.roles.manage"}
                  />
                  {p.key}
                </label>
              ))}
        </div>
        <label>
          Reason for change
          <input name="reason" minLength={3} maxLength={200} required />
        </label>
        <div className="bar">
          <button
            type="submit"
            className="primary"
            value={person ? "assign" : "role"}
            disabled={role?.key === "super_admin" || id === data.self}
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
      <label>
        Find staff
        <input type="search" value={q} onChange={(e) => search(e.target.value)} />
      </label>
      {data.staff
        .filter((p) => p.displayName.toLowerCase().includes(q.toLowerCase()))
        .map((p) => (
          <button
            type="button"
            key={p.id}
            onClick={() => {
              select(p.id);
              window.scrollTo(0, 0);
            }}
          >
            {p.displayName} · {p.sessions.length} active sessions
          </button>
        ))}
    </div>
  );
}
