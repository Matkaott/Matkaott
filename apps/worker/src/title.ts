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
// One transaction per title keeps each within Prisma's time limit.
export async function runTitleReconciliation() {
  for (const id of await stuckSchedules(db)) await db.$transaction((tx) => releaseStuckSchedule(tx, id));
  for (const id of await expiredTitles(db)) await db.$transaction((tx) => withdrawExpiredTitle(tx, id));
}
