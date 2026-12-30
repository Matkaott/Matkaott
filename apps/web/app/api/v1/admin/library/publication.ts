import "server-only";
import type { TitleAction } from "@matka/contracts/v1";
import type { Prisma } from "@matka/database";
import { auditTitle, lockTitle, missingRequirements, recordTitle, scheduleTitle } from "@matka/database/title";
import { apiError } from "../../errors";
import type { authorize } from "../staff";

type Tx = Prisma.TransactionClient;
type State = Prisma.TitleGetPayload<{ select: { state: true } }>["state"];
export type Staff = Exclude<Awaited<ReturnType<typeof authorize>>, Response>;

const transitions: Record<TitleAction, { from: State[]; to: State; ready: boolean; reason: string }> = {
  submit: { from: ["DRAFT", "WITHDRAWN"], to: "REVIEW", ready: false, reason: "Submitted for review" },
  approve: { from: ["REVIEW"], to: "READY", ready: true, reason: "Approved for release" },
  publish: {
    from: ["DRAFT", "REVIEW", "READY", "SCHEDULED", "WITHDRAWN"], to: "PUBLISHED", ready: true,
    reason: "Published title",
  },
  return: { from: ["REVIEW", "READY", "SCHEDULED"], to: "DRAFT", ready: false, reason: "Returned to draft" },
  schedule: {
    from: ["DRAFT", "REVIEW", "READY", "SCHEDULED", "WITHDRAWN"], to: "SCHEDULED", ready: true,
    reason: "Scheduled release",
  },
  withdraw: { from: ["PUBLISHED"], to: "WITHDRAWN", ready: false, reason: "Withdrew title" },
};

export async function recordCreation(tx: Tx, staffId: string, titleId: string) {
  await recordTitle(tx, staffId, titleId, { action: "create", reason: "Created title", state: "DRAFT", revision: 1 });
}

export async function changeState(
  { db, staffId }: Staff, titleId: string, action: TitleAction,
  input: { revision: number; note?: string; publishAt?: string },
) {
  const { from, to, ready, reason } = transitions[action];
  const publishAt = input.publishAt ? new Date(input.publishAt) : null;
  return db.$transaction(async (tx) => {
    const title = await lockTitle(tx, titleId);
    if (!title) return apiError({ code: "INVALID_REQUEST" });
    const deny = (why: string, detail: Prisma.InputJsonObject = {}) =>
      auditTitle(tx, staffId, titleId, action, why, { revision: input.revision, ...detail }, "DENIED");
    if (title.revision !== input.revision) {
      await deny("Stale title revision");
      return apiError({ code: "STALE_REVISION" });
    }
    if (!from.includes(title.state)) {
      await deny("Title state does not allow this step");
      return apiError({ code: "INVALID_REQUEST" });
    }
    if (publishAt && publishAt <= new Date()) {
      await deny("Release time is not in the future");
      return apiError({ code: "INVALID_REQUEST" });
    }
    // A schedule is judged at its release time, so rights may start later.
    const missing = ready ? await missingRequirements(tx, titleId, publishAt ?? new Date()) : [];
    if (missing.length) {
      await deny("Publication requirements missing", { missing });
      return apiError({ code: "NOT_READY", missing });
    }
    const revision = title.revision + 1;
    if (publishAt) await scheduleTitle(tx, staffId, titleId, revision, publishAt, input.note);
    else await recordTitle(tx, staffId, titleId, { action, reason, note: input.note, state: to, revision });
    return Response.json({ state: to, revision }, { headers: { "Cache-Control": "no-store" } });
  });
}

// Editing a released title changes what viewers get, and editing a scheduled one cancels
// its schedule. Both are publishing decisions.
export const needsPublisher = (state: State) => state === "PUBLISHED" || state === "SCHEDULED";

export function denyRelease(tx: Tx, staffId: string, titleId: string, action: string, revision: number) {
  return auditTitle(tx, staffId, titleId, action, "Released or scheduled title needs publishing permission",
    { revision }, "DENIED");
}

// Runs every catalogue edit. Published and scheduled titles need publishing permission, approval and
// schedules never survive an edit, and a live title that loses a requirement leaves the catalogue.
export async function editTitle<T>(
  { db, staffId, permissions }: Staff, titleId: string | null | undefined, action: string,
  edit: (tx: Tx) => Promise<T>,
): Promise<T | Response> {
  if (!titleId) return apiError({ code: "INVALID_REQUEST" });
  return db.$transaction(async (tx) => {
    const title = await lockTitle(tx, titleId);
    if (!title) return apiError({ code: "INVALID_REQUEST" });
    const live = title.state === "PUBLISHED";
    if (needsPublisher(title.state) && !permissions.has("publish.write")) {
      await denyRelease(tx, staffId, titleId, action, title.revision);
      return apiError({ code: "FORBIDDEN" });
    }
    const result = await edit(tx);
    // A new episode awaiting video must not take the released ones down.
    const lost = live && (await missingRequirements(tx, titleId)).some((item) => item !== "MEDIA");
    await recordTitle(tx, staffId, titleId, {
      action,
      reason: lost ? "Edit removed a publication requirement" : "Edited title",
      state: lost || title.state === "READY" || title.state === "SCHEDULED" ? "DRAFT" : title.state,
      revision: title.revision + 1,
    });
    return result;
  });
}
