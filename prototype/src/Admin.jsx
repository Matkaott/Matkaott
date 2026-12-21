import PlanManager from "./PlanManager";
import React, { useState } from "react";
import {
  Sun,
  Moon,
  Library,
  PanelsTopLeft,
  Users,
  IndianRupee,
  Eye,
  ArrowUp,
  ArrowDown,
  History,
  Search,
  ChevronRight,
  Check,
  ArrowRight,
} from "lucide-react";
export function Admin({ titles, kinds, logo, Poster, Dialog, initialTab }) {
  const [dark, D] = useState(localStorage.theme === "dark"),
    [tab, T] = useState(initialTab),
    [q, Q] = useState(""),
    [edit, E] = useState(null),
    [msg, M] = useState(""),
    [status, S] = useState(JSON.parse(localStorage.statuses || "{}")),
    [draft, R] = useState(
      JSON.parse(localStorage["matka-sections"] || "null") || [
        "New releases",
        "Trending now",
        "Short films",
      ],
    ),
    [preview, P] = useState(false);
  React.useEffect(() => {
    if (initialTab === 3) T(3);
  }, [initialTab]);
  const tabs = ["Content library", "Homepage", "Subscribers", "Plans"],
    icons = [Library, PanelsTopLeft, Users, IndianRupee];
  const rows =
    tab === 0
      ? titles.map((t, i) => [
          t,
          kinds[i % 3],
          status[i] ||
            (i === 9 ? "Scheduled" : i === 10 ? "Draft" : "Published"),
        ])
      : tab === 2
        ? [
            ["MK-1042", "Quarterly", "Active"],
            ["MK-1041", "Monthly", "Expired"],
            ["MK-1040", "Yearly", "Active"],
          ]
        : [];
  function move(i, j) {
    let arr = [...draft];
    [arr[i], arr[j]] = [arr[j], arr[i]];
    R(arr);
    M("Unsaved draft");
  }
  function publish() {
    localStorage.previous =
      localStorage["matka-sections"] ||
      JSON.stringify(["New releases", "Trending now", "Short films"]);
    localStorage["matka-sections"] = JSON.stringify(draft);
    M("Published to the local viewer preview");
  }
  return (
    <main className={"admin " + (dark ? "dark" : "")}>
      <aside>
        {logo}
        <small>WORKSPACE</small>
        {tabs.map((t, i) => {
          let Icon = icons[i];
          return (
            <button
              key={t}
              className={tab === i ? "current" : ""}
              onClick={() => {
                T(i);
                history.replaceState(
                  null,
                  "",
                  i === 3 ? "#admin/plans" : "#admin",
                );
                Q("");
                M("");
              }}
            >
              <Icon size={18} />
              {t}
            </button>
          );
        })}
      </aside>
      <article>
        <header>
          <span>Studio　/　{tabs[tab]}</span>
          <button
            className="end"
            onClick={() => {
              localStorage.theme = dark ? "light" : "dark";
              D(!dark);
            }}
            aria-label="Switch theme"
          >
            {dark ? <Sun /> : <Moon />}
          </button>
          <a href="#home">
            <Eye size={17} /> View site
          </a>
          <b className="avatar">RK</b>
        </header>
        <div className="work">
          <h1>{tabs[tab]}</h1>
          {tab === 3 ? (
            <PlanManager />
          ) : tab === 1 ? (
            <>
              <p>Arrange the sections below the featured title.</p>
              <div className="tools">
                <button onClick={() => P(!preview)}>
                  <Eye /> {preview ? "Edit" : "Preview"}
                </button>
                <button
                  disabled={!localStorage.previous}
                  onClick={() => {
                    R(JSON.parse(localStorage.previous));
                    M("Restored to draft. Publish to apply.");
                  }}
                >
                  <History />
                  Restore previous
                </button>
                <button className="primary" onClick={publish}>
                  Publish
                </button>
              </div>
              {preview ? (
                <div className="mini">
                  {draft.map((x) => (
                    <section key={x}>
                      <h3>{x}</h3>
                      <div className="line">
                        {{
                          "New releases": [1, 2, 3, 4],
                          "Trending now": [7, 8, 0, 11],
                          "Short films": [2, 5, 8, 11],
                        }[x].map((n) => (
                          <Poster key={n} n={n} />
                        ))}
                      </div>
                    </section>
                  ))}
                </div>
              ) : (
                draft.map((x, i) => (
                  <div className="option" key={x}>
                    {x}
                    <button
                      className="end"
                      aria-label="Move up"
                      disabled={!i}
                      onClick={() => move(i, i - 1)}
                    >
                      <ArrowUp />
                    </button>
                    <button
                      aria-label="Move down"
                      disabled={i === draft.length - 1}
                      onClick={() => move(i, i + 1)}
                    >
                      <ArrowDown />
                    </button>
                  </div>
                ))
              )}
            </>
          ) : (
            <>
              <div className="line tools">
                <label className="line">
                  <Search size={18} />
                  <input
                    value={q}
                    placeholder={"Search " + tabs[tab].toLowerCase()}
                    onChange={(e) => Q(e.target.value)}
                  />
                </label>
                <span className="end">{rows.length} records</span>
              </div>
              <div className="table">
                <div className="record">
                  {(tab === 0
                    ? ["Title", "Format", "Status"]
                    : tab === 2
                      ? ["Subscriber", "Plan", "Status"]
                      : ["Plan", "Validity", "Price"]
                  ).map((x) => (
                    <b key={x}>{x}</b>
                  ))}
                </div>
                {rows.map(
                  ([x, y, z], i) =>
                    [x, y, z]
                      .join(" ")
                      .toLowerCase()
                      .includes(q.toLowerCase()) && (
                      <button key={x} className="record" onClick={() => E(i)}>
                        <b>
                          {!tab && <Poster n={i} />}
                          {x}
                        </b>
                        <span>{y}</span>
                        <span>
                          <i className={z}>{z}</i>
                        </span>
                        <ChevronRight size={16} />
                      </button>
                    ),
                )}
                {!rows.some((r) =>
                  r.join(" ").toLowerCase().includes(q.toLowerCase()),
                ) && <p>No matching records</p>}
              </div>
            </>
          )}
          <p role="status">{msg}</p>
        </div>
      </article>
      {edit !== null && (
        <Dialog close={() => E(null)}>
          <h2>{rows[edit][0]}</h2>
          <p>{rows[edit].slice(1).join(" · ")}</p>
          {!tab ? (
            <>
              <div className="detail">
                <Poster n={edit} />
              </div>
              <p>Draft and review states are simulated in this library.</p>
              <button
                className="primary"
                onClick={() => {
                  let v = {
                    ...status,
                    [edit]:
                      rows[edit][2] === "Published" ? "Draft" : "Published",
                  };
                  S(v);
                  localStorage.statuses = JSON.stringify(v);
                  E(null);
                  M("Library preview updated");
                }}
              >
                {rows[edit][2] === "Published"
                  ? "Return to draft"
                  : "Publish title"}{" "}
                <ArrowRight />
              </button>
            </>
          ) : (
            <p>
              {tab === 2
                ? "India · 2 signed-in devices · 1 stream allowed"
                : "Prepaid and auto-renew · Includes all titles"}
            </p>
          )}
        </Dialog>
      )}
    </main>
  );
}
