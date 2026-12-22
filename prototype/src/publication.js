import { useEffect, useState } from "react";

export const PUBLICATION_STORAGE_KEY = "matka-publications";
export const LEGACY_STATUS_STORAGE_KEY = "statuses";

export const PUBLICATION_STATUS = Object.freeze({
  draft: "Draft",
  uploading: "Uploading",
  processing: "Processing",
  failed: "Upload failed",
  ready: "Ready to publish",
  scheduled: "Scheduled",
  published: "Published",
});

const EVENT_NAME = "matka-publication-change";
// Kohra was the original scheduled row in the admin preview. Keep that
// label for old/no-storage previews, but a schedule without a due time is not
// visible to subscribers.
const DEFAULTS = {
  9: PUBLICATION_STATUS.scheduled,
  10: PUBLICATION_STATUS.draft,
};

function browserStorage() {
  return typeof window === "undefined" ? null : window.localStorage;
}

function parse(value, fallback) {
  try {
    const result = JSON.parse(value);
    return result && typeof result === "object" ? result : fallback;
  } catch {
    return fallback;
  }
}

function legacyStatuses() {
  const storage = browserStorage();
  return parse(storage?.getItem(LEGACY_STATUS_STORAGE_KEY), {});
}

function normalizeStatus(status) {
  if (!status) return PUBLICATION_STATUS.draft;
  const value = String(status).toLowerCase();
  return (
    Object.values(PUBLICATION_STATUS).find(
      (candidate) => candidate.toLowerCase() === value,
    ) || PUBLICATION_STATUS.draft
  );
}

function migrateRecord(index, record, legacy) {
  const source = record && typeof record === "object" ? record : {};
  const status = normalizeStatus(
    source.status ||
      legacy[index] ||
      DEFAULTS[index] ||
      PUBLICATION_STATUS.published,
  );
  return {
    ...source,
    status,
    index: Number(index),
    asset:
      source.asset && typeof source.asset === "object" ? source.asset : null,
    scheduledAt: source.scheduledAt ? Number(source.scheduledAt) : null,
  };
}

/**
 * Reads the current publication map and migrates the original `statuses` map
 * on the way in. Legacy stores deliberately remain valid for callers that
 * still inspect them directly.
 */
export function readPublications() {
  const storage = browserStorage();
  const saved = parse(storage?.getItem(PUBLICATION_STORAGE_KEY), {});
  const legacy = legacyStatuses();
  const keys = new Set([
    ...Object.keys(saved),
    ...Object.keys(legacy),
    "9",
    "10",
  ]);
  const next = {};
  keys.forEach((index) => {
    next[index] = migrateRecord(index, saved[index], legacy);
  });
  return next;
}

function emitChange() {
  if (typeof window !== "undefined")
    window.dispatchEvent(new Event(EVENT_NAME));
}

export function writePublications(publications) {
  const storage = browserStorage();
  if (!storage) return publications;
  const next = {};
  const statuses = {};
  Object.entries(publications || {}).forEach(([index, record]) => {
    const normalized = migrateRecord(index, record, {});
    next[index] = normalized;
    statuses[index] = normalized.status;
  });
  storage.setItem(PUBLICATION_STORAGE_KEY, JSON.stringify(next));
  // Keep the old status contract in sync for saved previews and old callers.
  storage.setItem(LEGACY_STATUS_STORAGE_KEY, JSON.stringify(statuses));
  emitChange();
  return next;
}

export function updatePublication(index, patch) {
  const current = readPublications();
  const key = String(index);
  current[key] = migrateRecord(key, { ...current[key], ...patch }, {});
  return writePublications(current);
}

export function getPublication(index, publications = readPublications()) {
  const key = String(index);
  return publications[key] || migrateRecord(key, null, legacyStatuses());
}

export function effectiveStatus(record, now = Date.now()) {
  if (!record) return PUBLICATION_STATUS.draft;
  if (record.status === PUBLICATION_STATUS.uploading && record.startedAt) {
    const elapsed = now - record.startedAt;
    if (record.failUpload && elapsed >= 720) return PUBLICATION_STATUS.failed;
    if (elapsed >= 2000) return PUBLICATION_STATUS.ready;
    if (elapsed >= 1200) return PUBLICATION_STATUS.processing;
  }
  if (
    record.status === PUBLICATION_STATUS.scheduled &&
    record.scheduledAt &&
    now >= record.scheduledAt
  )
    return PUBLICATION_STATUS.published;
  return record.status;
}

export function isPublished(
  index,
  now = Date.now(),
  publications = readPublications(),
) {
  return (
    effectiveStatus(getPublication(index, publications), now) ===
    PUBLICATION_STATUS.published
  );
}

export function nextScheduledTime(publications = readPublications()) {
  const now = Date.now();
  return (
    Object.values(publications)
      .flatMap((record) =>
        record.status === PUBLICATION_STATUS.uploading
          ? (record.failUpload ? [720] : [1200, 2000]).map(
              (delay) => record.startedAt + delay,
            )
          : [Number(record.scheduledAt)],
      )
      .filter((time) => time > now)
      .sort((a, b) => a - b)[0] || null
  );
}

export function usePublication(titleCount = 12) {
  const [publications, setPublications] = useState(() => readPublications());

  useEffect(() => {
    const refresh = () => setPublications(readPublications());
    const onStorage = (event) => {
      if (
        !event.key ||
        event.key === PUBLICATION_STORAGE_KEY ||
        event.key === LEGACY_STATUS_STORAGE_KEY
      )
        refresh();
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener(EVENT_NAME, refresh);
    const syncFocus = () => refresh();
    window.addEventListener("focus", syncFocus);
    const due = nextScheduledTime(publications);
    // Sleep until the next transition rather than polling every viewer route.
    // A cap keeps a long-lived tab responsive to clock changes while storage
    // and focus events handle cross-tab updates immediately.
    const delay = due ? Math.min(Math.max(due - Date.now(), 100), 60000) : null;
    const timer = delay ? window.setTimeout(refresh, delay) : null;
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(EVENT_NAME, refresh);
      window.removeEventListener("focus", syncFocus);
      if (timer) window.clearTimeout(timer);
    };
  }, [publications]);

  // Ensure every known library title has a deterministic fallback record.
  const all = { ...publications };
  for (let index = 0; index < titleCount; index += 1) {
    if (!all[index]) all[index] = getPublication(index, publications);
  }

  return {
    publications: all,
    getPublication: (index) => getPublication(index, all),
    getStatus: (index, now = Date.now()) =>
      effectiveStatus(getPublication(index, all), now),
    isPublished: (index) => isPublished(index, Date.now(), all),
    updatePublication,
    refresh: () => setPublications(readPublications()),
  };
}
