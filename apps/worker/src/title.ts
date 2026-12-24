import {
  db,
  expiredTitles,
  publishScheduledTitle,
  releaseStuckSchedule,
  stuckSchedules,
  titleTopic,
  withdrawExpiredTitle,
} from "@matka/database";
import { runNext } from "./jobs.ts";

export function runTitlePublication() {
  return runNext(titleTopic, async (tx, { payload }) => {
    const job = payload as { titleId?: unknown; revision?: unknown; staffId?: unknown } | null;
    const { titleId, revision, staffId } = job ?? {};
    if (typeof titleId !== "string" || typeof revision !== "number" || typeof staffId !== "string")
      throw new Error("Invalid title publication job");
    await publishScheduledTitle(tx, { titleId, revision, staffId });
  });
}

// Catches what no job reports: rights that ran out and schedules whose retries are used up.
// One transaction per title keeps each within Prisma's time limit, and one failure
// does not hold back the rest.
export async function runTitleReconciliation() {
  const steps = [
    ...(await stuckSchedules(db)).map((id) => [id, releaseStuckSchedule] as const),
    ...(await expiredTitles(db)).map((id) => [id, withdrawExpiredTitle] as const),
  ];
  for (const [titleId, step] of steps) {
    try {
      await db.$transaction((tx) => step(tx, titleId));
    } catch {
      console.error(JSON.stringify({ event: "title.reconcile.failed", titleId }));
    }
  }
}
