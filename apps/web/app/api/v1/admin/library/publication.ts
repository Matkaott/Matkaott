import "server-only";
import type { TitleAction } from "@matka/contracts/v1";
import type { Prisma } from "@matka/database";
import { missingRequirements } from "../../availability";
import { apiError } from "../../errors";
import type { authorize } from "../staff";

type Tx = Prisma.TransactionClient;
type State = Prisma.TitleGetPayload<{ select: { state: true } }>["state"];
export type Staff = Exclude<Awaited<ReturnType<typeof authorize>>, Response>;

// Serializes edits and publication steps on one title.
async function lockTitle(tx: Tx, titleId: string) {
  const [title] = await tx.$queryRaw<{ state: State; revision: number }[]>`
    SELECT state, revision FROM "Title" WHERE id = ${titleId}::uuid FOR UPDATE`;
  return title;
}

const transitions: Record<TitleAction, { from: State[]; to: State; ready: boolean; reason: string }> = {
  submit: { from: ["DRAFT", "WITHDRAWN"], to: "REVIEW", ready: false, reason: "Submitted for review" },
  approve: { from: ["REVIEW"], to: "READY", ready: true, reason: "Approved for release" },
  publish: {
    from: ["DRAFT", "REVIEW", "READY", "WITHDRAWN"], to: "PUBLISHED", ready: true, reason: "Published title",
  },
  return: { from: ["REVIEW", "READY"], to: "DRAFT", ready: false, reason: "Returned to draft" },
};

function audit(
  tx: Tx, staffId: string, titleId: string, action: string, reason: string, metadata: Prisma.InputJsonObject,
  outcome: "SUCCESS" | "DENIED" = "SUCCESS",
) {
  return tx.staffAuditRecord.create({
    data: {
      actorStaffId: staffId, action: `admin.library.${action}`, resourceType: "title", resourceId: titleId,
      reason, outcome, metadata,
    },
  });
}

// Notes live in the title history only. The audit log keeps the revision number instead.
async function record(
  tx: Tx, staffId: string, titleId: string,
  { action, reason, note, state, revision }:
    { action: string; reason: string; note?: string; state: State; revision: number },
) {
  await tx.title.update({ where: { id: titleId }, data: { state, revision } });
  await tx.titleRevision.create({ data: { titleId, revision, action, note: note || null, staffId } });
  await audit(tx, staffId, titleId, action, reason, { revision });
}

export function recordCreation(tx: Tx, staffId: string, titleId: string) {
  return record(tx, staffId, titleId, { action: "create", reason: "Created title", state: "DRAFT", revision: 1 });
}

export function changeState(
  { db, staffId }: Staff, titleId: string, action: TitleAction, input: { revision: number; note?: string },
) {
  const { from, to, ready, reason } = transitions[action];
  return db.$transaction(async (tx) => {
    const title = await lockTitle(tx, titleId);
    if (!title) return apiError({ code: "INVALID_REQUEST" });
    const deny = (why: string, detail: Prisma.InputJsonObject = {}) =>
      audit(tx, staffId, titleId, action, why, { revision: input.revision, ...detail }, "DENIED");
    if (title.revision !== input.revision) {
      await deny("Stale title revision");
      return apiError({ code: "STALE_REVISION" });
    }
    if (!from.includes(title.state)) {
      await deny("Title state does not allow this step");
      return apiError({ code: "INVALID_REQUEST" });
    }
    const missing = ready ? await missingRequirements(tx, titleId) : [];
    if (missing.length) {
      await deny("Publication requirements missing", { missing });
      return apiError({ code: "NOT_READY", missing });
    }
    const revision = title.revision + 1;
    await record(tx, staffId, titleId, { action, reason, note: input.note, state: to, revision });
    return Response.json({ state: to, revision }, { headers: { "Cache-Control": "no-store" } });
  });
}

// Runs every catalogue edit. Published titles need publishing permission, approval never
// survives an edit, and a live title that loses a requirement leaves the catalogue.
export async function editTitle<T>(
  { db, staffId, permissions }: Staff, titleId: string | null | undefined, action: string,
  edit: (tx: Tx) => Promise<T>,
): Promise<T | Response> {
  if (!titleId) return apiError({ code: "INVALID_REQUEST" });
  return db.$transaction(async (tx) => {
    const title = await lockTitle(tx, titleId);
    if (!title) return apiError({ code: "INVALID_REQUEST" });
    const live = title.state === "PUBLISHED";
    if (live && !permissions.has("publish.write")) {
      await audit(tx, staffId, titleId, action, "Published title needs publishing permission",
        { revision: title.revision }, "DENIED");
      return apiError({ code: "FORBIDDEN" });
    }
    const result = await edit(tx);
    // A new episode awaiting video must not take the released ones down.
    const lost = live && (await missingRequirements(tx, titleId)).some((item) => item !== "MEDIA");
    await record(tx, staffId, titleId, {
      action,
      reason: lost ? "Edit removed a publication requirement" : "Edited title",
      state: lost || title.state === "READY" ? "DRAFT" : title.state,
      revision: title.revision + 1,
    });
    return result;
  });
}
