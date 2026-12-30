import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/client.js";
import { databaseUrl } from "./connection.js";

export const db = new PrismaClient({
  adapter: new PrismaPg({
    options: "-c timezone=UTC",
    connectionString: databaseUrl(process.env.DATABASE_URL, "matka_app"),
    max: 5,
    connectionTimeoutMillis: 5000,
  }),
});

export type { Job, Prisma } from "./generated/client.js";
export { enqueue, maxJobAttempts } from "./enqueue.js";
export {
  expiredTitles,
  publishScheduledTitle,
  releaseStuckSchedule,
  stuckSchedules,
  titleTopic,
  withdrawExpiredTitle,
} from "./title.js";
export { embeddingModel, rankSimilar, saveEmbedding, titlesToEmbed } from "./similar.js";
export { claimVideoChecks, reportVideo } from "./asset.js";
export { editorHome, homeTopic, planHome, publishHome, saveHome } from "./home.js";
