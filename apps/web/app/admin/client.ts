export async function admin<T>(path: string, body?: object): Promise<T> {
  const r = await fetch(
    `/api/v1/admin/${path}`,
    body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : { cache: "no-store" },
  );
  const data = await r.json();
  if (!r.ok)
    throw new Error(
      data.message ??
        data.error?.message ??
        (r.status === 503 ? "Service unavailable. Please retry." : undefined) ??
        (r.status === 409
          ? "Another editor saved first. Reload to review the latest version."
          : r.status === 403
            ? "Access denied. Sign in again or check permissions."
            : "Check your entries and retry."),
    );
  return data;
}
export const localTime = (value?: string | null) =>
  value
    ? new Date(Date.parse(value) - new Date(value).getTimezoneOffset() * 60000).toISOString().slice(0, 16)
    : "";
export const utc = (value: string) => (value ? new Date(value).toISOString() : null);
