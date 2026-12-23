type Window = { publishedAt: Date | null; retiredAt: Date | null };

// Check the union of half-open intervals from now through the last scheduled change.
export function continuousFrom(windows: Window[], now: Date) {
  let through = now.getTime();
  for (const { publishedAt, retiredAt } of windows
    .filter((w) => w.publishedAt)
    .sort((a, b) => Number(a.publishedAt) - Number(b.publishedAt))) {
    if (!publishedAt || (retiredAt && retiredAt <= publishedAt)) continue;
    if (publishedAt.getTime() > through) return false;
    if (!retiredAt) return true;
    through = Math.max(through, retiredAt.getTime());
  }
  return false;
}
