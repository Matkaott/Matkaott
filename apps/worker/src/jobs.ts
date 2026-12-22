import { db, type Job, type Prisma } from "@matka/database";

const maxAttempts = 5;

export function runNext(
  topic: string,
  handle: (tx: Prisma.TransactionClient, job: Readonly<Job>) => Promise<void>,
) {
  return db.$transaction(async (tx) => {
    const [job] = await tx.$queryRaw<Job[]>`
      SELECT * FROM "Job"
      WHERE "topic" = ${topic} AND "completedAt" IS NULL
        AND "attempts" < ${maxAttempts} AND "availableAt" <= now()
      ORDER BY "availableAt", "key"
      LIMIT 1 FOR UPDATE SKIP LOCKED
    `;
    if (!job) return "idle";
    const { key, attempts } = job;

    // Keep the claim while rolling back any writes from a failed handler.
    await tx.$executeRaw`SAVEPOINT job_effects`;
    try {
      await handle(tx, job);
    } catch {
      await tx.$executeRaw`ROLLBACK TO SAVEPOINT job_effects`;
      await tx.$executeRaw`
        UPDATE "Job" SET "attempts" = "attempts" + 1,
          "availableAt" = clock_timestamp() + interval '30 seconds'
        WHERE "topic" = ${topic} AND "key" = ${key}
      `;
      return attempts + 1 === maxAttempts ? "failed" : "retry";
    }
    await tx.$executeRaw`
      UPDATE "Job" SET "attempts" = "attempts" + 1, "completedAt" = clock_timestamp()
      WHERE "topic" = ${topic} AND "key" = ${key}
    `;
    return "completed";
  });
}
