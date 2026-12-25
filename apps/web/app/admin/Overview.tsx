"use client";

import type { ReadinessItem } from "@matka/contracts/v1";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { admin } from "./client";
import { india, PageHeader, rupees, Status } from "./ui/kit";
import { usePanel } from "./ui/Shell";

type Named = { id: string; name: string };
type Data = {
  generatedAt: string;
  accounts?: { paid: number; complimentary: number };
  money?: {
    netMinor: number;
    refundedMinor: number;
    orders: number;
    failed: number;
    pending: number;
  };
  catalogue?: {
    states: Record<string, number>;
    drafts: Array<Named & { missing: ReadinessItem[] }>;
    videos: number;
    releases: Array<Named & { publishAt: string }>;
    rightsEnding: Array<Named & { endsAt: string }>;
  };
  stuckJobs?: number;
  homepage?: { revision: number; scheduledAt: string };
  activity?: Array<{
    id: string;
    action: string;
    outcome: string;
    createdAt: string;
    actor: string;
  }>;
};

const needs: Record<ReadinessItem, string> = {
  MEDIA: "video",
  RIGHTS: "rights",
  RATING: "rating",
  DESCRIPTORS: "descriptors",
  INDIA_AVAILABILITY: "India availability",
};

export default function Overview() {
  const { staff } = usePanel();
  const [data, setData] = useState<Data>();
  const [error, setError] = useState("");
  const load = useCallback(() => {
    setError("");
    return admin<Data>("overview")
      .then(setData)
      .catch((reason) => setError((reason as Error).message));
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const header = (
    <PageHeader
      title="Overview"
      description={
        data ? `Money and payments cover the last 30 days. Updated ${india(data.generatedAt)}.` : "Loading…"
      }
    >
      <button type="button" onClick={() => void load()}>
        Refresh
      </button>
    </PageHeader>
  );
  if (!data)
    return (
      <>
        {header}
        {error && <p role="alert">{error}</p>}
      </>
    );

  const { accounts, money, catalogue, stuckJobs, homepage, activity } = data;
  const review = catalogue?.states.REVIEW ?? 0;
  const attention =
    !!catalogue && (review > 0 || catalogue.videos > 0 || catalogue.drafts.length > 0 || !!stuckJobs);
  return (
    <>
      {header}
      {error && <p role="alert">{error}</p>}
      <div className="figures">
        {accounts && (
          <>
            <Link href="/admin/subscribers?status=Paid">
              <span>Active paid accounts</span>
              <strong>{accounts.paid.toLocaleString("en-IN")}</strong>
            </Link>
            <Link href="/admin/subscribers?status=Complimentary">
              <span>Complimentary accounts</span>
              <strong>{accounts.complimentary.toLocaleString("en-IN")}</strong>
            </Link>
          </>
        )}
        {money && (
          <>
            <div>
              <span>Revenue after refunds</span>
              <strong>{rupees(money.netMinor)}</strong>
              <small>
                {money.orders} paid orders, {rupees(money.refundedMinor)} refunded
              </small>
            </div>
            <div>
              <span>Payments not completed</span>
              <strong>{money.failed + money.pending}</strong>
              <small>
                {money.failed} failed, {money.pending} pending
              </small>
            </div>
          </>
        )}
        {catalogue && (
          <Link href="/admin/library?state=PUBLISHED">
            <span>Published titles</span>
            <strong>{catalogue.states.PUBLISHED ?? 0}</strong>
            <small>{catalogue.states.DRAFT ?? 0} drafts</small>
          </Link>
        )}
      </div>
      <div className="columns">
        <div className="stack">
          {catalogue && (
            <section className="panel">
              <h2>Needs attention</h2>
              {!attention && <p className="hint">Nothing is waiting.</p>}
              <ul className="list">
                {review > 0 && (
                  <li>
                    <Link href="/admin/library?state=REVIEW">Titles waiting for review</Link>
                    <strong>{review}</strong>
                  </li>
                )}
                {catalogue.videos > 0 && (
                  <li>
                    <span>Videos not finished processing</span>
                    <strong>{catalogue.videos}</strong>
                  </li>
                )}
                {!!stuckJobs && (
                  <li>
                    <span>Background jobs that gave up</span>
                    <span className="status bad">{stuckJobs}</span>
                  </li>
                )}
                {catalogue.drafts.map((draft) => (
                  <li key={draft.id}>
                    <Link href={`/admin/library/${draft.id}`}>{draft.name}</Link>
                    <span className="hint">
                      {draft.missing.length
                        ? `Draft, needs ${draft.missing.map((item) => needs[item]).join(", ")}`
                        : "Draft, ready to submit"}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {activity && (
            <section className="panel">
              <h2>Recent staff activity</h2>
              <ul className="list">
                {activity.map((entry) => (
                  <li key={entry.id}>
                    <span>
                      {entry.actor} · <code>{entry.action}</code>
                    </span>
                    {entry.outcome !== "SUCCESS" && <Status value={entry.outcome} />}
                    <small>{india(entry.createdAt)}</small>
                  </li>
                ))}
              </ul>
              {!activity.length && <p className="hint">No activity yet.</p>}
            </section>
          )}
          {!catalogue && !activity && !accounts && !money && (
            <p className="panel">
              Welcome, {staff.name}. Use the menu to open the tools assigned to your account.
            </p>
          )}
        </div>
        {(catalogue || homepage) && (
          <section className="panel">
            <h2>Coming up</h2>
            <ul className="list">
              {catalogue?.releases.map((title) => (
                <li key={title.id}>
                  <Link href={`/admin/library/${title.id}`}>{title.name}</Link>
                  <small>Releases {india(title.publishAt)}</small>
                </li>
              ))}
              {homepage && (
                <li>
                  <Link href="/admin/homepage">Homepage revision {homepage.revision}</Link>
                  <small>Publishes {india(homepage.scheduledAt)}</small>
                </li>
              )}
              {catalogue?.rightsEnding.map((title) => (
                <li key={`${title.id}:${title.endsAt}`}>
                  <Link href={`/admin/library/${title.id}`}>{title.name}</Link>
                  <small>Rights end {india(title.endsAt)}</small>
                </li>
              ))}
            </ul>
            {!catalogue?.releases.length && !catalogue?.rightsEnding.length && !homepage && (
              <p className="hint">No releases or rights changes in sight.</p>
            )}
          </section>
        )}
      </div>
    </>
  );
}
