import type { Prisma } from "./generated/client.js";

// Attempts after which the worker stops claiming a job.
export const maxJobAttempts = 5;

export async function enqueue(
  tx: Prisma.TransactionClient,
  topic: string,
  key: string,
  payload: Prisma.InputJsonObject,
) {
  const inserted = await tx.$executeRaw`
    INSERT INTO "Job" ("topic", "key", "payload")
    VALUES (${topic}, ${key}, ${JSON.stringify(payload)}::jsonb)
    ON CONFLICT ("topic", "key") DO NOTHING
  `;
  return inserted === 1;
}
