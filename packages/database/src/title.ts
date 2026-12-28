import { type ReadinessItem, readinessItems } from "@matka/contracts/v1";
import { enqueue, maxJobAttempts } from "./enqueue.js";
import type { Prisma } from "./generated/client.js";

type Tx = Prisma.TransactionClient;
type State = Prisma.TitleGetPayload<{ select: { state: true } }>["state"];

export const titleTopic = "title.publish";

export const eligibleTitle = { state: "PUBLISHED", indiaAvailable: true, rating: "U" } as const;
export const readyAsset = { state: "READY", trailers: { none: {} } } as const;

// India rights that have not ended, whether or not they have started.
function openRights(now: Date) {
  return { territory: "IN", OR: [{ endsAt: null }, { endsAt: { gt: now } }] };
}

export function currentRights(now: Date) {
  return { ...openRights(now), startsAt: { lte: now } };
}

// Lists what still blocks publication at the given time. Stricter than viewer eligibility
// for series: every episode needs media, so encoding alone cannot release an unfinished episode.
export async function missingRequirements(db: Tx, titleId: string, at = new Date()) {
  const ready = { where: readyAsset, select: { id: true }, take: 1 };
  const title = await db.title.findUniqueOrThrow({
    where: { id: titleId },
    select: {
      format: true, rating: true, descriptors: true, indiaAvailable: true, assets: ready,
      rights: { where: currentRights(at), select: { id: true }, take: 1 },
      seasons: { select: { episodes: { select: { assets: ready } } } },
    },
  });
  const playables = title.format === "SERIES" ? title.seasons.flatMap((season) => season.episodes) : [title];
  const met: Record<ReadinessItem, boolean> = {
    MEDIA: playables.length > 0 && playables.every(({ assets }) => assets.length > 0),
    RIGHTS: title.rights.length > 0,
    RATING: title.rating === eligibleTitle.rating,
    DESCRIPTORS: title.descriptors.length > 0,
    INDIA_AVAILABILITY: title.indiaAvailable === eligibleTitle.indiaAvailable,
  };
  return readinessItems.filter((item) => !met[item]);
}

// Serializes edits and publication steps on one title.
export async function lockTitle(tx: Tx, titleId: string) {
  const [title] = await tx.$queryRaw<{ state: State; revision: number; publishAt: Date | null }[]>`
    SELECT state, revision, "publishAt" FROM "Title" WHERE id = ${titleId}::uuid FOR UPDATE`;
  return title;
}

export function auditTitle(
  tx: Tx, staffId: string | null, titleId: string, action: string, reason: string,
  metadata: Prisma.InputJsonObject, outcome: "SUCCESS" | "DENIED" | "FAILURE" = "SUCCESS",
) {
  return tx.staffAuditRecord.create({
    data: {
      actorStaffId: staffId, action: `admin.library.${action}`, resourceType: "title", resourceId: titleId,
      reason, outcome, metadata,
    },
  });
}

// Notes live in the title history only. The audit log keeps the revision number instead.
// A null staffId records a step taken by the system.
export async function recordTitle(
  tx: Tx, staffId: string | null, titleId: string,
  { action, reason, note, state, revision, publishAt = null }: {
    action: string; reason: string; note?: string; state: State; revision: number; publishAt?: Date | null;
  },
) {
  await tx.title.update({ where: { id: titleId }, data: { state, revision, publishAt } });
  await tx.titleRevision.create({ data: { titleId, revision, action, note: note || null, staffId } });
  await auditTitle(tx, staffId, titleId, action, reason, { revision });
}

export async function scheduleTitle(
  tx: Tx, staffId: string, titleId: string, revision: number, publishAt: Date, note?: string,
) {
  const key = `${titleId}:${revision}`;
  await enqueue(tx, titleTopic, key, { titleId, revision, staffId });
  await tx.job.update({ where: { topic_key: { topic: titleTopic, key } }, data: { availableAt: publishAt } });
  await recordTitle(tx, staffId, titleId, {
    action: "schedule", reason: "Scheduled release", note, state: "SCHEDULED", revision, publishAt,
  });
}

