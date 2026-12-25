"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { formats } from "./title";
import { PageHeader } from "./ui/kit";
import { usePanel } from "./ui/Shell";

export default function NewTitle() {
  const { can, notify, guard } = usePanel();
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/v1/admin/library", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: form.get("name"),
          format: form.get("format"),
          synopsis: form.get("synopsis") || null,
        }),
      });
      if (!response.ok) return setError("Save failed. Check the title details.");
      const title = (await response.json()) as { id: string };
      guard(false);
      notify("Draft saved.");
      router.push(`/admin/library/${title.id}`);
    } catch {
      setError("Connection failed. Please retry.");
    } finally {
      setBusy(false);
    }
  }

  if (!can("catalogue.write")) return <p className="panel">This account cannot create titles.</p>;
  return (
    <>
      <PageHeader title="New title" description="Start a draft. Add video, artwork and rights next.">
        <Link className="button" href="/admin/library">
          Back to library
        </Link>
      </PageHeader>
      <form className="panel" style={{ maxWidth: 620 }} onSubmit={create} onChange={() => guard(true)}>
        <label>
          Title name
          <input name="name" required maxLength={300} />
        </label>
        <label>
          Format
          <select name="format" defaultValue="MOVIE">
            {Object.entries(formats).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Synopsis
          <textarea name="synopsis" maxLength={10000} rows={5} />
        </label>
        {error && <p role="alert">{error}</p>}
        <div className="row">
          <button type="submit" className="primary push" disabled={busy}>
            Save draft
          </button>
        </div>
      </form>
    </>
  );
}
