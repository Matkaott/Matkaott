"use client";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { admin } from "./client";
import { Icon, india, Modal, PageHeader, Status } from "./ui/kit";
import { usePanel } from "./ui/Shell";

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
const statuses = ["Paid", "Complimentary", "Inactive", "Suspended"];
const date = (d: string | null) => (d ? india(d) : "No active access");

export default function Subscribers() {
  const { can, ask, notify } = usePanel();
  const [items, set] = useState<Account[]>();
  const [query, search] = useState("");
  const [filter, choose] = useState("");
  const [selected, select] = useState<Account>();
  const [message, say] = useState("");

  const load = useCallback(async (q: string, status: string) => {
    const params = new URLSearchParams({ q });
    if (status) params.set("status", status);
    try {
      const data = await admin<{ items: Account[] }>(`subscribers?${params}`);
      set(data.items);
      say("");
    } catch (err) {
      say((err as Error).message);
    }
  }, []);
  useEffect(() => {
    const q = sessionStorage.getItem("support-query") ?? "";
    const status =
      new URLSearchParams(location.search).get("status") ?? sessionStorage.getItem("support-filter") ?? "";
    search(q);
    choose(status);
    void load(q, status);
  }, [load]);

  return (
    <>
      <PageHeader title="Subscribers" description="Find an account to check its access or help with it." />
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          sessionStorage.setItem("support-query", query);
          void load(query, filter);
        }}
      >
        <input
          className="grow"
          type="search"
          aria-label="Search by name, account ID or last four digits"
          placeholder="Name, account ID or last four digits"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        <select
          style={{ width: "auto" }}
          aria-label="Filter results"
          value={filter}
          onChange={(e) => {
            choose(e.target.value);
            sessionStorage.setItem("support-filter", e.target.value);
            history.replaceState(null, "", location.pathname);
            void load(query, e.target.value);
          }}
        >
          <option value="">All accounts</option>
          {statuses.map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
        <button type="submit">Search</button>
      </form>
      {message && <p role="alert">{message}</p>}
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Subscriber</th>
              <th>Status</th>
              <th className="optional">Access until</th>
              <th className="optional">Renewal</th>
              <th>
                <span className="spoken">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {items?.map((r) => (
              <tr key={r.id}>
                <td>
                  <strong>{r.name || "Subscriber"}</strong>
                  <div>
                    <small>{r.phone}</small>
                  </div>
                </td>
                <td>
                  <Status value={r.suspended ? "Suspended" : r.status} />
                </td>
                <td className="optional">{date(r.through)}</td>
                <td className="optional">{r.renewing ? "Automatic" : "None"}</td>
                <td className="num">
                  <button type="button" onClick={() => select(r)}>
                    Details
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!items?.length && (
          <p className="empty" role="status">
            {items ? "No accounts match." : "Loading accounts…"}
          </p>
        )}
      </div>
      {items?.length === 50 && <small>Showing the 50 newest matches. Search to narrow them.</small>}
      {selected && (
        <Details
          key={selected.id}
          row={selected}
          can={(name) => can(`subscriber.${name}`)}
          ask={ask}
          onClose={() => select(undefined)}
          onDone={async () => {
            select(undefined);
            notify("Account updated.");
            await load(query, filter);
          }}
        />
      )}
    </>
  );
}

function Details({
  row,
  can,
  ask,
  onClose,
  onDone,
}: {
  row: Account;
  can: (name: string) => boolean;
  ask: ReturnType<typeof usePanel>["ask"];
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const [error, fail] = useState("");
  const [busy, wait] = useState(false);
  const [days, count] = useState(7);
  // One key for each opening, so a repeated submit cannot add the days twice.
  const [requestKey] = useState(() => crypto.randomUUID());
  const op = row.through ? "extend" : "grant";
  const future = india(new Date((row.through ? Date.parse(row.through) : Date.now()) + days * 86400000));

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const action = (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value");
    if (!action || busy) return;
    const form = new FormData(e.currentTarget);
    const yes = await ask({
      title: action === op ? "Change access?" : `Confirm ${action} for ${row.phone}?`,
      body: action === op ? `From ${date(row.through)} to ${future}.` : undefined,
      confirm: "Confirm",
      danger: action === "suspend" || action === "revoke",
    });
    if (!yes) return;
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
              ? { days, requestKey }
              : {}),
      });
      await onDone();
    } catch (err) {
      fail((err as Error).message);
    } finally {
      wait(false);
    }
  }

  return (
    <Modal label={row.name || row.phone} drawer onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <div className="row">
          <h2>{row.name || row.phone}</h2>
          <button type="button" className="quiet icon push" aria-label="Back to results" onClick={onClose}>
            <Icon name="close" />
          </button>
        </div>
        <p className="row">
          <Status value={row.suspended ? "Suspended" : row.status} />
          <span>{date(row.through)}</span>
          <small>{row.renewing ? "Renews automatically" : "No automatic renewal"}</small>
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
        {error && <p role="alert">{error}</p>}
        {can(op) && (
          <fieldset className="stack">
            <legend>Access</legend>
            {row.renewing ? (
              <p className="note">Resolve automatic renewal before adjusting access.</p>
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
            )}
          </fieldset>
        )}
        {can("edit") && (
          <fieldset className="row end">
            <legend>Details</legend>
            <label className="grow">
              Support name
              <input name="name" defaultValue={row.name ?? ""} maxLength={80} />
            </label>
            <button type="submit" disabled={busy} value="edit">
              Save name
            </button>
          </fieldset>
        )}
        {can("sessions") && !!row.devices?.length && (
          <fieldset className="row end">
            <legend>Devices</legend>
            <label className="grow">
              Device
              <select name="deviceId">
                {row.devices.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.deviceLabel} · {india(d.createdAt)}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" disabled={busy} value="revoke">
              End session
            </button>
          </fieldset>
        )}
        {can("suspend") && (
          <fieldset>
            <legend>Account</legend>
            <button
              type="submit"
              className={row.suspended ? undefined : "danger"}
              disabled={busy}
              value={row.suspended ? "reactivate" : "suspend"}
            >
              {row.suspended ? "Reactivate" : "Suspend"}
            </button>
          </fieldset>
        )}
      </form>
    </Modal>
  );
}