// Runs a due schedule. A later edit or step changes the revision, which supersedes the job.
export async function publishScheduledTitle(
  tx: Tx, { titleId, revision, staffId }: { titleId: string; revision: number; staffId: string },
) {
  const title = await lockTitle(tx, titleId);
  if (title?.state !== "SCHEDULED" || title.revision !== revision) return;
  const permission = { permission: { key: "publish.write" } };
  const publisher = await tx.staffIdentity.findFirst({
    where: {
      id: staffId,
      disabledAt: null,
      OR: [
        { permissionGrants: { some: permission } },
        { roleGrants: { some: { role: { permissions: { some: permission } } } } },
      ],
    },
    select: { id: true },
  });
  // The database clock makes the job due, so never judge it before the release time.
  const releaseAt = new Date(Math.max(Date.now(), title.publishAt?.getTime() ?? 0));
  const missing = publisher ? await missingRequirements(tx, titleId, releaseAt) : [];
  const blocked = !publisher ? "Scheduled permission revoked"
    : missing.length ? "Publication requirements missing" : null;
  const next = revision + 1;
  if (blocked) {
    await tx.title.update({ where: { id: titleId }, data: { state: "DRAFT", revision: next, publishAt: null } });
    await tx.titleRevision.create({
      data: { titleId, revision: next, action: "schedule_failed", note: blocked, staffId: null },
    });
    await auditTitle(tx, staffId, titleId, "publish", blocked, { revision, missing }, "DENIED");
    return;
  }
  await recordTitle(tx, staffId, titleId, {
    action: "publish", reason: "Published scheduled title", state: "PUBLISHED", revision: next,
  });
}

// A schedule is stuck once it is due and no job can still run it.
export async function stuckSchedules(tx: Tx, titleId: string | null = null, now = new Date()) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT t.id FROM "Title" t
    WHERE t.state = 'SCHEDULED' AND t."publishAt" <= ${now}
      AND (${titleId}::uuid IS NULL OR t.id = ${titleId}::uuid) AND NOT EXISTS (
      SELECT 1 FROM "Job" j WHERE j.topic = ${titleTopic} AND j.key = t.id::text || ':' || t.revision
        AND j."completedAt" IS NULL AND j.attempts < ${maxJobAttempts})
    LIMIT 50`;
  return rows.map(({ id }) => id);
}

// Live titles whose India rights have all ended. A later window keeps the title published.
const noRightsLeft = (now: Date) => ({
  state: "PUBLISHED" as const,
  rights: { none: openRights(now) },
});

export async function expiredTitles(tx: Tx, now = new Date()) {
  const rows = await tx.title.findMany({ where: noRightsLeft(now), select: { id: true }, take: 50 });
  return rows.map(({ id }) => id);
}

// Both repeat their check under the title lock, so a concurrent staff step wins.
export async function releaseStuckSchedule(tx: Tx, titleId: string) {
  const title = await lockTitle(tx, titleId);
  if (!title || !(await stuckSchedules(tx, titleId)).length) return false;
  await recordTitle(tx, null, titleId, {
    action: "schedule_failed", reason: "Scheduled release did not run", state: "DRAFT",
    revision: title.revision + 1,
  });
  return true;
}

export async function withdrawExpiredTitle(tx: Tx, titleId: string) {
  const title = await lockTitle(tx, titleId);
  if (!title || !(await tx.title.count({ where: { id: titleId, ...noRightsLeft(new Date()) } }))) return false;
  await recordTitle(tx, null, titleId, {
    action: "expire", reason: "India rights expired", state: "WITHDRAWN", revision: title.revision + 1,
  });
  return true;
}

// Someone replaced the file behind a finished video, so its approval no longer covers what
// viewers would see. A trailer only loses its own approval. The caller holds the title lock.
export async function returnReplacedVideo(tx: Tx, titleId: string, assetId: string) {
  const { state, revision } = await tx.title.findUniqueOrThrow({
    where: { id: titleId }, select: { state: true, revision: true },
  });
  const action = "video_replaced";
  const reason = "Video file replaced after processing";
  if (await tx.trailer.count({ where: { assetId } })) {
    await tx.trailer.updateMany({ where: { assetId }, data: { approvedForPreview: false } });
    await auditTitle(tx, null, titleId, action, reason, { revision });
    return;
  }
  await recordTitle(tx, null, titleId, {
    action, reason, note: reason, revision: revision + 1,
    state: state === "DRAFT" || state === "WITHDRAWN" ? state : "REVIEW",
  });
}
