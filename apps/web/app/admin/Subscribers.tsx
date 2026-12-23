"use client";
import { useCallback, useEffect, useState } from "react";
import { admin } from "./client";
type Account = {
  id: string;
  name: string | null;
  phone: string;
  status: string;
  through: string | null;
  renewing: boolean;
  suspended: boolean;
  devices?: { id: string; deviceLabel: string; createdAt: string }[];
};
const date = (d: string | null) => (d ? new Date(d).toLocaleString() : "No active access");
export default function Subscribers({ permissions }: { permissions: string[] }) {
  const [items, set] = useState<Account[]>([]);
  const [query, search] = useState("");
  const [filter, choose] = useState("");
  const [id, select] = useState("");
  const [message, say] = useState("");
  const [busy, wait] = useState(false);
  const [days, count] = useState(7);
  const [key, requestKey] = useState("");
  const can = (name: string) => permissions.includes(`subscriber.${name}`);
  const load = useCallback(
    (q: string) =>
      admin<{ items: Account[] }>(`subscribers?q=${encodeURIComponent(q)}`)
        .then((data) => set(data.items))
        .catch((err) => say(err.message)),
    [],
  );
  useEffect(() => {
    const q = sessionStorage.getItem("support-query") ?? "";
    search(q);
    choose(sessionStorage.getItem("support-filter") ?? "");
    void load(q);
  }, [load]);
  const row = items.find((r) => r.id === id);
  const op = row?.through ? "extend" : "grant";
  const future = new Date(
    (row?.through ? Date.parse(row.through) : Date.now()) + days * 86400000,
  ).toLocaleString();
  return (
    <div className="stack">
      <p role="status">{message}</p>
      {row ? (
        <form
          className="panel"
          key={id}
          onSubmit={async (e) => {
            e.preventDefault();
            const action = (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value");
            if (!action || busy) return;
            const form = new FormData(e.currentTarget);
            if (
              !confirm(
                action === op
                  ? `Change access from ${date(row.through)} to ${future}?`
                  : `Confirm ${action} for ${row.phone}?`,
              )
            )
              return;
            wait(true);
            try {
              await admin("subscribers", {
                action,
                accountId: row.id,
                reason: form.get("reason"),
                ...(action === "edit"
                  ? { name: form.get("name") }
                  : action === "revoke"
                    ? { deviceId: form.get("deviceId") }
                    : action === op
                      ? { days, requestKey: key }
                      : {}),
              });
              select("");
              say("Account updated.");
              await load(query);
            } catch (err) {
              say((err as Error).message);
            } finally {
              wait(false);
            }
          }}
        >
          <div className="bar">
            <h2>{row.name || row.phone}</h2>
            <button type="button" onClick={() => select("")}>
              Back to results
            </button>
          </div>
          <p>
            {row.status} · {date(row.through)} ·{" "}
            {row.renewing ? "Renews automatically" : "No automatic renewal"}
          </p>
          <label>
            Reason for action
            <input
              name="reason"
              required
              minLength={3}
              maxLength={180}
              placeholder="Do not include personal or viewing details"
            />
          </label>
          <div className="bar">
            {can("edit") && (
              <>
                <label>
                  Support name
                  <input name="name" defaultValue={row.name ?? ""} maxLength={80} />
                </label>
                <button type="submit" disabled={busy} value="edit">
                  Save name
                </button>
              </>
            )}
            {can("suspend") && (
              <button type="submit" disabled={busy} value={row.suspended ? "reactivate" : "suspend"}>
                {row.suspended ? "Reactivate" : "Suspend"}
              </button>
            )}
          </div>
          {can("sessions") && !!row.devices?.length && (
            <div className="bar">
              <label>
                Device
                <select name="deviceId">
                  {row.devices.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.deviceLabel} · {date(d.createdAt)}
                    </option>
                  ))}
                </select>
              </label>
              <button type="submit" disabled={busy} value="revoke">
                End session
              </button>
            </div>
          )}
          {can(op) &&
            (row.renewing ? (
              <p role="alert">Resolve automatic renewal before adjusting access.</p>
            ) : (
              <>
                <label>
                  Days to add
                  <input
                    type="number"
                    min={1}
                    max={365}
                    value={days || ""}
                    onChange={(e) => count(Number(e.target.value))}
                  />
                </label>
                <p>New expiry · {future}</p>
                <button type="submit" value={op} className="primary" disabled={busy || !days}>
                  {op === "extend" ? "Extend access" : "Grant complimentary access"}
                </button>
              </>
            ))}
        </form>
      ) : (
        <>
          <form
            className="panel"
            onSubmit={(e) => {
              e.preventDefault();
              say("");
              sessionStorage.setItem("support-query", query);
              void load(query);
            }}
          >
            <div className="fields">
              <label>
                Search by name, account ID or last four digits
                <input type="search" value={query} onChange={(e) => search(e.target.value)} />
              </label>
              <label>
                Filter results
                <select
                  value={filter}
                  onChange={(e) => {
                    choose(e.target.value);
                    sessionStorage.setItem("support-filter", e.target.value);
                  }}
                >
                  <option value="">All accounts</option>
                  {["Paid", "Complimentary", "Inactive", "Suspended"].map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              </label>
            </div>
            <button type="submit" className="primary">
              Search
            </button>
          </form>
          <p className="hint">Showing up to 50 recent matches</p>
          {items
            .filter((r) => !filter || (filter === "Suspended" ? r.suspended : r.status === filter))
            .map((r) => (
              <section className="panel" key={r.id}>
                <div className="bar">
                  <strong>
                    {r.name || "Subscriber"} · {r.phone}
                  </strong>
                  <span>{r.suspended ? "Suspended" : r.status}</span>
                  <button
                    type="button"
                    onClick={() => {
                      requestKey(crypto.randomUUID());
                      select(r.id);
                      say("");
                    }}
                  >
                    Details
                  </button>
                </div>
              </section>
            ))}
        </>
      )}
    </div>
  );
}
